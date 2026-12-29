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

    def test_footnote_fallback_extracts_legal_citations_and_ignores_plain_text(self):
        footnote_paper = (
            "Introduction: the non-human corporations\n"
            "The assessment of liability is founded in European law.4\n"
            "\n"
            "1 Director of Research Centre for Competition Policy. Artificial intelligence was used to improve the language.\n"
            "2 The proposed bill is not yet public at the time of writing.\n"
            "3 Javier Milei: Argentina invites AI to free itself. Financial Times, 4 June 2026. https://www.ft.com/content/example\n"
            "4 See e.g. Case T-128/98. Aéroports de Paris v Commission of the European Communities. ECLI:EU:T:2000:290.\n"
            "5 Ibid. 124 and Case C-41/90. Klaus Höfner and Fritz Elser v Macrotron GmbH. ECLI:EU:C:1991:161.\n"
            "6 Of course state immunity might apply in certain cases.\n"
            "7 Case C-41/90. Klaus Höfner and Fritz Elser v Macrotron GmbH. ECLI:EU:C:1991:161. 21.\n"
        )
        refs = worker.references_from_pdf(footnote_paper)
        self.assertGreaterEqual(len(refs), 4)
        joined = " ".join(refs)
        self.assertIn("ECLI:EU:T:2000:290", joined)
        self.assertIn("Financial Times", joined)
        self.assertIn("Höfner", joined)
        self.assertFalse(any("proposed bill is not yet public" in ref for ref in refs))
        self.assertFalse(any(ref.startswith("Director of Research Centre") for ref in refs))
        collected, source = worker.collect_references("", footnote_paper)
        self.assertEqual(source, "pdf_footnotes")
        self.assertEqual(len(collected), len(refs))

        headed = (
            "Introduction with a footnote marker.1\n"
            "1 Case C-41/90. Klaus Höfner and Fritz Elser v Macrotron GmbH. ECLI:EU:C:1991:161.\n"
            "\nReferences\n"
            "[1] Example Author. A sufficiently long reference title. 2020.\n"
        )
        headed_refs = worker.references_from_pdf(headed)
        self.assertEqual(len(headed_refs), 1)
        self.assertIn("sufficiently long reference title", headed_refs[0])

        self.assertEqual(worker.references_from_pdf("A short essay with no citations, years, or footnotes.\n"), [])
        self.assertEqual(
            worker.references_from_pdf("Method\n1 Collect the sample from the archive.\n2 Code the interviews.\n"),
            [],
        )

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
        self.assertEqual(findings["citations"][0]["reason"], worker.REASON_NO_PERMITTED_COPY)
        self.assertIn("engedélyezett példánya", findings["citations"][0]["reason"])
        self.assertNotIn("no permitted copy", findings["citations"][0]["reason"])

    def test_missing_index_hit_reason_is_hungarian(self):
        findings = worker.model_findings(
            {
                "provider": "gemini",
                "model": "example",
                "parsed": {"citations": [{"n": 1, "status": "unchecked", "note": "nincs találat"}], "summary": "s"},
            },
            [{"n": 1, "reference": "Unknown cited work", "found": False, "full_text_status": "unavailable"}],
            "pdf_reference_list",
        )
        self.assertEqual(findings["citations"][0]["status"], "unchecked")
        self.assertEqual(findings["citations"][0]["reason"], worker.REASON_NOT_FOUND_NO_COPY)
        self.assertIn("OpenAlex", findings["citations"][0]["reason"])
        self.assertIn("engedélyezett példány", findings["citations"][0]["reason"])
        self.assertNotIn("cited work not found", findings["citations"][0]["reason"])

    def test_prompts_require_hungarian_author_analysis(self):
        paper = {
            "title": "Example English paper",
            "authors_json": "[\"Example Author\"]",
            "abstract": "Abstract",
            "doi": None,
        }
        prompt = worker.build_prompt(paper, "English paper text about citations.", [], "pdf_reference_list")
        self.assertIn(worker.SYSTEM_RULES, prompt)
        self.assertIn("Write ALL free-text findings in clear, natural academic Hungarian", prompt)
        self.assertIn("whether the paper itself is in English or Hungarian", prompt)
        self.assertIn("summary, summary_hu, originality_note, methodology_note, concerns, and citations[].note", prompt)
        self.assertIn("summary_en", prompt)
        self.assertIn("Keep JSON keys in English", prompt)
        self.assertIn("checked, unchecked, problem, verified, invalid, retracted", prompt)
        self.assertIn("Keep exact paper titles, DOIs, ECLIs, URLs, and quoted reference strings verbatim", prompt)
        self.assertIn("ECR/EBHT/EBHR", prompt)
        self.assertIn("I-00000", prompt)
        self.assertIn("do not lower the citation-accuracy score", prompt)
        self.assertNotIn("Write findings in English", prompt)
        self.assertIn("Example English paper", prompt)

    def test_piracy_hosts_are_blocked(self):
        self.assertIsNone(worker.download_pdf("https://sci-hub.example/paper.pdf"))

    def test_extract_json_from_fenced_model_output(self):
        parsed = worker.extract_json('```json\n{"citation_accuracy": 8, "originality": 7, "methodology": 6}\n```')
        self.assertEqual(parsed["originality"], 7)

    def test_cli_calls_are_mocked_and_do_not_use_paid_apis(self):
        model_json = json.dumps({
            "citation_accuracy": 8,
            "originality": 7,
            "methodology": 9,
            "summary": "ok",
            "citations": [],
        })
        calls = []

        def fake_cli(args, **kwargs):
            calls.append(args)
            self.assertNotIn("--always-approve", args)
            self.assertNotIn("--dangerously-skip-permissions", args)
            self.assertNotIn("GEMINI_API_KEY", kwargs.get("cwd", ""))
            if args[1:] == ["usage", "--json"] and args[0] == worker.GROK_BIN:
                return 1, "", "Error: `grok usage` can't show your plan's usage here yet. Run /usage inside grok instead."
            if args[1:] == ["login", "--status"]:
                return 0, "signed in", ""
            if args[1:] == ["usage", "--json"] and args[0] == worker.AGY_BIN:
                return 0, json.dumps(self.nested_usage(0.81, 0.99, 0)), ""
            if args[1:3] == ["sessions", "delete"]:
                return 0, "", ""
            if args[1:4] == ["conversations", "clean", "--yes"]:
                return 0, "", ""
            if args[0] == worker.GROK_BIN:
                self.assertIn("--prompt-file", args)
                self.assertNotIn("--system-prompt-file", args)
                self.assertIn("--model", args)
                self.assertIn("grok-4.7", args)
                self.assertNotIn("grok-4.7-build", args)
                self.assertIn("--sandbox", args)
                self.assertIn("strict", args)
                self.assertIn("dontAsk", args)
                disallowed = args[args.index("--disallowed-tools") + 1]
                self.assertNotIn("GetMcpTools", disallowed)
                self.assertNotIn("lsp", disallowed.split(","))
                prompt_path = args[args.index("--prompt-file") + 1]
                with open(prompt_path, encoding="utf-8") as handle:
                    prompt_text = handle.read()
                self.assertIn(worker.SYSTEM_RULES, prompt_text)
                self.assertIn("Return ONLY a JSON object", prompt_text)
                self.assertIn("prompt", prompt_text)
                return 0, json.dumps({"text": model_json, "sessionId": "sess-1", "usage": {}}), ""
            if "--print" in args:
                printed = args[args.index("--print") + 1]
                self.assertIn(worker.SYSTEM_RULES, printed)
                self.assertIn("Return ONLY a JSON object", printed)
                return 0, json.dumps({
                    "conversation_id": "conv-1",
                    "status": "SUCCESS",
                    "response": model_json,
                    "usage": {},
                }), ""
            raise AssertionError(args)

        with mock.patch.object(worker, "run_cli", side_effect=fake_cli):
            grok = worker.call_model("grok:grok-4.7", "prompt")
            helium = worker.call_model("antigravity:gemini-helium-high", "prompt")
        self.assertEqual(grok["scores"]["citation_accuracy"], 8)
        self.assertEqual(helium["scores"]["methodology"], 9)
        self.assertTrue(any(call[1:3] == ["sessions", "delete"] for call in calls))
        self.assertTrue(any(call[1:4] == ["conversations", "clean", "--yes"] for call in calls))
        with self.assertRaises(worker.PendingRetry):
            worker.call_model("gemini:gemini-3.5-flash-lite", "prompt")
        with self.assertRaises(worker.PendingRetry):
            worker.call_model("nvidia:nvidia/nemotron-3.5-lightning-30b-a3b", "prompt")

    def nested_usage(self, gemini_weekly, gemini_5h, claude_weekly, gemini_disabled=False):
        gemini_weekly_bucket = {
            "id": "gemini-weekly",
            "name": "Weekly Limit Remaining",
            "remaining_fraction": gemini_weekly,
        }
        if gemini_disabled:
            gemini_weekly_bucket["disabled"] = True
        return {
            "groups": [
                {
                    "name": "Gemini Models",
                    "buckets": [
                        gemini_weekly_bucket,
                        {
                            "id": "gemini-5h",
                            "name": "Five Hour Limit Remaining",
                            "remaining_fraction": gemini_5h,
                        },
                    ],
                },
                {
                    "name": "Claude and GPT models",
                    "buckets": [
                        {
                            "id": "claude-weekly",
                            "name": "Weekly Limit Remaining",
                            "remaining_fraction": claude_weekly,
                        },
                    ],
                },
            ]
        }

    def test_nested_gemini_quota_uses_group_and_bucket_ids(self):
        exhausted = self.nested_usage(0, 0, 0.4)
        available = self.nested_usage(0.81, 0.99, 0)
        disabled = self.nested_usage(0, 0.99, 0, gemini_disabled=True)
        self.assertTrue(worker.gemini_quota_exhausted(exhausted))
        self.assertFalse(worker.gemini_quota_exhausted(available))
        self.assertFalse(worker.gemini_quota_exhausted(disabled))
        names = [entry["name"] for entry in worker.walk_quota(exhausted)]
        self.assertIn("Weekly Limit Remaining", names)
        self.assertTrue(any(entry["group_name"] == "Gemini Models" for entry in worker.walk_quota(exhausted)))

    def test_quota_exhaustion_leaves_the_call_pending(self):
        def fake_cli(args, **kwargs):
            if args[1:] == ["login", "--status"]:
                return 0, "signed in", ""
            if args[1:] == ["usage", "--json"]:
                return 0, json.dumps(self.nested_usage(0, 0.2, 0.5)), ""
            raise AssertionError("model CLI should not run after quota exhaustion")

        with mock.patch.object(worker, "run_cli", side_effect=fake_cli):
            with self.assertRaises(worker.PendingRetry):
                worker.call_model("antigravity:gemini-helium-high", "prompt")

    def test_incomplete_model_json_is_rejected(self):
        with self.assertRaises(ValueError):
            worker.validate_screening_json({"citation_accuracy": 8, "originality": 7})

    def test_long_antigravity_prompt_uses_stdin(self):
        model_json = json.dumps({
            "citation_accuracy": 8,
            "originality": 7,
            "methodology": 9,
            "summary": "ok",
            "citations": [],
        })
        seen = {}

        def fake_cli(args, **kwargs):
            if args[1:] == ["login", "--status"]:
                return 0, "signed in", ""
            if args[1:] == ["usage", "--json"]:
                return 0, json.dumps({"groups": [{"name": "Gemini Models", "remaining_fraction": 0.5}]}), ""
            if args[1:4] == ["conversations", "clean", "--yes"]:
                return 0, "", ""
            seen["args"] = args
            seen["stdin"] = kwargs.get("stdin_text")
            line = json.dumps({
                "event": "result",
                "result": {"conversation_id": "conv-long", "status": "SUCCESS", "response": model_json, "usage": {}},
            })
            return 0, line, ""

        long_prompt = "paper " * 30000
        with mock.patch.object(worker, "run_cli", side_effect=fake_cli):
            result = worker.call_model("antigravity:gemini-helium-high", long_prompt)
        self.assertEqual(result["scores"]["originality"], 7)
        self.assertIn("--input-format", seen["args"])
        self.assertNotIn("--print", seen["args"])
        self.assertIn("paper", seen["stdin"])
        self.assertIn("Return ONLY a JSON object", seen["stdin"])

    def test_grok_failure_logs_sanitized_detail_and_retries_once(self):
        model_json = json.dumps({
            "citation_accuracy": 8,
            "originality": 7,
            "methodology": 9,
            "summary": "ok",
            "citations": [],
        })
        grok_calls = {"n": 0}

        def fake_cli(args, **kwargs):
            if args[1:] == ["usage", "--json"] and args[0] == worker.GROK_BIN:
                return 1, "", "Error: `grok usage` can't show your plan's usage here yet. Run /usage inside grok instead."
            if args[1:3] == ["sessions", "delete"]:
                return 0, "", ""
            if args[0] == worker.GROK_BIN:
                grok_calls["n"] += 1
                self.assertNotIn("--system-prompt-file", args)
                if grok_calls["n"] == 1:
                    return 2, "The paper is interesting and I cannot score it.", "warning: replaced system prompt"
                return 0, json.dumps({"text": "```json\n" + model_json + "\n```", "sessionId": "sess-retry", "usage": {}}), ""
            raise AssertionError(args)

        with mock.patch.object(worker, "run_cli", side_effect=fake_cli):
            result = worker.call_model("grok:grok-4.7", "prompt")
        self.assertEqual(result["scores"]["citation_accuracy"], 8)
        self.assertEqual(grok_calls["n"], 2)

        def always_fail(args, **kwargs):
            if args[1:] == ["usage", "--json"] and args[0] == worker.GROK_BIN:
                return 1, "", "Error: `grok usage` can't show your plan's usage here yet. Run /usage inside grok instead."
            if args[1:3] == ["sessions", "delete"]:
                return 0, "", ""
            if args[0] == worker.GROK_BIN:
                return 2, "plain prose instead of JSON " + ("paper text " * 80), "cli exploded"
            raise AssertionError(args)

        with mock.patch.object(worker, "run_cli", side_effect=always_fail):
            with self.assertRaises(worker.PendingRetry) as raised:
                worker.call_model("grok:grok-4.7", "secret paper body that must not flood the log")
        message = str(raised.exception)
        self.assertIn("exit 2", message)
        self.assertIn("cli exploded", message)
        self.assertLess(len(message), 700)
        self.assertNotIn("secret paper body that must not flood the log", message)

        def prose_success(args, **kwargs):
            if args[1:] == ["usage", "--json"] and args[0] == worker.GROK_BIN:
                return 1, "", "Error: `grok usage` can't show your plan's usage here yet. Run /usage inside grok instead."
            if args[1:3] == ["sessions", "delete"]:
                return 0, "", ""
            if args[0] == worker.GROK_BIN:
                return 0, json.dumps({"text": "I would score originality highly.", "sessionId": "sess-prose", "usage": {}}), ""
            raise AssertionError(args)

        with mock.patch.object(worker, "run_cli", side_effect=prose_success):
            with self.assertRaises(worker.PendingRetry) as raised:
                worker.call_model("grok:grok-4.7", "prompt")
        self.assertIn("did not return JSON", str(raised.exception))
        self.assertIn("exit 0", str(raised.exception))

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
             mock.patch.object(worker, "run_citation_checker_prepass", return_value={"status": "skipped"}), \
             mock.patch.object(worker, "call_model", side_effect=fake_call), \
             mock.patch.object(worker, "save_run"):
            report = worker.process_job(FakeSite(), {"id": 7}, 3)

        self.assertEqual(len(report["models"]), 3)
        self.assertEqual(report["models"][2]["role"], "third")
        self.assertEqual(report["status_after"], "completed")
        self.assertEqual(
            [item["model"] for item in report["models"]],
            ["grok:grok-4.7", "antigravity:gemini-helium-high", "antigravity:gemini-4-neon-high"],
        )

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

    def test_missing_pdf_extractors_fail_clearly(self):
        with mock.patch.object(worker.shutil, "which", return_value=None), \
             mock.patch.object(worker, "load_pymupdf", return_value=None):
            with self.assertRaises(RuntimeError) as raised:
                worker.pdf_to_text(b"%PDF-fake")
        self.assertIn("pdftotext or PyMuPDF", str(raised.exception))

    def test_pymupdf_extracts_hungarian_text_when_pdftotext_is_missing(self):
        module = worker.load_pymupdf()
        if module is None:
            self.skipTest("PyMuPDF is not installed in this test environment")
        font_path = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
        if not os.path.exists(font_path):
            self.skipTest("A Unicode font is required to build the Hungarian test PDF")
        document = module.open()
        page = document.new_page()
        page.insert_font(fontname="hung", fontfile=font_path)
        page.insert_text((72, 72), "Árvíztűrő tükörfúrógép ő ű", fontname="hung")
        data = document.tobytes()
        document.close()
        with mock.patch.object(worker.shutil, "which", return_value=None):
            text = worker.pdf_to_text(data)
        self.assertIn("ő", text)
        self.assertIn("ű", text)

    def test_pdftotext_is_used_when_it_is_installed(self):
        calls = []

        def fake_run(args, **kwargs):
            calls.append(args)
            return mock.Mock(stdout=("Extracted paper text that is long enough.".encode("utf-8")))

        with mock.patch.object(worker.shutil, "which", return_value="/usr/bin/pdftotext"), \
             mock.patch.object(worker.subprocess, "run", side_effect=fake_run):
            text = worker.pdf_to_text(b"%PDF-fake")
        self.assertIn("Extracted paper text", text)
        self.assertEqual(calls[0][0], "pdftotext")

    def test_cleanup_removes_only_this_call_leftovers(self):
        home = tempfile.mkdtemp(prefix="repozitorium-home-")
        previous_home = os.environ.get("HOME")
        os.environ["HOME"] = home
        try:
            cwd = tempfile.mkdtemp(prefix="repozitorium-grok-")
            group = os.path.join(home, ".grok", "sessions", "owned")
            other = os.path.join(home, ".grok", "sessions", "personal")
            os.makedirs(group)
            os.makedirs(other)
            with open(os.path.join(group, ".cwd"), "w", encoding="utf-8") as handle:
                handle.write(cwd)
            with open(os.path.join(group, "prompt_history.jsonl"), "w", encoding="utf-8") as handle:
                handle.write("paper prompt")
            with open(os.path.join(other, "prompt_history.jsonl"), "w", encoding="utf-8") as handle:
                handle.write("personal")
            before = set()
            worker.cleanup_grok_call("", cwd, before)
            self.assertFalse(os.path.exists(os.path.join(group, "prompt_history.jsonl")))
            self.assertTrue(os.path.exists(os.path.join(other, "prompt_history.jsonl")))

            brain = os.path.join(home, ".gemini", "antigravity-cli", "brain", "conv-owned")
            other_brain = os.path.join(home, ".gemini", "antigravity-cli", "brain", "conv-personal")
            os.makedirs(brain)
            os.makedirs(other_brain)
            cache = os.path.join(home, ".gemini", "antigravity-cli", "cache")
            os.makedirs(cache)
            with open(os.path.join(cache, "last_conversations.json"), "w", encoding="utf-8") as handle:
                json.dump(["conv-owned", "conv-personal"], handle)
            with mock.patch.object(worker, "run_cli", return_value=(0, "", "")):
                worker.cleanup_antigravity_call("conv-owned")
            self.assertFalse(os.path.exists(brain))
            self.assertTrue(os.path.exists(other_brain))
            with open(os.path.join(cache, "last_conversations.json"), encoding="utf-8") as handle:
                self.assertEqual(json.load(handle), ["conv-personal"])
        finally:
            if previous_home is None:
                os.environ.pop("HOME", None)
            else:
                os.environ["HOME"] = previous_home

    def test_log_redacts_secrets(self):
        os.environ["SCREENING_API_TOKEN"] = "screening-secret-value"
        with mock.patch("sys.stderr") as stderr:
            worker.log("using screening-secret-value and api_key=abcd1234")
        written = "".join(call.args[0] for call in stderr.write.call_args_list)
        self.assertNotIn("screening-secret-value", written)
        self.assertNotIn("SCREENING_API_TOKEN", worker.child_env())
        self.assertNotIn("abcd1234", written)
        self.assertIn("[redacted]", written)

    def sample_extraction(self):
        return {
            "references": [
                {
                    "id": "ref-1",
                    "title": "Attention Is All You Need",
                    "authors": ["Ashish Vaswani"],
                    "year": 2017,
                    "journal": "NeurIPS",
                    "volume": "",
                    "pages": "",
                    "doi": "10.0000/attention",
                    "urls": [],
                    "publisher": "",
                    "guessed_type": "article",
                },
                {
                    "id": "ref-2",
                    "title": "Invented citation",
                    "authors": "Nobody",
                    "year": 2021,
                    "journal": "JMLR",
                    "volume": "",
                    "pages": "",
                    "doi": "",
                    "urls": [],
                    "publisher": "",
                    "guessed_type": "article",
                },
            ],
            "citations": [
                {
                    "attributed_points": [
                        {
                            "text": "Transformers rely on attention.",
                            "directly_verifiable": True,
                            "unambiguously_attributed": True,
                            "snippet_index": 0,
                        }
                    ],
                    "reference_ids": ["ref-1"],
                    "snippets": ["Transformers rely on attention."],
                }
            ],
            "general_context": "example",
        }

    def sample_verification(self):
        return [
            {
                "ref_id": "ref-1",
                "status": "CORRECT",
                "matched_source": "openalex",
                "matched_fields": ["title", "year"],
                "discrepancies": [],
                "openalex_id": "W1",
                "crossref_doi": "10.0000/attention",
                "arxiv_id": None,
                "source_urls": ["https://openalex.org/W1"],
                "fulltext_source": "arxiv",
                "fulltext_url": "https://arxiv.org/pdf/1706.03762",
            },
            {
                "ref_id": "ref-2",
                "status": "MAJOR_INCONSISTENCY",
                "matched_source": None,
                "matched_fields": [],
                "discrepancies": [{"field": "title", "cited": "Invented citation", "found": ""}],
                "openalex_id": None,
                "crossref_doi": None,
                "arxiv_id": None,
                "source_urls": [],
                "fulltext_source": None,
                "fulltext_url": None,
            },
        ]

    def sample_fact_check(self):
        return [
            {
                "ref_id": "ref-1",
                "claim": "Transformers rely on attention.",
                "verdict": "SUPPORTED",
                "evidence": ["The dominant sequence transduction models are based on attention."],
                "rationale": "The cited paper states this directly.",
                "evidence_full": "full passage",
                "evidence_tags": ["quote"],
            }
        ]

    def test_citation_checker_parses_artifacts_with_and_without_claims(self):
        with_claims = worker.normalize_citation_checker(
            self.sample_extraction(), self.sample_verification(), self.sample_fact_check()
        )
        self.assertEqual(with_claims["status"], "ok")
        self.assertEqual(with_claims["summary"]["references"]["correct"], 1)
        self.assertEqual(with_claims["summary"]["references"]["major"], 1)
        self.assertEqual(with_claims["references"][0]["title"], "Attention Is All You Need")
        self.assertEqual(with_claims["references"][0]["authors"], "Ashish Vaswani")
        self.assertEqual(with_claims["claims"][0]["verdict"], "SUPPORTED")
        self.assertTrue(with_claims["claims"][0]["evidence"])

        without_claims = worker.normalize_citation_checker(
            self.sample_extraction(), self.sample_verification(), None
        )
        self.assertEqual(without_claims["claims"], [])
        self.assertEqual(without_claims["summary"]["claims"]["checked"], 0)

        artifact_dir = tempfile.mkdtemp(prefix="citation-checker-parse-")
        with open(os.path.join(artifact_dir, "extraction.json"), "w", encoding="utf-8") as handle:
            json.dump(self.sample_extraction(), handle)
        with open(os.path.join(artifact_dir, "verification.json"), "w", encoding="utf-8") as handle:
            json.dump(self.sample_verification(), handle)
        loaded = worker.load_citation_checker_artifacts(artifact_dir)
        self.assertEqual(loaded["status"], "ok")
        self.assertEqual(len(loaded["references"]), 2)

    def test_citation_checker_failure_falls_back_without_failing_the_job(self):
        previous = os.environ.get("ANTIGRAVITY_CITATION_CHECKER_ENABLED")
        os.environ["ANTIGRAVITY_CITATION_CHECKER_ENABLED"] = "1"
        try:
            with mock.patch.object(worker.subprocess, "run", side_effect=FileNotFoundError("agy missing")):
                result = worker.run_citation_checker_prepass(b"%PDF-fake", 11)
            self.assertEqual(result["status"], "failed")
            self.assertIn("agy missing", result["error"])
            prompt = worker.evidence_prompt(
                {"title": "Paper", "authors_json": "[]", "abstract": "A", "doi": None},
                "Paper text long enough for screening.",
                [],
                "pdf_reference_list",
                result,
            )
            self.assertIn("CITATION-CHECKER FINDINGS", prompt)
            self.assertIn("did not complete", prompt)
        finally:
            if previous is None:
                os.environ.pop("ANTIGRAVITY_CITATION_CHECKER_ENABLED", None)
            else:
                os.environ["ANTIGRAVITY_CITATION_CHECKER_ENABLED"] = previous

        os.environ["ANTIGRAVITY_CITATION_CHECKER_ENABLED"] = "0"
        try:
            skipped = worker.run_citation_checker_prepass(b"%PDF-fake", 12)
            self.assertEqual(skipped["status"], "skipped")
        finally:
            if previous is None:
                os.environ.pop("ANTIGRAVITY_CITATION_CHECKER_ENABLED", None)
            else:
                os.environ["ANTIGRAVITY_CITATION_CHECKER_ENABLED"] = previous

    def test_citation_checker_prompt_is_injected_for_both_scoring_models(self):
        checker = worker.normalize_citation_checker(
            self.sample_extraction(), self.sample_verification(), self.sample_fact_check()
        )
        paper = {
            "title": "Example English paper",
            "authors_json": "[\"Example Author\"]",
            "abstract": "Abstract",
            "doi": None,
        }
        prompt = worker.build_prompt(paper, "English paper text about citations.", [], "pdf_reference_list", checker)
        self.assertIn("CITATION-CHECKER FINDINGS", prompt)
        self.assertIn("major=1", prompt)
        self.assertIn("MAJOR_INCONSISTENCY", prompt)
        self.assertIn("SUPPORTED", prompt)
        self.assertIn("Integrate and explain these citation-checker findings in Hungarian", prompt)
        self.assertIn("Write ALL free-text findings in clear, natural academic Hungarian", prompt)

        seen = []

        def fake_call(spec, prompt_text):
            seen.append((spec, prompt_text))
            scores = {"citation_accuracy": 8, "originality": 7, "methodology": 8}
            return {
                "spec": spec,
                "provider": spec.split(":", 1)[0],
                "model": spec.split(":", 1)[1],
                "scores": scores,
                "parsed": {**scores, "summary": "ok", "citations": []},
                "usage": {},
                "seconds": 0.1,
            }

        paper_job = {
            "title": "Example paper",
            "authors_json": "[\"Example Author\"]",
            "abstract": "Abstract",
            "doi": None,
            "references_text": "",
        }
        state = {"runs": [], "status": "queued"}

        class FakeSite:
            def job(self, job_id):
                return {"job": {"id": job_id, "status": state["status"]}, "paper": paper_job, "runs": list(state["runs"])}

            def job_file(self, job_id):
                return b"%PDF-fake"

            def submit_model(self, job_id, payload):
                state["runs"].append({
                    "model_name": payload["model_name"],
                    "citation_accuracy": payload["citation_accuracy"],
                    "originality": payload["originality"],
                    "methodology": payload["methodology"],
                    "findings": payload["findings"],
                })
                state["status"] = "completed" if len(state["runs"]) >= 2 else "screening"
                return {"job": {"status": state["status"]}}

        with mock.patch.object(worker, "pdf_to_text", return_value="Extracted paper text that is long enough to screen."), \
             mock.patch.object(worker, "collect_references", return_value=([], "pdf_reference_list")), \
             mock.patch.object(worker, "build_evidence", return_value=[]), \
             mock.patch.object(worker, "run_citation_checker_prepass", return_value=checker), \
             mock.patch.object(worker, "call_model", side_effect=fake_call), \
             mock.patch.object(worker, "save_run"):
            worker.process_job(FakeSite(), {"id": 21}, 3)

        self.assertEqual([item[0] for item in seen], ["grok:grok-4.7", "antigravity:gemini-helium-high"])
        for _spec, prompt_text in seen:
            self.assertIn("CITATION-CHECKER FINDINGS", prompt_text)
            self.assertIn("Invented citation", prompt_text)
            self.assertIn("Transformers rely on attention.", prompt_text)
        self.assertEqual(state["runs"][0]["findings"]["citation_checker"]["status"], "ok")
        self.assertEqual(state["runs"][1]["findings"]["citation_checker"]["claims"][0]["verdict"], "SUPPORTED")

    def test_citation_checker_cli_uses_headless_agy_flags_and_child_env(self):
        previous_home = os.environ.get("HOME")
        previous_path = os.environ.get("PATH")
        previous_key = os.environ.get("OPENALEX_API_KEY")
        previous_model = os.environ.get("ANTIGRAVITY_CITATION_CHECKER_MODEL")
        home = tempfile.mkdtemp(prefix="citation-checker-home-")
        os.environ["HOME"] = home
        os.environ["PATH"] = "/usr/bin:/bin"
        os.environ["OPENALEX_API_KEY"] = "openalex-test-key"
        os.environ["ANTIGRAVITY_CITATION_CHECKER_MODEL"] = "flash"
        seen = {}

        def fake_run(args, **kwargs):
            seen["args"] = args
            seen["cwd"] = kwargs.get("cwd")
            seen["env"] = kwargs.get("env")
            artifact_dir = kwargs.get("cwd")
            license_dir = os.path.join(artifact_dir, ".licenses")
            self.assertTrue(os.path.isfile(os.path.join(license_dir, "citation_checker_LICENSE.txt")))
            self.assertTrue(os.path.isfile(os.path.join(license_dir, "paper_finder_LICENSE.txt")))
            self.assertTrue(os.path.isfile(os.path.join(artifact_dir, "manuscript.pdf")))
            with open(os.path.join(artifact_dir, "extraction.json"), "w", encoding="utf-8") as handle:
                json.dump(self.sample_extraction(), handle)
            with open(os.path.join(artifact_dir, "verification.json"), "w", encoding="utf-8") as handle:
                json.dump(self.sample_verification(), handle)
            with open(os.path.join(artifact_dir, "fact_check.json"), "w", encoding="utf-8") as handle:
                json.dump(self.sample_fact_check(), handle)
            return mock.Mock(returncode=0, stdout=b"ok", stderr=b"")

        try:
            env = worker.child_env()
            self.assertIn(os.path.join(home, ".local", "bin"), env["PATH"].split(os.pathsep))
            self.assertEqual(env["OPENALEX_API_KEY"], "openalex-test-key")
            with mock.patch.object(worker.subprocess, "run", side_effect=fake_run):
                result = worker.run_citation_checker_prepass(b"%PDF-manuscript", 33)
            self.assertEqual(result["status"], "ok")
            args = seen["args"]
            self.assertEqual(args[0], worker.AGY_BIN)
            self.assertIn("--print", args)
            self.assertIn("--mode", args)
            self.assertEqual(args[args.index("--mode") + 1], "auto")
            self.assertIn("--dangerously-skip-permissions", args)
            self.assertIn("--add-dir", args)
            self.assertIn("--print-timeout", args)
            self.assertIn("--model", args)
            self.assertEqual(args[args.index("--model") + 1], "flash")
            self.assertNotIn("--sandbox", args)
            self.assertNotIn("--disable-slash-commands", args)
            printed = args[args.index("--print") + 1]
            self.assertIn("Steps 0-3", printed)
            self.assertIn("Skip Step 4", printed)
            self.assertIn("ECR/EBHT/EBHR", printed)
            self.assertIn("I-00000", printed)
            self.assertIn("00000", printed)
            self.assertIn(os.path.join(home, ".local", "bin"), seen["env"]["PATH"].split(os.pathsep))
        finally:
            if previous_home is None:
                os.environ.pop("HOME", None)
            else:
                os.environ["HOME"] = previous_home
            if previous_path is None:
                os.environ.pop("PATH", None)
            else:
                os.environ["PATH"] = previous_path
            if previous_key is None:
                os.environ.pop("OPENALEX_API_KEY", None)
            else:
                os.environ["OPENALEX_API_KEY"] = previous_key
            if previous_model is None:
                os.environ.pop("ANTIGRAVITY_CITATION_CHECKER_MODEL", None)
            else:
                os.environ["ANTIGRAVITY_CITATION_CHECKER_MODEL"] = previous_model


    def test_paperflags_lookup_uses_cache_and_fails_soft(self):
        calls = {"n": 0}

        def fake_http(url, **kwargs):
            calls["n"] += 1
            self.assertIn("paperflags.vercel.app/api/papers?id=", url)
            if "10.4103/1658-354x.84105" in url:
                body = json.dumps({
                    "doi": "10.4103/1658-354X.84105",
                    "status": "Confirmed fraud",
                    "finding": "Confirmed fraud",
                    "publicationAction": "Retracted",
                    "url": "https://paperflags.vercel.app/paper/mri",
                }).encode()
                return 200, {}, body
            return 404, {}, b'{"error":"Paper not found"}'

        with mock.patch.object(worker, "http", side_effect=fake_http):
            first = worker.paperflags_lookup("https://doi.org/10.4103/1658-354X.84105")
            second = worker.paperflags_lookup("10.4103/1658-354X.84105")
            missing = worker.paperflags_lookup("10.0000/missing")
        self.assertTrue(first["found"])
        self.assertEqual(first["publicationAction"], "Retracted")
        self.assertTrue(worker.paperflags_flagged(first))
        self.assertEqual(second["url"], first["url"])
        self.assertFalse(missing["found"])
        self.assertEqual(calls["n"], 2)

    def test_model_findings_store_hungarian_and_english_public_summaries(self):
        findings = worker.model_findings(
            {"provider": "test", "model": "m", "parsed": {
                "summary": "Magyar összefoglaló",
                "summary_hu": "Magyar összefoglaló",
                "summary_en": "English summary",
                "citations": [],
            }},
            [],
            "pdf",
        )
        self.assertEqual(findings["summary_hu"], "Magyar összefoglaló")
        self.assertEqual(findings["summary_en"], "English summary")

    def test_ecr_placeholder_detection_matches_zeros_and_rejects_real_pages(self):
        positives = [
            "[2009] ECR I-00000",
            "EBHT I-00000",
            "EBHR I-00000",
            "ECR II-0000",
            "p. I-00000",
            "Case C-123/09, Example, [2009] ECR I-00000",
        ]
        for text in positives:
            self.assertTrue(worker.has_ecr_placeholder(text), text)
        negatives = [
            "[2009] ECR I-12345",
            "EBHT I-12345",
            "ECR II-1234",
            "p. I-12345",
            "Case C-123/09, Example, [2009] ECR I-4155",
        ]
        for text in negatives:
            self.assertFalse(worker.has_ecr_placeholder(text), text)

    def test_citation_checker_downgrades_ecr_placeholder_and_unindexed_cjeu_cases(self):
        extraction = {
            "references": [
                {
                    "id": "ref-cjeu",
                    "title": "Commission v Example",
                    "authors": "Court of Justice",
                    "year": 2009,
                    "journal": "ECR",
                    "volume": "I",
                    "pages": "I-00000",
                    "doi": "",
                    "raw_citation": "Case C-123/09, Commission v Example, [2009] ECR I-00000",
                },
                {
                    "id": "ref-real",
                    "title": "Invented citation",
                    "authors": "Nobody",
                    "year": 2021,
                    "journal": "JMLR",
                    "pages": "I-12345",
                    "doi": "",
                },
            ]
        }
        verification = [
            {
                "ref_id": "ref-cjeu",
                "status": "MAJOR_INCONSISTENCY",
                "matched_source": None,
                "discrepancies": [{"field": "pages", "cited": "I-00000", "found": ""}],
                "openalex_id": None,
                "crossref_doi": None,
                "source_urls": [],
            },
            {
                "ref_id": "ref-real",
                "status": "MAJOR_INCONSISTENCY",
                "matched_source": None,
                "discrepancies": [{"field": "title", "cited": "Invented citation", "found": ""}],
                "openalex_id": None,
                "crossref_doi": None,
                "source_urls": [],
            },
        ]
        result = worker.normalize_citation_checker(extraction, verification, None)
        by_id = {item["id"]: item for item in result["references"]}
        self.assertEqual(by_id["ref-cjeu"]["status"], "ACCEPTED_PRACTICE")
        self.assertEqual(by_id["ref-real"]["status"], "MAJOR_INCONSISTENCY")
        self.assertEqual(result["summary"]["references"]["major"], 1)
        self.assertEqual(result["summary"]["references"]["accepted_practice"], 1)
        prompt = worker.citation_checker_prompt_block(result)
        self.assertIn("accepted_practice=1", prompt)
        self.assertIn("Accepted citation practice, not errors:", prompt)
        self.assertNotIn("ref-cjeu: MAJOR_INCONSISTENCY", prompt)
        self.assertIn("MAJOR_INCONSISTENCY", prompt)

        unindexed = worker.normalize_citation_checker(
            {
                "references": [{
                    "id": "ref-ecli",
                    "title": "Example judgment",
                    "journal": "",
                    "pages": "",
                    "raw_citation": "Case C-41/90, Höfner, ECLI:EU:C:1991:161",
                }]
            },
            [{
                "ref_id": "ref-ecli",
                "status": "MINOR_INCONSISTENCY",
                "discrepancies": ["not found in Crossref or OpenAlex"],
                "openalex_id": None,
                "crossref_doi": None,
            }],
            None,
        )
        self.assertEqual(unindexed["references"][0]["status"], "CASE_LAW_UNINDEXED")
        self.assertEqual(unindexed["summary"]["references"]["minor"], 0)
        self.assertEqual(unindexed["summary"]["references"]["accepted_practice"], 0)
        self.assertEqual(unindexed["summary"]["references"]["case_law_unindexed"], 1)
        unindexed_prompt = worker.citation_checker_prompt_block(unindexed)
        self.assertIn("case_law_unindexed=1", unindexed_prompt)
        self.assertIn("not verifiable in Crossref/OpenAlex (case law)", unindexed_prompt)

        wrong_page = worker.normalize_citation_checker(
            {
                "references": [{
                    "id": "ref-page",
                    "title": "Höfner",
                    "raw_citation": "Case C-41/90, Höfner, [1991] ECR I-1979",
                }]
            },
            [{
                "ref_id": "ref-page",
                "status": "MAJOR_INCONSISTENCY",
                "discrepancies": ["pages: cited I-1979, found I-2010"],
                "openalex_id": None,
                "crossref_doi": None,
            }],
            None,
        )
        self.assertEqual(wrong_page["references"][0]["status"], "MAJOR_INCONSISTENCY")

        titled = worker.normalize_citation_checker(
            {
                "references": [{
                    "id": "ref-wrong",
                    "title": "Wrong case title",
                    "raw_citation": "Case C-41/90, Wrong case title, [1991] ECR I-00000",
                }]
            },
            [{
                "ref_id": "ref-wrong",
                "status": "MAJOR_INCONSISTENCY",
                "discrepancies": [{"field": "title", "cited": "Wrong case title", "found": "Höfner"}],
                "openalex_id": "W9",
                "crossref_doi": None,
            }],
            None,
        )
        self.assertEqual(titled["references"][0]["status"], "MAJOR_INCONSISTENCY")

    def test_scoring_prompts_include_ecr_placeholder_rule_for_all_models(self):
        paper = {
            "title": "Example English paper",
            "authors_json": "[\"Example Author\"]",
            "abstract": "Abstract",
            "doi": None,
        }
        prompt = worker.build_prompt(paper, "English paper text about citations.", [], "pdf_reference_list")
        self.assertIn(worker.ECR_PLACEHOLDER_RULE, prompt)
        self.assertIn(worker.ECR_PLACEHOLDER_RULE, worker.SYSTEM_RULES)
        checker_prompt = worker.citation_checker_prompt("/tmp/artifact")
        self.assertIn(worker.ECR_PLACEHOLDER_RULE, checker_prompt)

    def test_language_detection_does_not_treat_english_a_as_hungarian(self):
        english = "The screening found that the citations are mostly accurate."
        footnote = "Footnote 30 is 'Ibid.' and does not identify a cited source."
        hungarian = "A hivatkozások többnyire pontosak."
        self.assertFalse(worker.looks_hungarian(english))
        self.assertTrue(worker.looks_english(english))
        self.assertFalse(worker.looks_hungarian(footnote))
        self.assertTrue(worker.looks_hungarian(hungarian))
        self.assertFalse(worker.looks_hungarian("This is a paper about a court."))

    def test_regenerate_public_summary_translates_english_and_keeps_scores_untouched(self):
        stored = {
            "summary": "The citations are mostly accurate.",
            "summary_en": "The citations are mostly accurate.",
            "citation_accuracy": 8,
            "originality": 7,
            "methodology": 8,
        }
        calls = []

        def fake_raw(spec, prompt):
            calls.append((spec, prompt))
            self.assertIn("Do not score the paper", prompt)
            self.assertNotIn("citation_accuracy", prompt)
            if spec.startswith("antigravity:"):
                raise RuntimeError("helium unavailable")
            return {
                "summary_hu": "A hivatkozások többnyire pontosak.",
                "summary_en": "The citations are mostly accurate.",
            }

        posted = {}

        class FakeSite:
            def _json(self, path, method="GET", payload=None):
                if method == "GET":
                    return {"papers": [{"id": 9, "public_id": "rabc", "findings": stored}]}
                posted["path"] = path
                posted["payload"] = payload
                return {"ok": True}

        with mock.patch.object(worker, "call_raw_model_json", side_effect=fake_raw):
            result = worker.regenerate_public_summary(FakeSite(), "rabc")
        self.assertEqual(result["summary_hu"], "A hivatkozások többnyire pontosak.")
        self.assertEqual(result["summary_en"], "The citations are mostly accurate.")
        self.assertTrue(result["translated"])
        self.assertEqual(posted["payload"], {
            "summary_hu": "A hivatkozások többnyire pontosak.",
        })
        self.assertNotIn("citation_accuracy", posted["payload"])
        self.assertEqual([item[0] for item in calls], [
            "antigravity:gemini-helium-high",
            "grok:grok-4.7",
        ])

    def test_regenerate_public_summary_skips_translation_when_languages_are_already_correct(self):
        stored = {
            "summary_hu": "A hivatkozások többnyire pontosak.",
            "summary_en": "The citations are mostly accurate.",
        }

        class FakeSite:
            def _json(self, path, method="GET", payload=None):
                if method == "GET":
                    return {"papers": [{"id": 9, "public_id": "rabc", "findings": stored}]}
                self.payload = payload
                return {"ok": True}

        site = FakeSite()
        with mock.patch.object(worker, "call_raw_model_json") as mocked:
            result = worker.regenerate_public_summary(site, "rabc")
        mocked.assert_not_called()
        self.assertFalse(result["translated"])
        self.assertEqual(result["summary_hu"], stored["summary_hu"])
        self.assertEqual(result["summary_en"], stored["summary_en"])

    def test_regenerate_public_summary_uses_overall_summary_not_footnote_and_respects_force(self):
        stored = {
            "summary": "The screening found that the citations are mostly accurate.",
            "summary_hu": "",
            "summary_en": "",
            "concerns": ["Footnote 30 is 'Ibid.' and does not identify a cited source."],
            "models": [{
                "findings": {
                    "summary": "The screening found that the citations are mostly accurate.",
                    "concerns": ["Footnote 30 is 'Ibid.' and does not identify a cited source."],
                }
            }],
        }
        sources = worker.collect_public_summary_sources(stored)
        self.assertEqual(sources["summary_en"], stored["summary"])
        self.assertEqual(sources["summary_hu"], "")
        self.assertNotIn("Footnote 30", sources["summary_en"])
        self.assertNotIn("Footnote 30", json.dumps(sources))

        posted = {}

        class FakeSite:
            def _json(self, path, method="GET", payload=None):
                if method == "GET":
                    return {"papers": [{"id": 1, "public_id": "paper-1", "findings": stored}]}
                posted["payload"] = payload
                return {"ok": True}

        def fake_raw(spec, prompt):
            self.assertIn(stored["summary"], prompt)
            self.assertNotIn("Footnote 30", prompt)
            return {
                "summary_hu": "A vizsgálat szerint a hivatkozások többnyire pontosak.",
                "summary_en": stored["summary"],
            }

        with mock.patch.object(worker, "call_raw_model_json", side_effect=fake_raw):
            result = worker.regenerate_public_summary(FakeSite(), "paper-1")
        self.assertEqual(result["summary_en"], stored["summary"])
        self.assertTrue(worker.looks_hungarian(result["summary_hu"]))
        self.assertNotIn("Footnote 30", result["summary_en"])

        filled = {
            "summary_hu": "Már mentett magyar összefoglaló.",
            "summary_en": "Already stored English summary.",
            "summary": "The screening found that the citations are mostly accurate.",
            "concerns": ["Footnote 30 is 'Ibid.' and does not identify a cited source."],
        }

        class FilledSite:
            def _json(self, path, method="GET", payload=None):
                if method == "GET":
                    return {"papers": [{"id": 1, "public_id": "paper-1", "findings": filled}]}
                posted["filled"] = payload
                return {"ok": True}

        with mock.patch.object(worker, "call_raw_model_json") as mocked:
            kept = worker.regenerate_public_summary(FilledSite(), "paper-1")
        mocked.assert_not_called()
        self.assertEqual(kept["summary_hu"], filled["summary_hu"])
        self.assertEqual(kept["summary_en"], filled["summary_en"])
        self.assertNotIn("filled", posted)

        def fake_force(spec, prompt):
            return {
                "summary_hu": "A vizsgálat szerint a hivatkozások többnyire pontosak.",
                "summary_en": filled["summary"],
            }

        with mock.patch.object(worker, "call_raw_model_json", side_effect=fake_force):
            forced = worker.regenerate_public_summary(FilledSite(), "paper-1", force=True)
        self.assertEqual(forced["summary_hu"], "A vizsgálat szerint a hivatkozások többnyire pontosak.")
        self.assertEqual(posted["filled"]["summary_hu"], forced["summary_hu"])


if __name__ == "__main__":
    result = unittest.main(verbosity=2, exit=False)
    sys.exit(0 if result.result.wasSuccessful() else 1)
