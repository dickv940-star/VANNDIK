from __future__ import annotations

import unittest
from unittest.mock import patch

from vanndik_node.runtime import (
    MAX_HISTORY_MESSAGES,
    OLLAMA_KEEP_ALIVE,
    OLLAMA_NUM_CTX,
    OLLAMA_NUM_PREDICT,
    OLLAMA_NUM_THREAD,
    build_chat_payload,
)


class RuntimePayloadTests(unittest.TestCase):
    @patch("vanndik_node.runtime.retrieve_local_memory", return_value=[])
    def test_payload_uses_low_memory_defaults(self, _memory) -> None:
        payload = build_chat_payload({"message": "Halo"}, model="gemma3:1b")

        self.assertEqual(payload["model"], "gemma3:1b")
        self.assertFalse(payload["stream"])
        self.assertEqual(payload["keep_alive"], OLLAMA_KEEP_ALIVE)
        self.assertEqual(
            payload["options"],
            {
                "temperature": 0.3,
                "num_ctx": OLLAMA_NUM_CTX,
                "num_predict": OLLAMA_NUM_PREDICT,
                "num_thread": OLLAMA_NUM_THREAD,
            },
        )
        self.assertEqual(payload["messages"][-1], {"role": "user", "content": "Halo"})

    @patch("vanndik_node.runtime.retrieve_local_memory", return_value=[])
    def test_payload_bounds_history_and_message_lengths(self, _memory) -> None:
        conversation = [
            {"role": "user" if index % 2 == 0 else "assistant", "content": "x" * 2500}
            for index in range(12)
        ]
        conversation[-1] = {"role": "user", "content": "Pertanyaan terbaru"}
        payload = build_chat_payload(
            {"message": "Pertanyaan terbaru", "conversation": conversation},
            model="gemma3:1b",
        )

        history = payload["messages"][1:]
        self.assertLessEqual(len(history), MAX_HISTORY_MESSAGES)
        self.assertEqual(history[-1], {"role": "user", "content": "Pertanyaan terbaru"})
        self.assertTrue(all(len(item["content"]) <= 1800 for item in history if item["role"] == "user"))
        self.assertTrue(all(len(item["content"]) <= 900 for item in history if item["role"] == "assistant"))


if __name__ == "__main__":
    unittest.main()
