# VANNDIK Local AI Node API

Status: implemented on branch `feature/local-ai-node-chat`; not yet deployed to the production Pages project.

## Architecture

The Admin AI Room stores chat messages and jobs in D1. An owner enrolls a Windows computer with a single-use code. The local node polls the Pages API over outbound HTTPS, calls Ollama on loopback, then submits the answer to the same AI Room history.

No local port is exposed to the internet. No hosted model fallback is used for general AI Room chat. If the node is offline, the message stays queued.

## Endpoints

| Method | Path | Authentication | Purpose |
|---|---|---|---|
| GET | `/api/cms/local-node/status` | Admin session | List enrolled devices and online state |
| POST | `/api/cms/local-node/enrollment-codes` | Owner session + same-origin | Create one-time enrollment code (10-minute expiry) |
| POST | `/api/cms/local-node/claim` | One-time code | Claim device and receive token once |
| POST | `/api/cms/local-node/heartbeat` | Device bearer token | Update device health and capabilities |
| POST | `/api/cms/local-node/jobs/claim` | Device bearer token | Lease the next queued chat job |
| POST | `/api/cms/local-node/jobs/:id/result` | Device bearer token + lease token | Submit the Ollama response |
| POST | `/api/cms/local-node/revoke` | Owner session + same-origin | Revoke a device |

## D1 tables

- `cms_local_nodes`: device identity, owner, token hash, status, capabilities and last-seen time.
- `cms_local_node_enrollment_codes`: single-use code hash, creator, expiry and used time.
- `cms_local_node_jobs`: queued chat payload, device lease, result and completion state.

Tokens and enrollment codes are stored as SHA-256 hashes. The device token is returned once at claim time and stored locally under the current Windows user's AppData directory. Lease tokens are random and expire; result submission is scoped to the device and active lease.

## Execution boundaries

- Only chat requests are sent to the local node.
- The node accepts a fixed chat-job payload; it does not execute arbitrary commands.
- Ollama is called only at `127.0.0.1:11434`.
- Local SQLite `project_memory` is read-only; D1 central AI memory is supplied as context.
- No paid API, hosted LLM fallback, browser automation, publishing, deletion, OAuth grant, or CMS write action is performed by the node.
- When the local node is unavailable, chat jobs remain queued until it reconnects.
