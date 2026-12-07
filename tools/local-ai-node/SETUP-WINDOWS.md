# Windows setup — VANNDIK Local AI Node

This guide prepares the local computer. It does not enroll the computer or enable cloud job execution; the Hub API is not deployed yet.

## 1. Prerequisites

- Windows 10/11, 64-bit
- Python 3.11 or newer
- Git (optional)
- At least one local model runtime: Ollama OR Jan (choose one initially)
- Free disk space and RAM appropriate for the model you select

Do not buy a subscription, API credits, or a paid model service for this setup.

## 2. Get the project

Open PowerShell in a folder where you keep development projects:

```powershell
git clone https://github.com/dickv940-star/VANNDIK.git
cd VANNDIK/tools/local-ai-node
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -e .
```

If PowerShell blocks activation, use this process-scoped setting only for the current terminal:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
```

## 3. Install one local model runtime

### Option A — Ollama

Install Ollama from its official website, then open a new PowerShell window:

```powershell
ollama --version
ollama list
```

If no model is installed, choose a model compatible with the computer's RAM/VRAM. Model weights have their own licenses and download sizes; check both before use.

### Option B — Jan

Install Jan from its official website. Keep its local API disabled until you explicitly configure it. If you enable it later, bind it to loopback only and do not expose the port to the internet.

## 4. Check capabilities

From the Local AI Node folder with the virtual environment active:

```powershell
vanndik-node doctor
```

This reports detected tools only. It does not send your prompts or files to a hosted AI service.

## 5. Optional media tools

Install only what you need:
- FFmpeg for media conversion and inspection
- Upscayl for image upscaling
- UVR for vocal/instrument separation
- Meetily for meeting transcription
- LangGraph and Browser Use only when their workflows are enabled and tested

Check the exact software release license, model license, and third-party model/data terms before commercial use. Tool installation alone does not establish rights to input media or generated output.

## 6. Important current limitation

Do not run `vanndik-node serve` yet. Secure enrollment, server-side device routes, job leasing, and tested task handlers have not been deployed. The node deliberately refuses to execute cloud jobs until those components exist.

Never paste device tokens, OAuth tokens, passwords, or recovery codes into chat or commit them to Git.
