from __future__ import annotations

import sqlite3
import tempfile
import unittest
from pathlib import Path

from vanndik_node.memory import retrieve_local_memory
from vanndik_node.client import validate_hub_url


class LocalMemoryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.database = Path(self.temp.name) / "vanndik_memory.db"
        connection = sqlite3.connect(self.database)
        connection.execute("CREATE TABLE project_memory (id INTEGER PRIMARY KEY, content TEXT NOT NULL, category TEXT NOT NULL)")
        connection.executemany(
            "INSERT INTO project_memory(content, category) VALUES(?, ?)",
            [
                ("Domain resmi VANNDIK adalah vanndik.pages.dev.", "proyek"),
                ("Ollama dan SQLite lokal dengan biaya Rp0.", "teknis"),
                ("Gunakan Cloudflare sebagai infrastruktur utama.", "keputusan"),
            ],
        )
        connection.commit()
        connection.close()

    def tearDown(self) -> None:
        self.temp.cleanup()

    def test_keyword_search_returns_relevant_memory(self) -> None:
        results = retrieve_local_memory(self.database, "Ollama SQLite", limit=5)
        self.assertTrue(any("Ollama" in item["content"] for item in results))
        self.assertTrue(all("id" in item and "category" in item for item in results))

    def test_fallback_returns_recent_memory(self) -> None:
        results = retrieve_local_memory(self.database, "???", limit=2)
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0]["category"], "keputusan")

    def test_database_is_read_only(self) -> None:
        before = sqlite3.connect(self.database).execute("SELECT COUNT(*) FROM project_memory").fetchone()[0]
        retrieve_local_memory(self.database, "VANNDIK", limit=5)
        after = sqlite3.connect(self.database).execute("SELECT COUNT(*) FROM project_memory").fetchone()[0]
        self.assertEqual(before, after)

    def test_hub_url_is_pinned_to_official_domain(self) -> None:
        self.assertEqual(validate_hub_url("https://vanndik.pages.dev/"), "https://vanndik.pages.dev")
        with self.assertRaises(ValueError):
            validate_hub_url("https://example.com")



if __name__ == "__main__":
    unittest.main()
