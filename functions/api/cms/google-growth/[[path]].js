const COOKIE = 'vanndik_cms_session';
const OWNER_EMAIL = 'dickv940@gmail.com';
const clientId = env => env.GOOGLE_GROWTH_CLIENT_ID || env.GOOGLE_DRIVE_CLIENT_ID;
const clientSecret = env => env.GOOGLE_GROWTH_CLIENT_SECRET || env.GOOGLE_DRIVE_CLIENT_SECRET;
const tokenKey = env => env.GOOGLE_GROWTH_TOKEN_KEY || env.GOOGLE_DRIVE_TOKEN_KEY;
const REDIRECT_URI = 'https://vanndik.pages.dev/api/cms/google-growth/callback';
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const uid = () => crypto.randomUUID();
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const random = (n = 32) => [...crypto.getRandomValues(new Uint8Array(n))].map(x => x.toString(16).padStart(2, '0')).join('');
const sha = async value => b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));

async function ensureTables(env) {
  await env.CMS_DB.batch([
    env.CMS_DB.prepare(`CREATE TABLE IF NOT EXISTS cms_google_growth_connection (
      id TEXT PRIMARY KEY, google_email TEXT NOT NULL, refresh_token_enc TEXT NOT NULL,
      connected_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`),
    env.CMS_DB.prepare(`CREATE TABLE IF NOT EXISTS cms_google_growth_oauth_states (
      state TEXT PRIMARY KEY, expires_at TEXT NOT NULL
    )`),
    env.CMS_DB.prepare(`CREATE TABLE IF NOT EXISTS cms_google_growth_config (
      id TEXT PRIMARY KEY, search_console_site TEXT NOT NULL DEFAULT '',
      ga4_property_id TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`),
    env.CMS_DB.prepare(`INSERT OR IGNORE INTO cms_google_growth_config(id) VALUES('primary')`),
    env.CMS_DB.prepare(`CREATE TABLE IF NOT EXISTS cms_google_growth_snapshots (
      id TEXT PRIMARY KEY, period_days INTEGER NOT NULL DEFAULT 30,
      report_json TEXT NOT NULL, synced_at TEXT NOT NULL
    )`),
    env.CMS_DB.prepare(`CREATE TABLE IF NOT EXISTS cms_google_growth_url_inspections (
      url TEXT PRIMARY KEY, content_id TEXT NOT NULL DEFAULT '', content_type TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '', verdict TEXT NOT NULL DEFAULT 'UNKNOWN', coverage_state TEXT NOT NULL DEFAULT '',
      indexing_state TEXT NOT NULL DEFAULT '', last_crawl_time TEXT NOT NULL DEFAULT '', page_fetch_state TEXT NOT NULL DEFAULT '',
      robots_txt_state TEXT NOT NULL DEFAULT '', sitemap TEXT NOT NULL DEFAULT '', inspection_json TEXT NOT NULL DEFAULT '{}',
      checked_at TEXT NOT NULL
    )`),
    env.CMS_DB.prepare(`CREATE TABLE IF NOT EXISTS cms_google_growth_report_history (
      id TEXT PRIMARY KEY, period_days INTEGER NOT NULL DEFAULT 30, report_json TEXT NOT NULL, synced_at TEXT NOT NULL
    )`)
  ]);
}
async function adminFor(request, env) {
  const raw = (request.headers.get('cookie') || '').split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  if (!raw) return null;
  let token; try { token = decodeURIComponent(raw); } catch { return null; }
  return env.CMS_DB.prepare('SELECT a.id,a.email,a.role FROM cms_sessions s JOIN cms_admins a ON a.id=s.admin_id WHERE s.token_hash=? AND s.expires_at>? AND a.active=1')
    .bind(await sha(token), new Date().toISOString()).first();
}
async function cryptoKey(env) {
  if (!tokenKey(env)) throw new Error('Secret GOOGLE_DRIVE_TOKEN_KEY belum diatur di Cloudflare.');
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tokenKey(env)));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
async function encrypt(value, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cryptoKey(env), new TextEncoder().encode(value));
  const out = new Uint8Array(iv.length + encrypted.byteLength); out.set(iv); out.set(new Uint8Array(encrypted), iv.length); return b64(out);
}
async function decrypt(value, env) {
  const data = unb64(value), plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, await cryptoKey(env), data.slice(12));
  return new TextDecoder().decode(plain);
}
function redirect(origin, params) {
  const target = new URL('/admin/growth-settings/', origin);
  for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
  return Response.redirect(target.toString(), 302);
}
async function getAccessToken(env) {
  const conn = await env.CMS_DB.prepare("SELECT * FROM cms_google_growth_connection WHERE id='primary'").first();
  if (!conn?.refresh_token_enc) throw new Error('Akun Google belum terhubung.');
  if (!clientId(env) || !clientSecret(env)) throw new Error('OAuth Google Growth belum dikonfigurasi di Cloudflare.');
  const refresh = await decrypt(conn.refresh_token_enc, env);
  const form = new URLSearchParams({ client_id: clientId(env), client_secret: clientSecret(env), refresh_token: refresh, grant_type: 'refresh_token' });
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form });
  const data = await response.json();
  if (!response.ok || !data.access_token) throw new Error('Token Google gagal diperbarui. Hubungkan ulang akun Google.');
  return data.access_token;
}
async function googleGet(url, token) {
  const response = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || 'Google API gagal (' + response.status + ').');
  return data;
}
async function googlePost(url, token, payload) {
  const response = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || 'Google API gagal (' + response.status + ').');
  return data;
}
function dateDaysAgo(days) { const d = new Date(); d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0, 10); }
function contentUrl(row) {
  if (row.canonical_url && /^https:\/\//i.test(row.canonical_url)) return row.canonical_url;
  const slug = encodeURIComponent(row.slug || '');
  const path = row.type === 'product' ? '/produk/' + slug + '/' :
    row.type === 'game' ? '/game/' + slug + '/' :
    row.type === 'app' ? '/aplikasi/' + slug + '/' :
    '/konten/?slug=' + slug;
  return 'https://vanndik.pages.dev' + path;
}
function cleanInspection(item, url) {
  const x = item?.inspectionResult || {};
  const verdict = x.indexStatusResult?.verdict || 'UNKNOWN';
  return {
    url, verdict,
    coverageState: x.indexStatusResult?.coverageState || '',
    indexingState: x.indexStatusResult?.indexingState || '',
    lastCrawlTime: x.indexStatusResult?.lastCrawlTime || '',
    pageFetchState: x.indexStatusResult?.pageFetchState || '',
    robotsTxtState: x.indexStatusResult?.robotsTxtState || '',
    sitemap: (x.indexStatusResult?.sitemap || []).join(', '),
    referringUrls: x.indexStatusResult?.referringUrls || []
  };
}
async function inspectPublishedUrls(env, token, siteUrl, limit = 20) {
  const rows = await env.CMS_DB.prepare(`SELECT c.id,c.type,c.title,c.slug,c.updated_at,c.published_at,s.canonical_url,
    i.checked_at AS inspected_at
    FROM cms_content c
    LEFT JOIN cms_content_seo s ON s.content_id=c.id
    LEFT JOIN cms_google_growth_url_inspections i ON i.url=CASE
      WHEN s.canonical_url LIKE 'https://%' THEN s.canonical_url
      WHEN c.type='product' THEN 'https://vanndik.pages.dev/produk/'||c.slug||'/'
      WHEN c.type='game' THEN 'https://vanndik.pages.dev/game/'||c.slug||'/'
      WHEN c.type='app' THEN 'https://vanndik.pages.dev/aplikasi/'||c.slug||'/'
      ELSE 'https://vanndik.pages.dev/konten/?slug='||c.slug END
    WHERE c.status='published' ORDER BY COALESCE(c.published_at,c.updated_at) DESC LIMIT 200`).all();
  const cutoff = Date.now() - 7 * 86400000;
  const candidates = (rows.results || []).map(row => {
    const url = contentUrl(row);
    return { ...row, url };
  }).filter(row => !row.inspected_at || Date.parse(row.inspected_at) < cutoff).slice(0, limit);
  const errors = [];
  let checked = 0;
  for (const row of candidates) {
    try {
      const response = await googlePost('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', token, {
        inspectionUrl: row.url, siteUrl, languageCode: 'id-ID'
      });
      const result = cleanInspection(response, row.url);
      await env.CMS_DB.prepare(`INSERT INTO cms_google_growth_url_inspections
        (url,content_id,content_type,title,verdict,coverage_state,indexing_state,last_crawl_time,page_fetch_state,robots_txt_state,sitemap,inspection_json,checked_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(url) DO UPDATE SET
        content_id=excluded.content_id,content_type=excluded.content_type,title=excluded.title,verdict=excluded.verdict,
        coverage_state=excluded.coverage_state,indexing_state=excluded.indexing_state,last_crawl_time=excluded.last_crawl_time,
        page_fetch_state=excluded.page_fetch_state,robots_txt_state=excluded.robots_txt_state,sitemap=excluded.sitemap,
        inspection_json=excluded.inspection_json,checked_at=excluded.checked_at`)
        .bind(row.url,row.id,row.type,row.title||'',result.verdict,result.coverageState,result.indexingState,
          result.lastCrawlTime,result.pageFetchState,result.robotsTxtState,result.sitemap,JSON.stringify(result),new Date().toISOString()).run();
      checked++;
    } catch (e) { errors.push(row.url + ': ' + e.message); }
  }
  const summary = await env.CMS_DB.prepare(`SELECT verdict,COUNT(*) AS count FROM cms_google_growth_url_inspections GROUP BY verdict`).all();
  const latest = await env.CMS_DB.prepare(`SELECT url,content_type,title,verdict,coverage_state,indexing_state,last_crawl_time,page_fetch_state,robots_txt_state,sitemap,checked_at
    FROM cms_google_growth_url_inspections ORDER BY checked_at DESC LIMIT 100`).all();
  const count = await env.CMS_DB.prepare("SELECT COUNT(*) AS count FROM cms_content WHERE status='published' OR (status='scheduled' AND published_at IS NOT NULL AND datetime(published_at)<=CURRENT_TIMESTAMP)").first();
  return { checked, due: candidates.length, publishedCount: Number(count?.count || 0), sitemapUrl: 'https://vanndik.pages.dev/sitemap.xml', totals: summary.results || [], items: latest.results || [], warnings: errors };
}
async function buildAiGrowthInsights(env, report, contentRows) {
  if (!env.GEMINI_API_KEY || String(env.GEMINI_FREE_ONLY || '').toLowerCase() !== 'true') {
    throw new Error('Gemini AI gratis belum dikonfigurasi (GEMINI_API_KEY dan GEMINI_FREE_ONLY=true).');
  }
  const configured = String(env.GEMINI_MODEL || 'gemini-3.8-flash').trim();
  const models = [...new Set([
    configured,
    String(env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite').trim()
  ].filter(Boolean))];
  const input = {
    periodDays: report.periodDays,
    searchConsole: report.searchConsole,
    analytics: report.analytics,
    indexing: report.indexing,
    recentPublishedContent: contentRows
  };
  const failures = [];
  for (const model of models) {
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(env.GEMINI_API_KEY), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: 'Anda adalah analis Growth Intelligence VANNDIK. Analisis hanya data yang diberikan. Jangan mengarang angka, status indeks, tren, atau keyword. Jika data tidak cukup, nyatakan belum cukup. Berikan rekomendasi praktis dalam bahasa Indonesia. Kembalikan JSON valid dengan properti summary (string), growingContent (array objek title,url,reason), notIndexed (array objek title,url,status,action), opportunities (array objek topic,reason,action), actions (array string).' }] },
        contents: [{ role: 'user', parts: [{ text: 'Buat laporan pertumbuhan berdasarkan data berikut. Bedakan fakta, indikasi, dan saran. Prioritaskan tindakan yang paling berdampak.\n' + JSON.stringify(input) }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 1600, responseMimeType: 'application/json' }
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = String(data.error?.message || 'gagal membuat laporan').slice(0, 180);
      failures.push(model + ' HTTP ' + response.status + ': ' + detail);
      if ([404, 429, 500, 502, 503, 504].includes(response.status)) continue;
      throw new Error('Gemini ' + response.status + ' (' + model + '): ' + detail);
    }
    const raw = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
    if (!raw) { failures.push(model + ': respons kosong'); continue; }
    try {
      const clean = raw.replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\s*\`\`\`$/, '');
      return { ...JSON.parse(clean), model, generatedAt: new Date().toISOString(), provider: 'gemini-free' };
    } catch (e) { failures.push(model + ': JSON tidak valid'); }
  }
  throw new Error('Semua model Gemini gratis gagal: ' + failures.join(' | ').slice(0, 700));
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/cms\/google-growth\/?/, '').replace(/\/$/, '');
  const method = request.method.toUpperCase();
  try {
    if (!env.CMS_DB) return json({ error: 'Database CMS belum terhubung.' }, 503);
    if (method !== 'GET') {
      const origin = request.headers.get('origin');
      if (origin !== url.origin) return json({ error: 'Origin tidak diizinkan.' }, 403);
    }
    await ensureTables(env);

    if (path === 'callback' && method === 'GET') {
      const code = url.searchParams.get('code'), state = url.searchParams.get('state');
      if (url.searchParams.get('error')) return redirect(url.origin, { google_error: 'consent_denied' });
      if (!code || !state) return redirect(url.origin, { google_error: 'invalid_callback' });
      const row = await env.CMS_DB.prepare('SELECT state FROM cms_google_growth_oauth_states WHERE state=? AND expires_at>?').bind(state, new Date().toISOString()).first();
      if (!row) return redirect(url.origin, { google_error: 'state_expired' });
      await env.CMS_DB.prepare('DELETE FROM cms_google_growth_oauth_states WHERE state=?').bind(state).run();
      if (!clientId(env) || !clientSecret(env)) return redirect(url.origin, { google_error: 'oauth_not_configured' });
      const form = new URLSearchParams({ code, client_id: clientId(env), client_secret: clientSecret(env), redirect_uri: REDIRECT_URI, grant_type: 'authorization_code' });
      const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form });
      const token = await response.json();
      if (!response.ok || !token.access_token) return redirect(url.origin, { google_error: 'token_exchange_failed' });
      const identity = await googleGet('https://openidconnect.googleapis.com/v1/userinfo', token.access_token);
      if (String(identity.email || '').toLowerCase() !== OWNER_EMAIL) return redirect(url.origin, { google_error: 'wrong_google_account' });
      const old = await env.CMS_DB.prepare("SELECT refresh_token_enc FROM cms_google_growth_connection WHERE id='primary'").first();
      const refresh = token.refresh_token || (old?.refresh_token_enc ? await decrypt(old.refresh_token_enc, env) : null);
      if (!refresh) return redirect(url.origin, { google_error: 'refresh_token_missing' });
      await env.CMS_DB.prepare("INSERT INTO cms_google_growth_connection(id,google_email,refresh_token_enc,connected_at) VALUES('primary',?,?,?) ON CONFLICT(id) DO UPDATE SET google_email=excluded.google_email,refresh_token_enc=excluded.refresh_token_enc,connected_at=excluded.connected_at")
        .bind(OWNER_EMAIL, await encrypt(refresh, env), new Date().toISOString()).run();
      return Response.redirect(new URL('/admin/monetization/?google_connected=1', url.origin).toString(), 302);
    }

    // Reuse the shared Cloudflare AI scheduler secret; both Pages and the scheduler Worker are provisioned together.
    const cronSecret = env.GOOGLE_GROWTH_CRON_TOKEN || env.AI_JOBS_CRON_TOKEN || '';
    const cronAuthorized = !!cronSecret && request.headers.get('authorization') === 'Bearer ' + cronSecret;
    if (cronAuthorized && path !== 'report') return json({ error: 'Token terjadwal hanya boleh mengakses endpoint laporan.' }, 403);
    const admin = cronAuthorized ? { id: 'scheduled-google-sync', email: 'scheduled@vanndik.internal', role: 'system' } : await adminFor(request, env);
    if (!admin) return json({ error: 'Silakan login sebagai admin VANNDIK.' }, 401);
    const aiAuthorized = cronAuthorized || url.searchParams.get('includeAi') === '1';

    if (path === 'connect' && method === 'GET') {
      if (!clientId(env) || !clientSecret(env) || !tokenKey(env))
        return json({ error: 'Konfigurasi Google Drive OAuth belum lengkap di Cloudflare Pages.' }, 503);
      const state = random();
      await env.CMS_DB.prepare('DELETE FROM cms_google_growth_oauth_states WHERE expires_at<?').bind(new Date().toISOString()).run();
      await env.CMS_DB.prepare('INSERT INTO cms_google_growth_oauth_states(state,expires_at) VALUES(?,?)').bind(state, new Date(Date.now() + 10 * 60 * 1000).toISOString()).run();
      const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      auth.searchParams.set('client_id', clientId(env));
      auth.searchParams.set('redirect_uri', REDIRECT_URI);
      auth.searchParams.set('response_type', 'code');
      auth.searchParams.set('scope', 'openid email https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly https://www.googleapis.com/auth/adsense.readonly https://www.googleapis.com/auth/yt-analytics-monetary.readonly');
      auth.searchParams.set('access_type', 'offline');
      auth.searchParams.set('prompt', 'consent');
      // Keep this consent isolated from the Drive drive.file grant; Google rejects
      // the combined YouTube + drive.file scope set in one authorization request.
      auth.searchParams.set('state', state);
      return Response.redirect(auth.toString(), 302);
    }
    if (path === 'status' && method === 'GET') {
      const [conn, config] = await Promise.all([
        env.CMS_DB.prepare("SELECT google_email,connected_at FROM cms_google_growth_connection WHERE id='primary'").first(),
        env.CMS_DB.prepare("SELECT search_console_site,ga4_property_id,updated_at FROM cms_google_growth_config WHERE id='primary'").first()
      ]);
      return json({ configured: !!(clientId(env) && clientSecret(env) && tokenKey(env)), connected: !!conn, email: conn?.google_email || null, connectedAt: conn?.connected_at || null, searchConsoleSite: config?.search_console_site || '', ga4PropertyId: config?.ga4_property_id || '' });
    }
    if (path === 'config' && method === 'POST') {
      if (Number(request.headers.get('content-length') || 0) > 16384) return json({ error: 'Permintaan terlalu besar.' }, 413);
      const raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > 16384) return json({ error: 'Permintaan terlalu besar.' }, 413);
      let data; try { data = JSON.parse(raw); } catch { return json({ error: 'Format data tidak valid.' }, 400); }
      if (!data || typeof data !== 'object' || Array.isArray(data)) return json({ error: 'Format data tidak valid.' }, 400);
      const site = String(data.searchConsoleSite || '').trim().slice(0, 500);
      const property = String(data.ga4PropertyId || '').trim().replace(/^properties\//, '').slice(0, 40);
      if (site && !/^(sc-domain:[A-Za-z0-9.-]+|https?:\/\/.+)$/i.test(site)) return json({ error: 'Format properti Search Console tidak valid. Gunakan sc-domain:domain.com atau URL prefix lengkap.' }, 400);
      if (property && !/^\d+$/.test(property)) return json({ error: 'GA4 Property ID harus berupa angka.' }, 400);
      await env.CMS_DB.prepare("UPDATE cms_google_growth_config SET search_console_site=?,ga4_property_id=?,updated_at=? WHERE id='primary'").bind(site, property, new Date().toISOString()).run();
      return json({ ok: true });
    }
    if (path === 'report' && method === 'GET') {
      const days = Math.max(7, Math.min(90, Number(url.searchParams.get('days')) || 30));
      const config = await env.CMS_DB.prepare("SELECT search_console_site,ga4_property_id FROM cms_google_growth_config WHERE id='primary'").first();
      // Search Console and GA4 are optional: YouTube Analytics must work independently.

      const token = await getAccessToken(env);
      const result = { periodDays: days, searchConsole: null, analytics: null, indexing: null, aiInsights: null, youtube: null, warnings: [] };
      if (config.search_console_site) {
        try {
          const data = await googlePost('https://searchconsole.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(config.search_console_site) + '/searchAnalytics/query', token, {
            startDate: dateDaysAgo(days + 3), endDate: dateDaysAgo(3), dimensions: ['date'], rowLimit: 90
          });
          const scRows = data.rows || [];
          const clicks = scRows.reduce((n, r) => n + Number(r.clicks || 0), 0);
          const impressions = scRows.reduce((n, r) => n + Number(r.impressions || 0), 0);
          const weightedPosition = scRows.reduce((n, r) => n + Number(r.position || 0) * Number(r.impressions || 0), 0);
          result.searchConsole = {
            rows: scRows, clicks, impressions,
            ctr: impressions ? clicks / impressions : 0,
            position: impressions ? weightedPosition / impressions : 0,
            queries: [], pages: [], comparison: null
          };
          try {
            const previous = await googlePost('https://searchconsole.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(config.search_console_site) + '/searchAnalytics/query', token, {
              startDate: dateDaysAgo(days * 2 + 3), endDate: dateDaysAgo(days + 4), dimensions: ['date'], rowLimit: 90
            });
            const oldClicks = (previous.rows || []).reduce((n, r) => n + Number(r.clicks || 0), 0);
            const oldImpressions = (previous.rows || []).reduce((n, r) => n + Number(r.impressions || 0), 0);
            result.searchConsole.comparison = {
              previousClicks: oldClicks, previousImpressions: oldImpressions,
              clicksChange: clicks - oldClicks, impressionsChange: impressions - oldImpressions,
              clicksChangePct: oldClicks ? (clicks - oldClicks) / oldClicks : null,
              impressionsChangePct: oldImpressions ? (impressions - oldImpressions) / oldImpressions : null
            };
          } catch (e) { result.warnings.push('Search Console comparison: ' + e.message); }
          try {
            const q = await googlePost('https://searchconsole.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(config.search_console_site) + '/searchAnalytics/query', token, {
              startDate: dateDaysAgo(days + 3), endDate: dateDaysAgo(3), dimensions: ['query'], rowLimit: 10
            });
            result.searchConsole.queries = q.rows || [];
          } catch (e) { result.warnings.push('Search Console queries: ' + e.message); }
          try {
            const p = await googlePost('https://searchconsole.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(config.search_console_site) + '/searchAnalytics/query', token, {
              startDate: dateDaysAgo(days + 3), endDate: dateDaysAgo(3), dimensions: ['page'], rowLimit: 10
            });
            result.searchConsole.pages = p.rows || [];
            try {
              const previousPages = await googlePost('https://searchconsole.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(config.search_console_site) + '/searchAnalytics/query', token, {
                startDate: dateDaysAgo(days * 2 + 3), endDate: dateDaysAgo(days + 4), dimensions: ['page'], rowLimit: 10
              });
              const previousByPage = new Map((previousPages.rows || []).map(row => [row.keys?.[0], row]));
              result.searchConsole.pages = result.searchConsole.pages.map(row => {
                const previous = previousByPage.get(row.keys?.[0]);
                const oldClicks = Number(previous?.clicks || 0);
                const clicks = Number(row.clicks || 0);
                return { ...row, previousClicks: oldClicks, clicksChange: clicks - oldClicks,
                  clicksChangePct: oldClicks ? (clicks - oldClicks) / oldClicks : null };
              });
            } catch (e) { result.warnings.push('Search Console page comparison: ' + e.message); }
          } catch (e) { result.warnings.push('Search Console pages: ' + e.message); }
        } catch (e) { result.warnings.push('Search Console: ' + e.message); }
        try {
          const sitemapData = await googleGet('https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(config.search_console_site) + '/sitemaps', token);
          result.searchConsole = result.searchConsole || {};
          result.searchConsole.sitemaps = (sitemapData.sitemap || []).map(item => ({
            path: item.path || '',
            lastSubmitted: item.lastSubmitted || '',
            isPending: !!item.isPending,
            isSitemapsIndex: !!item.isSitemapsIndex,
            lastDownloaded: item.lastDownloaded || '',
            warnings: item.warnings || 0,
            errors: item.errors || 0
          }));
        } catch (e) { result.warnings.push('Search Console sitemaps: ' + e.message); }
      }
      if (config.ga4_property_id) {
        try {
          const data = await googlePost('https://analyticsdata.googleapis.com/v1beta/properties/' + config.ga4_property_id + ':runReport', token, {
            dateRanges: [{ startDate: days + 'daysAgo', endDate: 'yesterday' }],
            metrics: [{ name: 'totalUsers' }, { name: 'sessions' }, { name: 'screenPageViews' }],
            dimensions: [{ name: 'date' }], metricAggregations: ['TOTAL'], limit: 90
          });
          const gaRows = data.rows || [];
          const metricNames = ['users','sessions','pageViews'];
          const totals = data.totals?.[0]?.metricValues;
          result.analytics = {
            rows: gaRows,
            // Never sum daily distinct users to estimate period-wide unique users.
            // Use Google's own aggregated totals only; daily rows remain chart-only.
            totals: totals?.length ? totals.map((x, i) => ({ metric: metricNames[i], value: Number(x.value || 0) })) : [],
            topPages: [], channels: [], landingPages: [], comparison: null
          };
          if (!totals?.length) result.warnings.push('GA4: Google tidak mengembalikan agregasi total; KPI periode disembunyikan agar tidak menampilkan penjumlahan pengguna harian yang keliru.');
          try {
            const previous = await googlePost('https://analyticsdata.googleapis.com/v1beta/properties/' + config.ga4_property_id + ':runReport', token, {
              dateRanges: [{ startDate: (days * 2) + 'daysAgo', endDate: (days + 1) + 'daysAgo' }],
              metrics: [{ name: 'totalUsers' }, { name: 'sessions' }, { name: 'screenPageViews' }],
              metricAggregations: ['TOTAL'], limit: 1
            });
            const old = previous.totals?.[0]?.metricValues || [];
            const current = totals || [];
            result.analytics.comparison = {
              previousTotals: old.map((x, i) => ({ metric: metricNames[i], value: Number(x.value || 0) })),
              changes: current.map((x, i) => {
                const value = Number(x.value || 0), previousValue = Number(old[i]?.value || 0);
                return { metric: metricNames[i], value, previousValue, change: value - previousValue,
                  changePct: previousValue ? (value - previousValue) / previousValue : null };
              })
            };
          } catch (e) { result.warnings.push('GA4 comparison: ' + e.message); }
          try {
            const pages = await googlePost('https://analyticsdata.googleapis.com/v1beta/properties/' + config.ga4_property_id + ':runReport', token, {
              dateRanges: [{ startDate: days + 'daysAgo', endDate: 'yesterday' }],
              metrics: [{ name: 'screenPageViews' }, { name: 'totalUsers' }],
              dimensions: [{ name: 'pagePath' }],
              dimensionFilter: { notExpression: { orGroup: { expressions: [
                { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'BEGINS_WITH', value: '/admin' } } },
                { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'BEGINS_WITH', value: '/api/' } } },
                { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'EXACT', value: '/ads.txt' } } }
              ] } } },
              orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
              limit: 10
            });
            result.analytics.topPages = (pages.rows || []).map(row => ({
              page: row.dimensionValues?.[0]?.value || '/',
              views: Number(row.metricValues?.[0]?.value || 0),
              users: Number(row.metricValues?.[1]?.value || 0)
            }));
          } catch (e) { result.warnings.push('GA4 top pages: ' + e.message); }
          try {
            const channels = await googlePost('https://analyticsdata.googleapis.com/v1beta/properties/' + config.ga4_property_id + ':runReport', token, {
              dateRanges: [{ startDate: days + 'daysAgo', endDate: 'yesterday' }],
              metrics: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'engagedSessions' }, { name: 'engagementRate' }],
              dimensions: [{ name: 'sessionDefaultChannelGroup' }, { name: 'sessionSourceMedium' }],
              orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 15
            });
            result.analytics.channels = (channels.rows || []).map(row => ({
              channel: row.dimensionValues?.[0]?.value || '(not set)',
              sourceMedium: row.dimensionValues?.[1]?.value || '(not set)',
              sessions: Number(row.metricValues?.[0]?.value || 0),
              users: Number(row.metricValues?.[1]?.value || 0),
              engagedSessions: Number(row.metricValues?.[2]?.value || 0),
              engagementRate: Number(row.metricValues?.[3]?.value || 0)
            }));
          } catch (e) { result.warnings.push('GA4 traffic channels: ' + e.message); }
          try {
            const landing = await googlePost('https://analyticsdata.googleapis.com/v1beta/properties/' + config.ga4_property_id + ':runReport', token, {
              dateRanges: [{ startDate: days + 'daysAgo', endDate: 'yesterday' }],
              metrics: [{ name: 'sessions' }, { name: 'totalUsers' }],
              dimensions: [{ name: 'landingPagePlusQueryString' }],
              dimensionFilter: { notExpression: { orGroup: { expressions: [
                { filter: { fieldName: 'landingPagePlusQueryString', stringFilter: { matchType: 'BEGINS_WITH', value: '/admin' } } },
                { filter: { fieldName: 'landingPagePlusQueryString', stringFilter: { matchType: 'BEGINS_WITH', value: '/api/' } } },
                { filter: { fieldName: 'landingPagePlusQueryString', stringFilter: { matchType: 'EXACT', value: '/ads.txt' } } }
              ] } } },
              orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 10
            });
            result.analytics.landingPages = (landing.rows || []).map(row => ({
              page: row.dimensionValues?.[0]?.value || '/',
              sessions: Number(row.metricValues?.[0]?.value || 0),
              users: Number(row.metricValues?.[1]?.value || 0)
            }));
          } catch (e) { result.warnings.push('GA4 landing pages: ' + e.message); }
        } catch (e) { result.warnings.push('GA4: ' + e.message); }
      }
      try {
        const params = new URLSearchParams({
          ids: 'channel==MINE',
          startDate: dateDaysAgo(days + 2),
          endDate: dateDaysAgo(2),
          metrics: 'views,estimatedMinutesWatched,likes,subscribersGained,subscribersLost',
          dimensions: 'day,creatorContentType',
          sort: 'day',
          maxResults: '200'
        });
        const yt = await googleGet('https://youtubeanalytics.googleapis.com/v2/reports?' + params.toString(), token);
        const headers = (yt.columnHeaders || []).map(x => x.name);
        const rows = (yt.rows || []).map(row => Object.fromEntries(headers.map((key, index) => [key, row[index]])));
        const shorts = rows.filter(row => String(row.creatorContentType || '').toUpperCase() === 'SHORTS');
        const sum = key => shorts.reduce((total, row) => total + Number(row[key] || 0), 0);
        result.youtube = {
          rows: shorts,
          shortsViews: sum('views'),
          watchMinutes: sum('estimatedMinutesWatched'),
          likes: sum('likes'),
          subscribersGained: sum('subscribersGained'),
          subscribersLost: sum('subscribersLost'),
          netSubscribers: sum('subscribersGained') - sum('subscribersLost'),
          contentType: 'SHORTS',
          startDate: dateDaysAgo(days + 2),
          endDate: dateDaysAgo(2),
          revenue: null,
          revenueRows: [],
          adImpressions: null,
          cpm: null,
          playbackBasedCpm: null,
          rpm: null
        };
        // Monetary metrics require the separate yt-analytics-monetary.readonly OAuth grant.
        try {
          const moneyParams = new URLSearchParams({
            ids: 'channel==MINE',
            startDate: dateDaysAgo(days + 2),
            endDate: dateDaysAgo(2),
            metrics: 'estimatedRevenue,views,adImpressions,cpm,playbackBasedCpm',
            dimensions: 'day',
            sort: 'day',
            maxResults: '200'
          });
          const money = await googleGet('https://youtubeanalytics.googleapis.com/v2/reports?' + moneyParams.toString(), token);
          const moneyHeaders = (money.columnHeaders || []).map(x => x.name);
          const moneyRows = (money.rows || []).map(row => Object.fromEntries(moneyHeaders.map((key, index) => [key, row[index]])));
          const total = key => moneyRows.reduce((value, row) => value + Number(row[key] || 0), 0);
          result.youtube.revenueRows = moneyRows;
          result.youtube.revenue = total('estimatedRevenue');
          result.youtube.channelViews = total('views');
          result.youtube.adImpressions = total('adImpressions');
          const adImpressionTotal = total('adImpressions');
          result.youtube.cpm = adImpressionTotal > 0 ? moneyRows.reduce((value, row) => value + Number(row.cpm || 0) * Number(row.adImpressions || 0), 0) / adImpressionTotal : null;
          result.youtube.playbackBasedCpm = moneyRows.length ? total('playbackBasedCpm') / moneyRows.length : null;
          result.youtube.rpm = result.youtube.channelViews > 0 ? (result.youtube.revenue / result.youtube.channelViews) * 1000 : null;
        } catch (e) {
          result.warnings.push('YouTube revenue metrics: ' + e.message);
        }
      } catch (e) {
        result.warnings.push('YouTube Analytics: ' + e.message);
      }
      if (aiAuthorized && config.search_console_site) {
        try {
          result.indexing = await inspectPublishedUrls(env, token, config.search_console_site, 20);
          if (result.indexing.warnings?.length) result.warnings.push(...result.indexing.warnings.slice(0, 5));
        } catch (e) { result.warnings.push('URL Inspection: ' + e.message); }
      } else {
        try {
          const summary = await env.CMS_DB.prepare('SELECT verdict,COUNT(*) AS count FROM cms_google_growth_url_inspections GROUP BY verdict').all();
          const items = await env.CMS_DB.prepare('SELECT url,content_type,title,verdict,coverage_state,indexing_state,last_crawl_time,page_fetch_state,robots_txt_state,sitemap,checked_at FROM cms_google_growth_url_inspections ORDER BY checked_at DESC LIMIT 100').all();
          const count = await env.CMS_DB.prepare("SELECT COUNT(*) AS count FROM cms_content WHERE status='published' OR (status='scheduled' AND published_at IS NOT NULL AND datetime(published_at)<=CURRENT_TIMESTAMP)").first();
          result.indexing = { checked: 0, due: 0, publishedCount: Number(count?.count || 0), sitemapUrl: 'https://vanndik.pages.dev/sitemap.xml', totals: summary.results || [], items: items.results || [] };
        } catch (e) { result.warnings.push('Status indeks tersimpan: ' + e.message); }
      }
      if (aiAuthorized) {
        try {
          const content = await env.CMS_DB.prepare("SELECT c.id,c.type,c.title,c.slug,c.published_at,s.canonical_url FROM cms_content c LEFT JOIN cms_content_seo s ON s.content_id=c.id WHERE c.status='published' ORDER BY COALESCE(c.published_at,c.updated_at) DESC LIMIT 30").all();
          const contentRows = (content.results || []).map(row => ({
            title: row.title, type: row.type, url: contentUrl(row),
            publishedAt: row.published_at
          }));
          result.aiInsights = await buildAiGrowthInsights(env, result, contentRows);
        } catch (e) {
          result.warnings.push('AI Growth Intelligence: ' + e.message);
          try {
            const previous = await env.CMS_DB.prepare("SELECT report_json FROM cms_google_growth_snapshots WHERE id='latest'").first();
            if (previous?.report_json) result.aiInsights = JSON.parse(previous.report_json).aiInsights || null;
          } catch {}
        }
      } else {
        try {
          const previous = await env.CMS_DB.prepare("SELECT report_json FROM cms_google_growth_snapshots WHERE id='latest'").first();
          if (previous?.report_json) result.aiInsights = JSON.parse(previous.report_json).aiInsights || null;
        } catch {}
      }
      const syncedAt = new Date().toISOString();
      // Persist the latest successful/partial Google API snapshot for audit and fallback.
      await env.CMS_DB.prepare(`INSERT INTO cms_google_growth_snapshots(id,period_days,report_json,synced_at)
        VALUES('latest',?,?,?) ON CONFLICT(id) DO UPDATE SET
        period_days=excluded.period_days,report_json=excluded.report_json,synced_at=excluded.synced_at`)
        .bind(days, JSON.stringify(result), syncedAt).run();
      if (aiAuthorized) {
        await env.CMS_DB.prepare("INSERT INTO cms_google_growth_report_history(id,period_days,report_json,synced_at) VALUES(?,?,?,?)")
          .bind(uid(), days, JSON.stringify(result), syncedAt).run();
        await env.CMS_DB.prepare("DELETE FROM cms_google_growth_report_history WHERE id NOT IN (SELECT id FROM cms_google_growth_report_history ORDER BY synced_at DESC LIMIT 90)").run();
      }
      return json({ ...result, syncedAt, syncMode: cronAuthorized ? 'scheduled' : 'dashboard' });
    }
    if (path === 'history' && method === 'GET') {
      const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit')) || 15));
      const rows = await env.CMS_DB.prepare("SELECT id,period_days,report_json,synced_at FROM cms_google_growth_report_history ORDER BY synced_at DESC LIMIT ?").bind(limit).all();
      const items = (rows.results || []).map(row => {
        let report = {}; try { report = JSON.parse(row.report_json); } catch {}
        return {
          id: row.id, periodDays: row.period_days, syncedAt: row.synced_at,
          searchClicks: report.searchConsole?.clicks ?? null,
          searchImpressions: report.searchConsole?.impressions ?? null,
          sessions: report.analytics?.totals?.find(x => x.metric === 'sessions')?.value ?? null,
          aiSummary: report.aiInsights?.summary || '',
          aiGeneratedAt: report.aiInsights?.generatedAt || null,
          warningCount: (report.warnings || []).length,
          indexingChecked: report.indexing?.checked || 0
        };
      });
      return json({ items });
    }
    if (path === 'snapshot' && method === 'GET') {
      const row = await env.CMS_DB.prepare("SELECT period_days,report_json,synced_at FROM cms_google_growth_snapshots WHERE id='latest'").first();
      if (!row) return json({ available: false, message: 'Belum ada sinkronisasi Google.' });
      let report = {}; try { report = JSON.parse(row.report_json); } catch {}
      return json({ available: true, periodDays: row.period_days, syncedAt: row.synced_at, report });
    }
    return json({ error: 'Endpoint Google Growth tidak ditemukan.' }, 404);
  } catch (error) {
    console.error('VANNDIK Google Growth', error);
    return json({ error: error?.message || 'Integrasi Google Growth mengalami kesalahan.' }, 500);
  }
}