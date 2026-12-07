from __future__ import annotations

import argparse
import importlib.util
import json
import os
import shutil
import urllib.request
from pathlib import Path


def _command(name: str) -> dict:
    path = shutil.which(name)
    if not path:
        return {"state": "not_installed", "path": None}
    return {"state": "detected", "path": path}


def _python_package(name: str) -> dict:
    return {"state": "available" if importlib.util.find_spec(name) else "not_installed"}


def _ollama() -> dict:
    try:
        req = urllib.request.Request("http://127.0.0.1:11434/api/version")
        with urllib.request.urlopen(req, timeout=1.5) as response:
            data = json.loads(response.read(4096).decode("utf-8"))
        return {"state": "available", "version": data.get("version", "unknown")}
    except Exception:
        return {"state": "offline"}


def doctor() -> dict:
    return {
        "node": {"name": "VANNDIK Local AI Node", "version": "0.1.0", "mode": "capability-detection-only"},
        "tools": {
            "ollama": _ollama(),
            "jan": {"state": "manual_check_required", "note": "Enable and verify Jan's local API explicitly before connecting."},
            "langgraph": _python_package("langgraph"),
            "browser_use": _python_package("browser_use"),
            "ffmpeg": _command("ffmpeg"),
            "upscayl": _command("upscayl"),
            "uvr": _command("UVR"),
            "meetily": _command("meetily"),
        },
        "hub": {
            "state": "not_configured" if not os.getenv("VANNDIK_HUB_URL") else "configured_but_api_not_enabled_by_starter",
            "token_present": bool(os.getenv("VANNDIK_DEVICE_TOKEN")),
        },
        "policy": {
            "paid_fallback": False,
            "arbitrary_shell_jobs": False,
            "automatic_publishing": False,
            "public_local_ports": False,
        },
    }


def serve() -> int:
    if not os.getenv("VANNDIK_HUB_URL") or not os.getenv("VANNDIK_DEVICE_TOKEN"):
        print("Hub enrollment is not configured. Run 'vanndik-node doctor' and wait for admin enrollment.")
        return 2
    print("This starter intentionally does not poll or execute jobs until the signed Hub API is deployed.")
    print("No jobs were executed.")
    return 3


def main() -> None:
    parser = argparse.ArgumentParser(prog="vanndik-node")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("doctor", help="Detect locally installed tools without contacting external services")
    sub.add_parser("serve", help="Start the node after secure Hub enrollment and API deployment")
    args = parser.parse_args()
    if args.command == "doctor":
        print(json.dumps(doctor(), indent=2))
    elif args.command == "serve":
        raise SystemExit(serve())


if __name__ == "__main__":
    main()
