from __future__ import annotations

import re
import sqlite3
from pathlib import Path


def retrieve_local_memory(database: Path, prompt: str, limit: int = 8) -> list[dict]:
    if not database.exists():
        return []
    try:
        connection = sqlite3.connect(f"file:{database.resolve().as_posix()}?mode=ro", uri=True, timeout=2)
        connection.row_factory = sqlite3.Row
        tables = {row["name"] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if "project_memory" not in tables:
            connection.close()
            return []
        columns = {row["name"] for row in connection.execute("PRAGMA table_info(project_memory)")}
        category_expr = "category" if "category" in columns else "'umum'"
        terms = list(dict.fromkeys(re.findall(r"[a-zA-Z0-9_]{3,}", prompt.lower())))[:8]
        rows = []
        if terms:
            clauses = " OR ".join("LOWER(content) LIKE ?" for _ in terms)
            rows = connection.execute(
                f"SELECT id,content,{category_expr} AS category FROM project_memory WHERE {clauses} ORDER BY id DESC LIMIT ?",
                tuple("%" + term + "%" for term in terms) + (limit,),
            ).fetchall()
        if not rows:
            rows = connection.execute(
                f"SELECT id,content,{category_expr} AS category FROM project_memory ORDER BY id DESC LIMIT ?",
                (min(limit, 5),),
            ).fetchall()
        connection.close()
        return [{"id": int(row["id"]), "category": str(row["category"] or "umum"), "content": str(row["content"])} for row in rows]
    except (sqlite3.Error, OSError):
        return []
