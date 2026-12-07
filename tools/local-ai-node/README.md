# VANNDIK Local AI Node (starter)

This is the device-side companion for the VANNDIK AI Hub. It is intentionally fail-closed and does not execute arbitrary shell commands. The Cloudflare enrollment/claim API must be deployed before setting `VANNDIK_HUB_URL` and `VANNDIK_DEVICE_TOKEN`.

## Requirements

- Python 3.11+
- Owner-controlled Windows, macOS or Linux computer
- Optional local tools: Ollama or Jan, LangGraph, Browser Use, FFmpeg, Upscayl, UVR, Meetily
- No hosted browser, paid LLM API, or paid fallback is included

## Setup

1. Create a dedicated folder for the node and a Python virtual environment.
2. Install this package in editable mode.
3. Copy `.env.example` to `.env`.
4. Set the Hub URL and device token only after the administrator enrolls this device in VANNDIK Admin.
5. Run `vanndik-node doctor` to inspect installed tools.
6. Run `vanndik-node serve` only after the matching Worker API is deployed.

Do not commit `.env`, device tokens, OAuth tokens, browser profiles, or media files.

## Safety boundary

- The node only reports capabilities in this starter release; job execution is disabled until the signed job protocol and server routes are deployed.
- Never expose Ollama/Jan/Browser Use ports to the public internet.
- Use a separate browser profile without personal logged-in sessions.
- Do not run commands received from the cloud as shell input.
- Keep original media unchanged; write outputs into a separate workspace.
- A detected executable does not mean its license, model license, or output rights are cleared.

## Current capability detection

- Ollama: checks the local version endpoint on loopback.
- Jan: detects a common local API port only; configure/verify the exact API endpoint in Jan before enabling inference.
- FFmpeg: checks the executable version.
- Upscayl, UVR and Meetily: checks whether their executables are present.
- LangGraph and Browser Use: checks Python package availability.

No external AI provider is configured. The node has no paid fallback code.
