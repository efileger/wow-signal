"""Run the publishers' shared Bash gate against local GitHub responses."""

import json
import os
import pathlib
import subprocess
import tempfile
import unittest


class PublicationGate(unittest.TestCase):
    def setUp(self):
        self.head = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
        self.run_data = dict(name="verify", head_sha=self.head, app={"id": 15368},
                             status="completed", conclusion="success")

    def publish(self, runs, *, delayed=False, required=0):
        # The shim exposes only the expected read calls and records merge intent.
        with tempfile.TemporaryDirectory() as directory:
            shim = pathlib.Path(directory, "gh")
            shim.write_text("""#!/usr/bin/env bash
set -eu
case "$*" in
  "api repos/{owner}/{repo}/commits/$HEAD_SHA/check-runs?check_name=verify")
    if [[ "$DELAY" == 1 && ! -e "$0.polled" ]]; then
      touch "$0.polled"
      echo '{"total_count":0,"check_runs":[]}'
    else
      echo "$RUNS"
    fi ;;
  "pr checks test --required --watch --interval 15") exit "$REQUIRED" ;;
  "pr merge "*) echo "$@" ;;
  *) exit 2 ;;
esac
""")
            shim.chmod(0o700)
            sleep = shim.with_name("sleep")
            sleep.write_text("#!/bin/sh\nexit 0\n")
            sleep.chmod(0o700)
            return subprocess.run(
                ["bash", "scripts/merge-verified-evidence", "test"],
                env=dict(PATH=directory + os.pathsep + os.environ["PATH"],
                         HEAD_SHA=self.head, DELAY=str(int(delayed)), REQUIRED=str(required),
                         RUNS=json.dumps(dict(total_count=len(runs), check_runs=runs))),
                text=True, capture_output=True, timeout=10, check=False,
            )

    def test_delayed_success_merges_only_checked_head(self):
        result = self.publish([self.run_data], delayed=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(),
                         f"pr merge test --merge --delete-branch --match-head-commit {self.head}")

    def test_required_failure_blocks_even_with_successful_verify(self):
        result = self.publish([self.run_data], required=1)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, "")

    def test_verify_must_be_unique_explicit_success_from_actions_on_this_commit(self):
        for runs in ([], [self.run_data] * 2, *(
            [dict(self.run_data, **change)] for change in (
                dict(conclusion="skipped"), dict(conclusion="failure"), dict(conclusion="cancelled"),
                dict(status="in_progress", conclusion=None), dict(name="other"),
                dict(head_sha="a" * 40), dict(app={"id": 1}),
            )
        )):
            with self.subTest(runs=runs):
                result = self.publish(runs)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, "")
