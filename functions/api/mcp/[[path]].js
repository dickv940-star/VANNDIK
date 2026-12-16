const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
});
const encoder = new TextEncoder();
const sha = async value => {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
};
const clean = (value, max = 1000) => String(value ?? "").trim().slice(0, max);
const allowedOrigins = new Set(["https://chatgpt.com", "https://chat.openai.com"]);
const supportedProtocolVersions = new Set(["2025-03-26", "2025-06-18", "2025-11-25"]);
const headersFor = origin => {
  const headers = { "cache-control": "no-store", "access-control-allow-methods": "POST, GET, OPTIONS", "access-control-allow-headers": "authorization, content-type, mcp-protocol-version, mcp-session-id" };
  if (origin && allowedOrigins.has(origin)) {
    headers["access-control-allow-origin"] = origin;
    headers["vary"] = "Origin";
  }
  return headers;
};
const tools = [
  {
    name: "vanndik_animation_health",
    description: "Use this to check VANNDIK Animation Studio readiness before creating a render. Reports database, Google Drive connection, queued/running jobs, and the manual Kaggle worker requirement. It does not start Kaggle.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "vanndik_list_animation_jobs",
    description: "Use this to list recent animation jobs belonging to the connected VANNDIK admin. Returns status and progress only; it never publishes videos.",
    inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 20, description: "Maximum number of recent jobs to return. Default 10." } }, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "vanndik_get_animation_job",
    description: "Use this to inspect one animation job owned by the connected VANNDIK admin, including render status and whether a private Drive output exists. It does not publish or share the video.",
    inputSchema: { type: "object", properties: { job_id: { type: "string", minLength: 20, maxLength: 80, description: "Exact job ID returned by VANNDIK." } }, required: ["job_id"], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "vanndik_create_animation_job",
    description: "Use this when the user explicitly asks to create or render a short AI video in VANNDIK. Adds a prompt-to-video job to the private queue for the manually started Kaggle GPU worker. Only Wan workflow is enabled. The worker must be running. This action does not start Kaggle, upload publicly, or publish to YouTube.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", maxLength: 160, description: "Short project title." },
        prompt: { type: "string", minLength: 12, maxLength: 6000, description: "Detailed visual prompt for the generated clip." },
        negative_prompt: { type: "string", maxLength: 2500, description: "Optional visual elements to avoid." },
        aspect_ratio: { type: "string", enum: ["9:16", "16:9", "1:1"], description: "Output aspect ratio." },
        duration_seconds: { type: "integer", minimum: 3, maximum: 5, description: "Clip duration. Free Kaggle baseline supports 3–5 seconds." },
        style: { type: "string", maxLength: 100, description: "Optional visual style label." }
      },
      required: ["prompt"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }
];
function jobView(row) {
  if (!row) return null;
  let metadata = {};
  try { metadata = JSON.parse(row.metadata_json || "{}"); } catch {}
  return {
    id: row.id, title: row.title, prompt: row.prompt, workflow: row.workflow,
    status: row.status, progress: row.progress, worker_id: row.worker_id || null,
    output_name: row.output_name || null, has_private_output: !!row.output_key,
    error: row.error || null, metadata,
    created_at: row.created_at, updated_at: row.updated_at, completed_at: row.completed_at || null
  };
}
async function authenticate(request, env) {
  const value = request.headers.get("authorization") || "";
  const token = value.toLowerCase().startsWith("bearer ") ? value.slice(7).trim() : "";
  if (!token || token.length < 32 || token.length > 256) return null;
  const hash = await sha(token);
  return env.CMS_DB.prepare("SELECT created_by FROM cms_animation_mcp_tokens WHERE token_hash=? AND revoked_at IS NULL LIMIT 1").bind(hash).first();
}
async function callTool(name, args, env, adminId) {
  if (name === "vanndik_animation_health") {
    const [drive, counts, workerToken] = await Promise.all([
      env.CMS_DB.prepare("SELECT folder_id FROM cms_drive_connection WHERE id='primary'").first(),
      env.CMS_DB.prepare("SELECT status,COUNT(*) AS total FROM cms_animation_jobs WHERE created_by=? GROUP BY status").bind(adminId).all(),
      env.CMS_DB.prepare("SELECT id FROM cms_animation_worker_tokens WHERE revoked_at IS NULL LIMIT 1").first()
    ]);
    const byStatus = Object.fromEntries((counts.results || []).map(row => [row.status, Number(row.total)]));
    return {
      database: "connected",
      google_drive: drive?.folder_id ? "connected" : "not_connected",
      worker_token_configured: !!workerToken,
      jobs: byStatus,
      kaggle_worker: "manual_session_required",
      note: "Kaggle GPU must be started manually. The MCP server cannot wake or keep a Kaggle session alive."
    };
  }
  if (name === "vanndik_list_animation_jobs") {
    const limit = Math.max(1, Math.min(20, Number(args.limit) || 10));
    const rows = await env.CMS_DB.prepare("SELECT * FROM cms_animation_jobs WHERE created_by=? ORDER BY created_at DESC LIMIT ?").bind(adminId, limit).all();
    return { items: (rows.results || []).map(jobView) };
  }
  if (name === "vanndik_get_animation_job") {
    const id = clean(args.job_id, 80);
    if (!/^[a-f0-9-]{20,80}$/i.test(id)) throw new Error("Job ID tidak valid.");
    const row = await env.CMS_DB.prepare("SELECT * FROM cms_animation_jobs WHERE id=? AND created_by=?").bind(id, adminId).first();
    if (!row) throw new Error("Job tidak ditemukan atau bukan milik akun ini.");
    return { job: jobView(row), admin_url: "https://vanndik.pages.dev/admin/animation-studio/" };
  }
  if (name === "vanndik_create_animation_job") {
    const prompt = clean(args.prompt, 6000);
    if (prompt.length < 12) throw new Error("Prompt minimal 12 karakter.");
    const title = clean(args.title || "VANNDIK AI Video", 160);
    const negative = clean(args.negative_prompt, 2500);
    const ratio = ["9:16", "16:9", "1:1"].includes(args.aspect_ratio) ? args.aspect_ratio : "9:16";
    const duration = Math.max(3, Math.min(5, Math.round(Number(args.duration_seconds) || 5)));
    const style = clean(args.style || "cinematic realistic", 100);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const metadata = { aspect_ratio: ratio, duration_seconds: duration, resolution: 576, style, seed: -1, source: "chatgpt_mcp" };
    await env.CMS_DB.prepare("INSERT INTO cms_animation_jobs(id,title,prompt,negative_prompt,engine,workflow,status,created_by,metadata_json,created_at,updated_at) VALUES(?,?,?,?,?,'wan','queued',?,?,?,?)")
      .bind(id, title, prompt, negative, "comfyui", adminId, JSON.stringify(metadata), now, now).run();
    return {
      created: true, job: { id, title, status: "queued", progress: 0, workflow: "wan", metadata },
      next_step: "Start the Kaggle notebook GPU session and run the VANNDIK worker cell to process this job.",
      admin_url: "https://vanndik.pages.dev/admin/animation-studio/"
    };
  }
  throw new Error("Tool tidak dikenal.");
}
export async function onRequest({ request, env }) {
  const origin = request.headers.get("origin") || "";
  const responseHeaders = headersFor(origin);
  if (request.method === "OPTIONS") {
    if (origin && !allowedOrigins.has(origin)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: responseHeaders });
  }
  if (request.method !== "POST") return json({ error: "MCP endpoint hanya menerima POST." }, 405, responseHeaders);
  if (origin && !allowedOrigins.has(origin)) return json({ error: "Origin tidak diizinkan." }, 403, responseHeaders);
  if (!env.CMS_DB) return json({ error: "Binding CMS_DB tidak tersedia." }, 503, responseHeaders);
  const identity = await authenticate(request, env);
  if (!identity) return json({ error: "Unauthorized" }, 401, { ...responseHeaders, "www-authenticate": 'Bearer realm="VANNDIK MCP"' });
  let rpc;
  try {
    const raw = await request.text();
    if (raw.length > 65536) return json({ error: "Payload terlalu besar." }, 413, responseHeaders);
    rpc = JSON.parse(raw);
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400, responseHeaders);
  }
  if (!rpc || rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string") {
    return json({ jsonrpc: "2.0", id: rpc?.id ?? null, error: { code: -32600, message: "Invalid Request" } }, 400, responseHeaders);
  }
  if (rpc.method === "notifications/initialized" || rpc.method.startsWith("notifications/")) {
    return new Response(null, { status: 202, headers: responseHeaders });
  }
  const id = rpc.id ?? null;
  const headerVersion = request.headers.get("mcp-protocol-version") || "";
  const requestedVersion = rpc.params?.protocolVersion || "";
  const negotiatedVersion = supportedProtocolVersions.has(requestedVersion) ? requestedVersion : "2025-03-26";
  if (rpc.method !== "initialize") {
    const activeVersion = headerVersion || "2025-03-26";
    if (!supportedProtocolVersions.has(activeVersion)) {
      return json({ jsonrpc: "2.0", id, error: { code: -32600, message: "Unsupported MCP protocol version. Supported versions: 2025-03-26, 2025-06-18, 2025-11-25." } }, 400, responseHeaders);
    }
  } else if (headerVersion && !supportedProtocolVersions.has(headerVersion)) {
    return json({ jsonrpc: "2.0", id, error: { code: -32600, message: "Unsupported MCP protocol version. Supported versions: 2025-03-26, 2025-06-18, 2025-11-25." } }, 400, responseHeaders);
  }
  try {
    let result;
    if (rpc.method === "initialize") {
      result = {
        protocolVersion: negotiatedVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "vanndik-animation-studio", version: "0.1.0" },
        instructions: "VANNDIK private animation tools. Check health before creating a job. Kaggle must be started manually. Only create a job when the user asks. Never publish videos or make Drive files public. Supports MCP protocol versions 2025-03-26, 2025-06-18, and 2025-11-25."
      };
    } else if (rpc.method === "ping") {
      result = {};
    } else if (rpc.method === "tools/list") {
      result = { tools };
    } else if (rpc.method === "tools/call") {
      const params = rpc.params || {};
      const args = params.arguments && typeof params.arguments === "object" ? params.arguments : {};
      try {
        const data = await callTool(params.name, args, env, identity.created_by);
        result = { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, isError: false };
      } catch (error) {
        result = { content: [{ type: "text", text: error?.message || "Tool gagal." }], isError: true };
      }
    } else {
      return json({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } }, 404, responseHeaders);
    }
    return json({ jsonrpc: "2.0", id, result }, 200, responseHeaders);
  } catch (error) {
    return json({ jsonrpc: "2.0", id, error: { code: -32603, message: error?.message || "Internal error" } }, 500, responseHeaders);
  }
}
