from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any

from .client import memory_database_path
from .memory import retrieve_local_memory


AGENT_NAMES = {
    "team": "Tim VANNDIK", "sysadmin": "Arka", "researcher": "Ethan",
    "writer": "Sophia", "seo": "Daniel", "analyst": "Isabella",
    "editor": "Lucas", "media": "Maya", "catalog": "Rafi", "web": "Nadia",
}


def _system_prompt(job: dict[str, Any]) -> str:
    agent_id = str(job.get("agent_id") or "team")
    central = job.get("central_memory") or []
    local = retrieve_local_memory(memory_database_path(), str(job.get("message") or ""))
    memory_lines = [
        "[MEMORI PUSAT / " + str(item.get("key", "umum")) + "] " + str(item.get("value", ""))[:3000]
        for item in central
    ]
    memory_lines.extend(
        "[MEMORI LOKAL / " + str(item.get("category", "umum")) + "] " + str(item.get("content", ""))[:1500]
        for item in local
    )
    memory_text = "\n".join(memory_lines) if memory_lines else "Belum ada memori relevan."
    return (
        "Anda adalah VANNDIK AI, asisten pribadi dan rekan diskusi pemilik VANNDIK di Admin CMS. "
        "Anda dapat membahas pemrograman, desain, bisnis, analisis, strategi, dan topik umum. "
        "Gunakan bahasa Indonesia kecuali diminta bahasa lain. Berikan jawaban jelas, terstruktur, dan praktis. "
        "Jangan mengarang fakta, sumber, hasil pencarian langsung, atau status sistem. Anda tidak memiliki akses internet, "
        "browser, atau akses langsung untuk mengubah CMS. Jika diminta informasi real-time, minta sumber atau jelaskan keterbatasan. "
        "Jangan pernah mengklaim telah menerbitkan, menghapus, mengubah konfigurasi, menjalankan perintah, atau menyelesaikan tindakan di luar chat. "
        "Publikasi, penghapusan, perubahan keamanan, dan tindakan penting wajib melalui persetujuan Admin CMS. "
        "Jangan meminta password, token, API key, atau rahasia. "
        "Prioritas VANNDIK: biaya Rp0, Ollama dan SQLite lokal, Cloudflare sebagai infrastruktur utama. "
        "Agen yang diminta: " + AGENT_NAMES.get(agent_id, "Tim VANNDIK") + ". "
        "Gunakan memori berikut hanya jika relevan; pesan terbaru pengguna tetap menjadi acuan utama.\n\n" + memory_text
    )


def ask_ollama(job: dict[str, Any]) -> str:
    model = os.environ.get("VANNDIK_OLLAMA_MODEL", "gemma3:1b")
    messages = [{"role": "system", "content": _system_prompt(job)}]
    for item in (job.get("conversation") or [])[-14:]:
        role = str(item.get("role") or "")
        content = str(item.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            messages.append({"role": role, "content": content[:3000 if role == 'user' else 1200]})
    prompt = str(job.get("message") or "").strip()
    if not any(item["role"] == "user" and item["content"] == prompt for item in messages):
        messages.append({"role": "user", "content": prompt})
    payload = json.dumps({
        "model": model, "messages": messages, "stream": False,
        "options": {"temperature": 0.3, "num_ctx": 6144, "num_predict": 900, "num_thread": 4},
    }).encode("utf-8")
    req = urllib.request.Request("http://127.0.0.1:11434/api/chat", data=payload,
                                 headers={"Content-Type": "application/json", "Accept": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=180) as response:
            result = json.loads(response.read(2_000_000).decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = error.read(1000).decode("utf-8", errors="replace")
        raise RuntimeError("OLLAMA_HTTP_" + str(error.code) + ": " + detail[:300]) from None
    except (urllib.error.URLError, TimeoutError) as error:
        raise RuntimeError("OLLAMA_UNAVAILABLE: " + str(error)) from None
    answer = str((result.get("message") or {}).get("content") or "").strip()
    if not answer:
        raise RuntimeError("OLLAMA_EMPTY_RESPONSE")
    return answer[:30000]
