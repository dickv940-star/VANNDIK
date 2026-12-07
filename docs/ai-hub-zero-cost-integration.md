# VANNDIK AI Hub — Zero-Cost Integration Blueprint

## Status

This document is an implementation blueprint, not a claim that the tools are already installed or connected. The current CMS AI Workspace remains the control surface. Local tools require installation and a device-side worker before they can execute jobs.

## Non-negotiable operating policy

- Target software/API usage cost: Rp0.
- Do not add paid API keys, payment cards, subscriptions, top-ups, paid hosted browser services, or paid model fallbacks.
- Do not silently switch providers when a local model or free quota is unavailable.
- A missing tool, offline device, exhausted free quota, or unsupported model must produce `blocked`, `waiting_for_device`, or `needs_manual_action`, never a paid fallback.
- Local execution still uses the owner's hardware, electricity, storage, bandwidth, and time.
- Keep every generated article, media asset, and CMS change as a draft until the administrator explicitly approves it.
- Never let an agent publish, delete, spend, change account security, or modify production configuration without a separate explicit confirmation.

## Target architecture

```text
VANNDIK Admin (/admin/ AI Hub)
        |
        v
Cloudflare API / Worker (control plane)
  - admin authentication and authorization
  - job intake, validation, queue and audit log
  - tool capability registry and health status
  - approval gates and result metadata
        |
        | device-initiated authenticated HTTPS polling
        v
VANNDIK Local AI Node (owner's PC)
  - job runner and strict tool allowlist
  - LangGraph workflow coordinator
  - Jan OR Ollama local model adapter
  - Browser Use isolated research browser
  - media workers: FFmpeg, Upscayl, UVR
  - Meetily transcription handoff
        |
        v
Local workspace / approved artifact transfer
        |
        v
Cloudflare control plane stores job state and approved metadata
```

The local node initiates outbound HTTPS requests to the Worker. The Worker must not attempt to connect to the owner's `localhost`, and no unauthenticated model, browser, or desktop-control port may be exposed publicly.

## Component responsibilities

| Component | Responsibility | Execution boundary |
|---|---|---|
| Astro VANNDIK Admin | One dashboard for jobs, agents, approvals, artifacts and tool health | Cloudflare Pages |
| Cloudflare Worker | Authenticated API, job dispatch, audit events and policy enforcement | Cloudflare |
| D1 | Job metadata, status, approval records, device registration and audit metadata | Cloudflare D1; subject to free quotas |
| Local Node | Poll jobs, validate capabilities, execute allowlisted tasks, report status | Owner-controlled computer |
| Ollama | Local model runtime and local inference API | Local Node only |
| Jan | Optional desktop/local model runtime adapter; choose Jan or Ollama as active provider per device | Local Node only |
| LangGraph | Stateful workflow orchestration and retries within the local node | Local Node |
| Browser Use | Research and browser automation with a dedicated profile and domain/action allowlists | Local Node |
| FFmpeg | Audio/video conversion, muxing, trimming and rendering | Local Node |
| Upscayl | Local image upscaling | Local Node |
| UVR | Local vocal/instrument separation | Local Node |
| Meetily | Local meeting/audio transcription workflow | Local Node; verify current model and license requirements |

Jan and Ollama are alternative model runtimes at the adapter boundary; they do not need to run simultaneously. A device may register whichever is installed and healthy.

## Tool registry and capability states

Each tool must report one of:
- `available`: executable detected and health check passed
- `not_installed`: executable or app not found
- `disabled_by_policy`: blocked by owner policy
- `offline`: local node has not checked in
- `needs_model`: runtime exists but no compatible local model is installed
- `needs_manual_action`: GUI/license/permission step required
- `error`: health check or execution failed

The dashboard must not display a tool as connected merely because it appears in this registry document.

## Job lifecycle

1. Admin creates a job in the CMS AI Workspace.
2. Worker validates job type, user authorization, allowed input size, and policy.
3. Worker records the job in D1 as `queued`.
4. An authenticated Local Node claims a job it has the declared capability to execute.
5. Node validates the task against its local allowlist and runs it.
6. Node sends progress and result metadata to the Worker.
7. Worker records `completed`, `failed`, `waiting_for_device`, or `needs_manual_action`.
8. Outputs remain local or become reviewable artifacts; no publication occurs automatically.
9. Admin reviews the artifact and explicitly approves any CMS save or publication action.

Suggested job states: `queued`, `claimed`, `running`, `waiting_for_device`, `needs_manual_action`, `review_required`, `completed`, `failed`, `cancelled`.

## Initial workflow routing

- Research and source collection: Browser Use; preserve URLs, access time and extracted evidence.
- Drafting, editing, classification and SEO: LangGraph calling the selected local LLM through the Jan/Ollama adapter.
- Audio/video production: FFmpeg; optional UVR for stem separation; render to a local output directory.
- Image enhancement: Upscayl on explicit request only; preserve original file.
- Meeting/audio transcription: Meetily where compatible; otherwise mark unsupported and request manual transcription.
- Rights/policy review: checklist and evidence capture only. AI cannot certify ownership, copyright clearance, Content ID status, AdSense approval or YPP eligibility.

## Security requirements

- Pair a Local Node through a one-time enrollment code that expires quickly; exchange it for a revocable per-device secret.
- Store only a hash of the device secret server-side. Never put the secret in browser JavaScript, logs, Git, or D1 plaintext.
- Use TLS, request timestamps, unique request IDs and replay protection.
- Scope each device to its own queue claims and minimum required API actions.
- Use a dedicated browser profile; do not reuse personal logged-in sessions by default.
- Browser automation must use domain allowlists, block downloads/executable launches by default, and require approval before submitting forms, purchases, posting, deleting or changing account settings.
- Do not expose arbitrary shell execution through the Worker. Use fixed task types and validated arguments.
- Apply file size/type limits, path sandboxing, timeouts, cancellation and cleanup.
- Redact credentials and personal data from logs and model prompts.
- Keep audit records of actor, task, tool, timestamps, result and approval decision.

## Zero-cost and quota behavior

- Prefer local inference; do not depend on paid hosted model APIs.
- If an optional free service is ever enabled, require an explicit administrator setting, a verified free quota, and a `*_FREE_ONLY=true` guard.
- If a free quota is exhausted, queue or stop the job. Never fall back to a paid model or hosted browser.
- Avoid adding infrastructure that requires a paid Cloudflare plan. Check current account quotas before enabling Worker/D1/R2 features.
- Store large media locally by default. Transfer to Cloudflare storage only when explicitly configured and within the verified free allocation.

## Phased implementation

### Phase 1 — Control-plane contract
- Define D1 tables/migrations for devices, jobs, job events, tool capabilities and approvals.
- Define authenticated Worker endpoints for enrollment, heartbeat, claim, progress, result and cancellation.
- Add an admin dashboard view for queue state and tool health.
- No public local ports and no auto-publishing.

### Phase 2 — Local Node foundation
- Provide a small local runner with device enrollment, outbound polling, capability detection, structured logs and safe shutdown.
- Implement fixed job handlers only; no arbitrary shell or browser commands.
- Add Ollama adapter first, then optional Jan adapter.

### Phase 3 — Workflow orchestration and browser research
- Add LangGraph workflows and local model selection.
- Add Browser Use with isolated profile, domain allowlists and read-only default.
- Preserve source evidence and require human review for consequential browser actions.

### Phase 4 — Media workers
- Add FFmpeg, Upscayl and UVR capability checks and local handlers.
- Integrate Meetily as a separate transcription workflow after verifying the exact release, license, model dependencies and supported OS.
- Keep source media untouched and write outputs to a separate workspace.

### Phase 5 — CMS approvals and end-to-end tests
- Connect completed job artifacts to CMS drafts.
- Require administrator approval for every save/publish or external account action.
- Test offline device, missing model, quota exhaustion, invalid credentials, malicious browser page, oversized file, cancellation and worker restart.
- Verify that every failure path stops or queues without paid fallback.

## Acceptance criteria

- The dashboard accurately shows whether each tool is installed, healthy, disabled or offline.
- A local node can claim only jobs matching its registered capabilities.
- The owner can revoke a device immediately.
- No inbound connection to the owner's PC is required.
- No job can execute arbitrary shell commands.
- No content is published automatically.
- When a model or free quota is unavailable, the job waits or fails visibly; no paid service is invoked.
- Logs contain no passwords, API keys, device secrets or OAuth tokens.
- All local media outputs are separated from original inputs.
- The system can be operated without entering a payment method or activating paid plans.

## License and redistribution checks

Repository-level licenses do not automatically cover downloaded model weights, bundled binaries, codecs, plugins or third-party assets. Before redistributing or bundling any component, verify the exact release license and model/data terms. In particular, re-check the current UVR and Meetily release licenses and model dependencies rather than assuming they are permissive.
