#!/usr/bin/env python3
"""Mocked checks for the screening worker. No real model or scholarly requests."""

from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORKER_PATH = os.path.join(ROOT, "screening", "worker.py")


def load_worker():
    work_dir = tempfile.mkdtemp(prefix="repozitorium-worker-")
    os.environ["SCREENING_WORK_DIR"] = work_dir
    os.environ["SCREENING_API_TOKEN"] = "test-screening-token"
    os.environ["REPOZITORIUM_BASE_URL"] = "http://127.0.0.1:9"
    spec = importlib.util.spec_from_file_location("screening_worker", WORKER_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


worker = load_worker()


class WorkerMockTests(unittest.TestCase):
    def test_reference_helpers(self):
        self.assertEqual(worker.normalise_doi("https://doi.org/10.1000/XYZ."), "10.1000/xyz")
        refs = worker.split_reference_block(
            "[1] Example Author. A sufficiently long reference title. 2020.\n"
            "[2] Other Author. Another sufficiently long reference title. 2021."
        )
        self.assertEqual(len(refs), 2)
        text = "Introduction\n\nReferences\n[1] Example Author. A sufficiently long reference title. 2020.\n"
        self.assertEqual(len(worker.references_from_pdf(text)), 1)
        self.assertGreaterEqual(worker.title_similarity("A Study of Rivers", "A Study of Rivers. Journal. 2020."), 0.8)

    def test_public_evidence_omits_source_text(self):
        public = worker.public_evidence([
            {"n": 1, "reference": "Example", "_source_excerpt": "secret full text", "_abstract": "abstract"}
        ])
        self.assertEqual(public, [{"n": 1, "reference": "Example"}])

    def test_unavailable_copy_is_unchecked(self):
        findings = worker.model_findings(
            {
                "provider": "gemini",
                "model": "example",
                "parsed": {"citations": [{"n": 1, "status": "problem", "note": "model note"}], "summary": "s"},
            },
            [{"n": 1, "reference": "Example reference text", "found": True, "full_text_status": "unavailable"}],
            "pdf_reference_list",
        )
        self.assertEqual(findings["citations"][0]["status"], "unchecked")
        self.assertIn("no permitted copy", findings["citations"][0]["reason"])

    def test_piracy_hosts_are_blocked(self):
        self.assertIsNone(worker.download_pdf("https://sci-hub.example/paper.pdf"))

    def test_extract_json_from_fenced_model_output(self):
        parsed = worker.extract_json('```json\n{"citation_accuracy": 8, "originality": 7, "methodology": 6}\n```')
        self.assertEqual(parsed["originality"], 7)

    def test_gemini_and_nvidia_calls_are_mocked(self):
        os.environ["GEMINI_API_KEY"] = "gemini-test-key"
        os.environ["NVIDIA_API_KEY"] = "nvidia-test-key"
        model_json = json.dumps({
            "citation_accuracy": 8,
            "originality": 7,
            "methodology": 9,
            "summary": "ok",
            "citations": [],
        })

        def fake_http(url, **kwargs):
            if "generativelanguage.googleapis.com" in url:
                body = {"candidates": [{"content": {"parts": [{"text": model_json}]}}], "usageMetadata": {}}
                return 200, {}, json.dumps(body).encode()
            if "integrate.api.nvidia.com" in url:
                body = {"choices": [{"message": {"content": model_json}}], "usage": {}}
                return 200, {}, json.dumps(body).encode()
            raise AssertionError(f"unexpected URL {url}")

        with mock.patch.object(worker, "http", side_effect=fake_http):
            gemini = worker.call_model("gemini:gemini-3.5-flash-lite", "prompt")
            nvidia = worker.call_model("nvidia:nvidia/nemotron-3.5-lightning-30b-a3b", "prompt")
        self.assertEqual(gemini["scores"]["citation_accuracy"], 8)
        self.assertEqual(nvidia["scores"]["methodology"], 9)

    def test_process_job_uses_mocked_models_and_asks_a_third_after_disagreement(self):
        paper = {
            "title": "Example paper",
            "authors_json": "[\"Example Author\"]",
            "abstract": "Abstract",
            "doi": None,
            "references_text": "",
        }
        state = {"runs": [], "status": "queued"}

        class FakeSite:
            def job(self, job_id):
                return {"job": {"id": job_id, "status": state["status"]}, "paper": paper, "runs": list(state["runs"])}

            def job_file(self, job_id):
                return b"%PDF-fake"

            def submit_model(self, job_id, payload):
                state["runs"].append({
                    "model_name": payload["model_name"],
                    "citation_accuracy": payload["citation_accuracy"],
                    "originality": payload["originality"],
                    "methodology": payload["methodology"],
                })
                if len(state["runs"]) == 2:
                    state["status"] = "awaiting_third_model"
                elif len(state["runs"]) >= 3:
                    state["status"] = "completed"
                return {"job": {"status": state["status"]}}

        scores = [
            {"citation_accuracy": 9, "originality": 9, "methodology": 9},
            {"citation_accuracy": 4, "originality": 4, "methodology": 4},
            {"citation_accuracy": 6, "originality": 6, "methodology": 6},
        ]

        def fake_call(spec, prompt):
            current = scores[len(state["runs"])]
            return {
                "spec": spec,
                "provider": spec.split(":", 1)[0],
                "model": spec.split(":", 1)[1],
                "scores": current,
                "parsed": {**current, "summary": "mocked", "citations": []},
                "usage": {},
                "seconds": 0.1,
            }

        with mock.patch.object(worker, "pdf_to_text", return_value="Extracted paper text that is long enough to screen."), \
             mock.patch.object(worker, "collect_references", return_value=([], "pdf_reference_list")), \
             mock.patch.object(worker, "build_evidence", return_value=[]), \
             mock.patch.object(worker, "call_model", side_effect=fake_call), \
             mock.patch.object(worker, "save_run"):
            report = worker.process_job(FakeSite(), {"id": 7}, 3)

        self.assertEqual(len(report["models"]), 3)
        self.assertEqual(report["models"][2]["role"], "third")
        self.assertEqual(report["status_after"], "completed")
        self.assertEqual(len({item["model"] for item in report["models"]}), 3)

    def test_scanned_pdf_without_text_is_not_screened(self):
        class FakeSite:
            def job(self, job_id):
                return {
                    "job": {"id": job_id, "status": "queued"},
                    "paper": {"title": "Scan", "references_text": ""},
                    "runs": [],
                }

            def job_file(self, job_id):
                return b"%PDF-scan"

        with mock.patch.object(worker, "pdf_to_text", return_value=""):
            report = worker.process_job(FakeSite(), {"id": 8}, 3)
        self.assertIn("no extractable text", report["error"])

    def test_recheck_uses_mocked_lookups(self):
        submitted = {}

        class FakeSite:
            def published_file(self, public_id):
                return b"%PDF-published"

            def submit_recheck(self, recheck_id, payload):
                submitted["payload"] = payload

        with mock.patch.object(worker, "pdf_to_text", return_value="Published paper text\nReferences\n"), \
             mock.patch.object(worker, "openalex", return_value=None), \
             mock.patch.object(worker, "collect_references", return_value=([], "")), \
             mock.patch.object(worker, "later_similar_works", return_value=[]), \
             mock.patch.object(worker, "save_run"):
            outcome = worker.process_recheck(FakeSite(), {"id": 3, "public_id": "abc", "title": "Published title"})

        self.assertEqual(outcome["later_plagiarism"]["method"].startswith("OpenAlex title search"), True)
        self.assertEqual(submitted["payload"]["recheck_id"], 3)

    def test_log_redacts_secrets(self):
        os.environ["GEMINI_API_KEY"] = "gemini-secret-value"
        with mock.patch("sys.stderr") as stderr:
            worker.log("using gemini-secret-value and api_key=abcd1234")
        written = "".join(call.args[0] for call in stderr.write.call_args_list)
        self.assertNotIn("gemini-secret-value", written)
        self.assertNotIn("abcd1234", written)
        self.assertIn("[redacted]", written)


if __name__ == "__main__":
    result = unittest.main(verbosity=2, exit=False)
    sys.exit(0 if result.result.wasSuccessful() else 1)
