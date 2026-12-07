from __future__ import annotations

import json
import os
import platform
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any
from urllib.parse import urlparse


def config_path() -> Path:
    root = Path(os.environ.get("APPDATA") or (Path.home() / ".config"))
    return root / "VANNDIK" / "local-node.json"


def memory_database_path() -> Path:
    explicit = os.environ.get("VANNDIK_MEMORY_DB")
    return Path(explicit).expanduser() if explicit else Path.cwd() / "vanndik_memory.db"


def load_config() -> dict[str, Any]:
    try:
        data = json.loads(config_path().read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def save_config(data: dict[str, Any]) -> None:
    path = config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        os.chmod(temp, 0o600)
    except OSError:
        pass
    temp.replace(path)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def validate_hub_url(value: str) -> str:
    url = value.strip().rstrip("/")
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.hostname != "vanndik.pages.dev" or parsed.port or parsed.path not in ("", "/") or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError("Hub URL harus menggunakan https://vanndik.pages.dev tanpa path, port, kredensial, query, atau fragment.")
    return "https://vanndik.pages.dev"


def request_json(url: str, payload: dict | None = None, token: str | None = None, timeout: float = 20) -> dict:
    headers = {"Accept": "application/json"}
    data = None
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if payload is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            raw = response.read(300000)
    except urllib.error.HTTPError as error:
        detail = error.read(4000).decode("utf-8", errors="replace")
        try:
            message = json.loads(detail).get("error", "HTTP " + str(error.code))
        except json.JSONDecodeError:
            message = "HTTP " + str(error.code)
        raise RuntimeError(str(message)) from None
    except (urllib.error.URLError, TimeoutError) as error:
        raise RuntimeError("Hub tidak dapat dijangkau: " + str(error)) from None
    try:
        value = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise RuntimeError("Respons Hub bukan JSON yang valid.") from None
    if not isinstance(value, dict):
        raise RuntimeError("Format respons Hub tidak valid.")
    return value


def enroll(hub_url: str, code: str, label: str) -> dict:
    hub = validate_hub_url(hub_url)
    result = request_json(hub + "/api/cms/local-node/claim", {"code": code.strip(), "label": label})
    if not result.get("ok") or not result.get("device_token"):
        raise RuntimeError("Enrollment gagal: token perangkat tidak diterima.")
    config = {
        "hub_url": hub,
        "device_id": result["device_id"],
        "device_token": result["device_token"],
        "label": label,
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    save_config(config)
    return {"ok": True, "device_id": config["device_id"], "config_path": str(config_path())}


def ollama_status() -> dict:
    try:
        result = request_json("http://127.0.0.1:11434/api/tags", timeout=3)
        models = [str(item.get("name", "")) for item in result.get("models", [])]
        return {"online": True, "models": models}
    except Exception as error:
        return {"online": False, "models": [], "error": str(error)}


def platform_label() -> str:
    return platform.system() + " " + platform.release()
