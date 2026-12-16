"""Regression tests for VANNDIK's external animation worker."""
import os
import unittest

os.environ.setdefault("VANNDIK_API_BASE", "https://example.invalid")
os.environ.setdefault("ANIMATION_WORKER_TOKEN", "test-token")

from worker import output_file, replace_tokens


class OutputFileTests(unittest.TestCase):
    def test_returns_first_video_output(self):
        expected = {"filename": "render.mp4", "subfolder": "vanndik", "type": "output"}
        history = {"outputs": {"1": {"images": [{"filename": "still.png"}]}, "2": {"videos": [expected]}}}
        self.assertEqual(output_file(history), expected)

    def test_rejects_image_only_workflow(self):
        history = {"outputs": {"1": {"images": [{"filename": "still.png"}]}}}
        with self.assertRaisesRegex(RuntimeError, "tidak menghasilkan video"):
            output_file(history)

    def test_rejects_gif_only_workflow(self):
        history = {"outputs": {"1": {"gifs": [{"filename": "animation.gif"}]}}}
        with self.assertRaisesRegex(RuntimeError, "tidak menghasilkan video"):
            output_file(history)

    def test_rejects_empty_outputs(self):
        with self.assertRaisesRegex(RuntimeError, "tidak menghasilkan video"):
            output_file({"outputs": {}})


class WorkflowTokenTests(unittest.TestCase):
    def test_replaces_prompt_tokens_recursively(self):
        value = {"node": {"text": "__VANNDIK_PROMPT__"}, "seed": "__VANNDIK_SEED__"}
        job = {"prompt": "scene", "negative_prompt": "blur", "metadata": {"seed": 42}}
        self.assertEqual(replace_tokens(value, job), {"node": {"text": "scene"}, "seed": "42"})

    def test_keeps_unrelated_values(self):
        value = {"steps": 20, "text": "fixed"}
        self.assertEqual(replace_tokens(value, {"prompt": "scene"}), value)


if __name__ == "__main__":
    unittest.main()
