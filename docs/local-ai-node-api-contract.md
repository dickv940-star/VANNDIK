# VANNDIK Local AI Node API Contract (Draft — Not Deployed)

Status: design contract only. This file does not create production tables, routes, tokens, or devices.

## Security model

- The owner signs in to the existing VANNDIK Admin session before creating a one-time enrollment code.
- Enrollment codes are random, single-use, expire after 10 minutes, and are stored only as SHA-256 hashes.
- The local node exchanges a code for a random device token over HTTPS. The server stores only the token hash and returns the token once.
- Device tokens are scoped to one device, revocable, and never exposed to browser JavaScript.
- Device requests use `Authorization: Bearer <device-token>`; compare token hashes in constant time.
- All device routes require HTTPS, strict request-size limits, JSON validation, and rate limiting.
- Device-to-cloud traffic is outbound polling only. Never expose localhost services or accept inbound connections.
- Never log enrollment codes, device tokens, prompts, private media, or authorization headers.

## Proposed endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/local-node/enrollment-codes` | Admin session + same-origin | Create one-time code |
| POST | `/api/local-node/claim` | One-time code | Claim device and return device token once |
| GET | `/api/local-node/status` | Device token | Heartbeat and capability report |
| POST | `/api/local-node/jobs/claim` | Device token | Lease next compatible queued job |
| POST | `/api/local-node/jobs/:id/result` | Device token | Submit result for a leased job |
| POST | `/api/local-node/revoke` | Admin session + same-origin | Revoke a device |

## Proposed job lifecycle

`queued -> leased -> running -> succeeded | failed | cancelled`

- Leases expire; a crashed node must not hold a job forever.
- A job has a strict allowlisted `type`, bounded payload schema, deadline, and retry count.
- The node must reject unknown job types and invalid payloads.
- No arbitrary shell, Python, PowerShell, browser JavaScript, or remote command execution.
- Browser automation uses a dedicated clean browser profile and explicit per-domain allowlists.
- Publishing, account changes, payments, OAuth grants, deletion, and other consequential actions are never autonomous. They require owner approval in Admin.
- Preserve source media; write outputs to a separate workspace.
- Every job/result is auditable and associated with a device ID.

## Proposed D1 schema (migration must be reviewed before production)

```sql
CREATE TABLE IF NOT EXISTS cms_local_nodes (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','revoked')),
  capabilities_json TEXT NOT NULL DEFAULT '{}',
  last_seen_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS cms_local_node_enrollment_codes (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cms_local_node_jobs (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','leased','running','succeeded','failed','cancelled')),
  node_id TEXT,
  lease_expires_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 2,
  result_json TEXT,
  error_code TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_local_node_jobs_queue
  ON cms_local_node_jobs(status, created_at);
CREATE INDEX IF NOT EXISTS idx_local_node_jobs_node
  ON cms_local_node_jobs(node_id, status);
CREATE INDEX IF NOT EXISTS idx_local_node_codes_expiry
  ON cms_local_node_enrollment_codes(expires_at, used_at);
```

## Go-live gates

Do not enable `vanndik-node serve` until all are true:

1. Server routes are implemented and deployed on the intended VANNDIK origin.
2. D1 schema is backed up and migration is applied deliberately.
3. Admin enrollment, one-time claim, token rotation/revocation, and rate limits are tested.
4. Node polling, lease expiry, retries, and result submission pass integration tests.
5. Each handler has a strict schema and unit tests; unknown job types fail closed.
6. Browser automation is isolated and domain-allowlisted.
7. Publishing and other consequential actions remain approval-gated.
8. A Windows owner machine has installed the selected local tools and passed `doctor`.

Until then, the Local AI Node remains capability-detection-only. No production data or existing CMS routes are changed by this draft.
