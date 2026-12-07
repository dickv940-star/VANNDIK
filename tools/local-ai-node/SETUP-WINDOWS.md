# Windows setup — VANNDIK Local AI Node

This setup connects the VANNDIK Admin AI Room to Ollama running on your Windows computer. The node makes outbound HTTPS requests to VANNDIK; it does not expose Ollama or open a public local port.

## 1. Requirements

- Windows 10/11, 64-bit
- Python 3.11+
- Ollama installed and running
- Model `gemma3:1b` installed
- Owner access to VANNDIK Admin at `https://vanndik.pages.dev/admin/`

Do not buy a subscription, API credits, or a paid model service.

## 2. Prepare the Python environment

Open PowerShell in:

```powershell
cd C:\Users\lenovo\VANNDIK\tools\local-ai-node
`.\.venv\Scripts\Activate.ps1`
pip install -e .
```

If the virtual environment does not exist yet:

```powershell
py -3.11 -m venv .venv
`.\.venv\Scripts\Activate.ps1`
pip install -e .
```

If PowerShell blocks activation, use this process-scoped setting for the current terminal only:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
`.\.venv\Scripts\Activate.ps1`
```

## 3. Check Ollama and local memory

```powershell
ollama list
vanndik-node doctor
```

Confirm that `gemma3:1b` appears in the Ollama model list. The node reads the existing `vanndik_memory.db` `project_memory` table in read-only mode. If the database is in a different folder, set its path before starting the node:

```powershell
$env:VANNDIK_MEMORY_DB = "C:\Users\lenovo\VANNDIK\tools\local-ai-node\vanndik_memory.db"
```

## 4. Enroll this computer from Admin CMS

1. Sign in to `https://vanndik.pages.dev/admin/`.
2. Open **AI Publishing Assistant**.
3. In **HUB VANNDIK AI LOKAL**, select **Hubungkan komputer ini**.
4. Copy the generated one-time PowerShell command. The code expires after 10 minutes and can only be used once.
5. Paste and run that command in the PowerShell window from step 2.

The command has this form:

```powershell
vanndik-node enroll --hub-url https://vanndik.pages.dev --code ONE_TIME_CODE
```

The device token is saved under `%APPDATA%\VANNDIK\local-node.json`. The token is not printed. Do not share or commit this file.

## 5. Start VANNDIK AI

Keep the same PowerShell window open and run:

```powershell
vanndik-node serve
```

Leave it running while you use the Admin AI chat. The node polls the Hub every few seconds. Replies appear in the existing AI Room history; the browser refreshes the conversation automatically.

## Security and cost boundaries

- Ollama stays on `127.0.0.1:11434`; no Cloudflare Tunnel or inbound port is required.
- Local AI Room conversations use Ollama on this enrolled computer, not hosted model providers.
- When the computer or node is offline, messages remain queued until the node reconnects.
- The node does not run arbitrary shell/PowerShell commands, browser automation, CMS mutations, or automatic publishing.
- The node reads local project memory but does not modify the SQLite database or automatically save new memories.
- Publishing, deletion, account/security changes, and other consequential actions remain in the Admin approval workflow.
