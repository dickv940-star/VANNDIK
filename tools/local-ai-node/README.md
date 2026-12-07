# VANNDIK Local AI Node

Companion service that connects the VANNDIK Admin AI Room to Ollama on the owner's computer. The node initiates outbound HTTPS requests to the Hub; it never exposes Ollama or a local port to the public internet.

## Requirements

- Python 3.11+
- Ollama running on `127.0.0.1:11434`
- Model `gemma3:1b` installed (or set `VANNDIK_OLLAMA_MODEL`)
- VANNDIK Admin owner access to create a one-time enrollment code

## Install and enroll (Windows PowerShell)

From `tools/local-ai-node` with the virtual environment active:

```powershell
pip install -e .
vanndik-node doctor
```

In VANNDIK Admin → AI Publishing Assistant, create a Local AI Node enrollment code. It expires after 10 minutes and can be used once.

Then run:

```powershell
vanndik-node enroll --hub-url https://vanndik.pages.dev --code PASTE_ONE_TIME_CODE_HERE
vanndik-node serve
```

The device token is stored under `%APPDATA%\VANNDIK\local-node.json`. It is not printed. Keep the Windows account protected and do not commit or share that file.

## Operation

- The node polls the authenticated Cloudflare Pages API over HTTPS.
- Ollama remains bound to loopback; no Cloudflare Tunnel or public inbound port is required.
- The node reads relevant entries from the existing `vanndik_memory.db` `project_memory` table in read-only mode.
- D1 central memory is included with each chat job.
- Responses are written back to the existing Admin AI Room history.
- No hosted model, paid API, API credit, arbitrary shell command, browser automation, CMS mutation, or automatic publishing is executed by this node.
- When the computer is off, the node cannot answer. Start `vanndik-node serve` when you want local AI available.
