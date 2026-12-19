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

# Conservative defaults for the owner's 8 GB Windows machine.
OLLAMA_NUM_CTX = 4096
OLLAMA_NUM_PREDICT = 384
OLLAMA_NUM_THREAD = 4
OLLAMA_KEEP_ALIVE = "10m"
MAX_HISTORY_MESSAGES = 10


def _system_prompt(job: dict[str, Any]) -> str:
    agent_id = str(job.get("agent_id") or "team")
    central = job.get("central_memory") or []
    local = retrieve_local_memory(
        memory_database_path(), str(job.get("message") or ""), limit=3
    )
    memory_lines = [
        "[MEMORI PUSAT / " + str(item.get("key", "umum")) + "] "
        + str(item.get("value", ""))[:1200]
        for item in central[:5]
    ]
    memory_lines.extend(
        "[MEMORI LOKAL / " + str(item.get("category", "umum")) + "] "
        + str(item.get("content", ""))[:800]
        for item in local
    )
    memory_text = "\n".join(memory_lines) if memory_lines else "Belum ada memori relevan."
    return (
        "Anda adalah VANNDIK AI, asisten pribadi dan rekan diskusi pemilik VANNDIK di Admin CMS. "
        "Anda dapat membahas pemrograman, desain, bisnis, analisis, strategi, dan topik umum. "
        "Gunakan bahasa Indonesia kecuali diminta bahasa lain. Berikan jawaban jelas, terstruktur, dan praktis. "
        "Utamakan jawaban ringkas tanpa menghilangkan langkah penting; berikan detail atau kode lebih panjang "
        "jika memang diminta pengguna. "
        "Jangan mengarang fakta, sumber, hasil pencarian langsung, atau status sistem. Anda tidak memiliki akses internet, "
        "browser, atau akses langsung untuk mengubah CMS. Jika diminta informasi real-time, minta sumber atau jelaskan keterbatasan. "
        "Jangan pernah mengklaim telah menerbitkan, menghapus, mengubah konfigurasi, menjalankan perintah, atau menyelesaikan tindakan di luar chat. "
        "Publikasi, penghapusan, perubahan keamanan, dan tindakan penting wajib melalui persetujuan Admin CMS. "
        "Jangan meminta password, token, API key, atau rahasia. "
        "Prioritas VANNDIK: biaya Rp0, Ollama dan SQLite lokal, Cloudflare sebagai infrastruktur utama. "
        "Agen yang diminta: " + AGENT_NAMES.get(agent_id, "Tim VANNDIK") + ". "
        "Gunakan memori berikut hanya jika relevan; pesan terbaru pengguna tetap menjadi acuan utama.\n\n" + memory_text
    )


def build_chat_payload(job: dict[str, Any], model: str | None = None) -> dict[str, Any]:
    """Build a bounded Ollama request suitable for low-memory local nodes."""
    selected_model = model or os.environ.get("VANNDIK_OLLAMA_MODEL", "gemma3:1b")
    messages = [{"role": "system", "content": _system_prompt(job)}]
    conversation = (job.get("conversation") or [])[-MAX_HISTORY_MESSAGES:]
    for item in conversation:
        role = str(item.get("role") or "")
        content = str(item.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            limit = 1800 if role == "user" else 900
            messages.append({"role": role, "content": content[:limit]})
    prompt = str(job.get("message") or "").strip()
    if not any(item["role"] == "user" and item["content"] == prompt for item in messages):
        messages.append({"role": "user", "content": prompt})
    return {
        "model": selected_model,
        "messages": messages,
        "stream": False,
        "keep_alive": OLLAMA_KEEP_ALIVE,
        "options": {
            "temperature": 0.3,
            "num_ctx": OLLAMA_NUM_CTX,
            "num_predict": OLLAMA_NUM_PREDICT,
            "num_thread": OLLAMA_NUM_THREAD,
        },
    }


def ask_ollama(job: dict[str, Any]) -> str:
    payload = json.dumps(build_chat_payload(job), ensure_ascii=False).encode("utf-8")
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
