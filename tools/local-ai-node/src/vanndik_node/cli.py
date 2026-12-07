from __future__ import annotations

import argparse
import json
import os
import platform
import sys
import time
from typing import Any

from .client import config_path, enroll, load_config, memory_database_path, ollama_status, request_json, validate_hub_url
from .runtime import ask_ollama

VERSION = "0.2.0"


def doctor() -> dict[str, Any]:
    config = load_config()
    ollama = ollama_status()
    model = os.environ.get("VANNDIK_OLLAMA_MODEL", "gemma3:1b")
    return {
        "node": {"name": "VANNDIK Local AI Node", "version": VERSION, "mode": "outbound-polling"},
        "ollama": {**ollama, "selected_model": model, "model_installed": model in ollama.get("models", []) or any(x.startswith(model + ":") for x in ollama.get("models", []))},
        "hub": {"configured": bool(config.get("hub_url") and config.get("device_token")), "hub_url": config.get("hub_url", ""), "device_id": config.get("device_id", "")},
        "memory": {"database_path": str(memory_database_path()), "available": memory_database_path().exists()},
        "config_path": str(config_path()),
        "policy": {"paid_fallback": False, "arbitrary_shell_jobs": False, "automatic_publishing": False, "public_local_ports": False},
    }


def command_enroll(args: argparse.Namespace) -> int:
    try:
        result = enroll(args.hub_url, args.code, args.label)
        print("Perangkat berhasil didaftarkan.")
        print("ID perangkat:", result["device_id"])
        print("Konfigurasi tersimpan di:", result["config_path"])
        print("Token tidak ditampilkan. Jangan bagikan file konfigurasi.")
        return 0
    except Exception as error:
        print("Enrollment gagal:", error, file=sys.stderr)
        return 2


def serve(poll_seconds: float = 2.0) -> int:
    config = load_config()
    hub = str(config.get("hub_url") or "").rstrip("/")
    token = str(config.get("device_token") or "")
    device_id = str(config.get("device_id") or "")
    if not hub or not token or not device_id:
        print("Perangkat belum terdaftar. Gunakan vanndik-node enroll dari Admin CMS.")
        return 2
    hub = validate_hub_url(hub)
    model = os.environ.get("VANNDIK_OLLAMA_MODEL", "gemma3:1b")
    state = ollama_status()
    if not state.get("online"):
        print("Ollama belum aktif di 127.0.0.1:11434. Jalankan Ollama terlebih dahulu.")
        return 3
    if model not in state.get("models", []) and not any(x.startswith(model + ":") for x in state.get("models", [])):
        print("Model", model, "belum terpasang. Model terdeteksi:", ", ".join(state.get("models", [])) or "(kosong)")
        return 3
    print("VANNDIK Local AI Node aktif | Hub:", hub, "| Model:", model)
    print("Tekan Ctrl+C untuk berhenti. Tidak ada port lokal yang dibuka ke internet.")
    last_heartbeat = 0.0
    while True:
        try:
            now = time.monotonic()
            if now - last_heartbeat >= 15:
                request_json(hub + "/api/cms/local-node/heartbeat", {
                    "model": model, "ollama": "online", "memory_db": memory_database_path().exists(),
                    "platform": platform.system(), "version": VERSION,
                }, token=token)
                last_heartbeat = now
            result = request_json(hub + "/api/cms/local-node/jobs/claim", {}, token=token)
            job = result.get("job")
            if not job:
                time.sleep(max(1.0, poll_seconds))
                continue
            job_id, lease = str(job.get("id") or ""), str(job.get("lease_token") or "")
            print("Memproses percakapan:", job_id)
            try:
                answer = ask_ollama(job)
                request_json(hub + "/api/cms/local-node/jobs/" + job_id + "/result",
                             {"lease_token": lease, "answer": answer, "model": model}, token=token)
                print("Jawaban dikirim ke Admin CMS:", job_id)
            except Exception as error:
                code = str(error).split(":", 1)[0][:80].replace(" ", "_") or "LOCAL_AI_FAILED"
                try:
                    request_json(hub + "/api/cms/local-node/jobs/" + job_id + "/result",
                                 {"lease_token": lease, "error_code": code}, token=token)
                except Exception as submit_error:
                    print("Gagal mengirim status error:", submit_error, file=sys.stderr)
                print("Pekerjaan gagal:", code, file=sys.stderr)
        except KeyboardInterrupt:
            print("\nVANNDIK Local AI Node dihentikan.")
            return 0
        except Exception as error:
            print("Koneksi Hub bermasalah; mencoba kembali:", error, file=sys.stderr)
            time.sleep(max(3.0, poll_seconds))


def main() -> None:
    parser = argparse.ArgumentParser(prog="vanndik-node")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("doctor", help="Periksa Ollama, model, Hub, dan database memori lokal")
    enroll_parser = sub.add_parser("enroll", help="Daftarkan perangkat dengan kode sekali pakai")
    enroll_parser.add_argument("--hub-url", required=True)
    enroll_parser.add_argument("--code", required=True)
    enroll_parser.add_argument("--label", default=platform.node() or "VANNDIK Windows Node")
    serve_parser = sub.add_parser("serve", help="Jalankan polling aman ke VANNDIK AI Hub")
    serve_parser.add_argument("--poll-seconds", type=float, default=2.0)
    args = parser.parse_args()
    if args.command == "doctor":
        print(json.dumps(doctor(), indent=2, ensure_ascii=False))
    elif args.command == "enroll":
        raise SystemExit(command_enroll(args))
    elif args.command == "serve":
        raise SystemExit(serve(args.poll_seconds))


if __name__ == "__main__":
    main()
