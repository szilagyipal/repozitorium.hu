#!/usr/bin/env python3
"""Check that worker cleanup deletes only old run files."""

import datetime as dt
import importlib.util
import os
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORKER_PATH = os.path.join(ROOT, "screening", "worker.py")


def load_worker(work_dir):
    os.environ["SCREENING_WORK_DIR"] = work_dir
    os.environ["SCREENING_API_TOKEN"] = "test-screening-token"
    spec = importlib.util.spec_from_file_location("screening_worker_retention", WORKER_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.WORK_DIR = work_dir
    return module


class WorkerRetentionTests(unittest.TestCase):
    def test_cleanup_deletes_only_old_run_files(self):
        work_dir = tempfile.mkdtemp(prefix="repozitorium-runs-")
        legit_dir = tempfile.mkdtemp(prefix="repozitorium-legit-")
        worker = load_worker(work_dir)
        old_dir = os.path.join(work_dir, "job-12")
        new_dir = os.path.join(work_dir, "recheck-4")
        os.makedirs(old_dir)
        os.makedirs(new_dir)
        old_file = os.path.join(old_dir, "20200101-000000.json")
        new_file = os.path.join(new_dir, "20261201-000000.json")
        other_file = os.path.join(work_dir, "notes.txt")
        legit_file = os.path.join(legit_dir, "source.pdf")
        for path in (old_file, new_file, other_file, legit_file):
            with open(path, "w", encoding="utf-8") as handle:
                handle.write("{}")
        old = dt.datetime(2020, 1, 1).timestamp()
        os.utime(old_file, (old, old))
        os.utime(legit_file, (old, old))

        removed = worker.cleanup_run_files(dt.datetime(2026, 12, 27))

        self.assertEqual(removed, 1)
        self.assertFalse(os.path.exists(old_file))
        self.assertTrue(os.path.exists(new_file))
        self.assertTrue(os.path.exists(other_file))
        self.assertTrue(os.path.exists(legit_file))


if __name__ == "__main__":
    unittest.main()
