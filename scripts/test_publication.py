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

    def publish(self, runs, *, reads=(), required=0, merge=0):
        # The shim exposes only the expected read calls and records merge intent.
        with tempfile.TemporaryDirectory() as directory:
            shim = pathlib.Path(directory, "gh")
            for index, response in enumerate(reads):
                code = response if isinstance(response, int) else 200
                if isinstance(response, list):
                    body = json.dumps(dict(total_count=len(response), check_runs=response))
                else:
                    body = str(response)
                shim.with_suffix(f".{index}").write_text(f"{code} {body}")
            shim.with_suffix(".count").write_text("0")
            shim.write_text(r"""#!/usr/bin/env bash
set -eu
case "$*" in
  "api repos/{owner}/{repo}/commits/$HEAD_SHA/check-runs?check_name=verify --include")
    i=$(cat "$0.count")
    echo $((i+1)) > "$0.count"
    code=200
    body="$RUNS"
    if [[ -e "$0.$i" ]]; then
      response=$(cat "$0.$i")
      code=${response%% *}
      body=${response#* }
    fi
    printf 'HTTP/2.0 %s Status\r\nHeader: value\r\n\r\n' "$code"
    echo "$body"
    [[ "$code" == 200 ]] ;;
  "pr checks test --required --watch --interval 15")
    [[ ! -e "$0.checked" ]] && touch "$0.checked" || exit 2
    exit "$REQUIRED" ;;
  "pr merge "*)
    [[ -e "$0.checked" ]] || exit 2
    echo "$@"
    exit "$MERGE" ;;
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
                         HEAD_SHA=self.head, MERGE=str(merge), REQUIRED=str(required),
                         RUNS=json.dumps(dict(total_count=len(runs), check_runs=runs))),
                text=True, capture_output=True, timeout=10, check=False,
            )

    def test_delayed_success_merges_only_checked_head(self):
        result = self.publish([self.run_data], reads=([],))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(),
                         f"pr merge test --merge --delete-branch --match-head-commit {self.head}")

    def test_retry_reads_during_registration_and_final_verification(self):
        queued = dict(self.run_data, status="queued", conclusion=None)
        result = self.publish([self.run_data], reads=(503, [], 502, [queued], 504))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(),
                         f"pr merge test --merge --delete-branch --match-head-commit {self.head}")

    def test_exhaustion_and_permanent_read_errors_leave_pr_open(self):
        for prefix in ((), ([self.run_data],)):
            for errors in ((503, 502, 504), (401,), (403,), (404,), (429,), ("malformed",)):
                with self.subTest(prefix=prefix, errors=errors):
                    result = self.publish([self.run_data], reads=prefix + errors)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertEqual(result.stdout, "")
                    self.assertIn("test", result.stderr)
                    self.assertIn(self.head, result.stderr)

    def test_never_retries_failed_or_ambiguous_results(self):
        for bad in ([dict(self.run_data, conclusion="failure")], [self.run_data] * 2,
                    [dict(self.run_data, head_sha="b" * 40)]):
            for reads in ((503, bad), ([self.run_data], 503, bad)):
                with self.subTest(reads=reads):
                    result = self.publish([self.run_data], reads=reads)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertEqual(result.stdout, "")

    def test_only_read_requests_may_retry(self):
        result = self.publish([self.run_data], reads=(500,), merge=1)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout.count("pr merge"), 1)

    def test_required_failure_blocks_even_with_successful_verify(self):
        result = self.publish([self.run_data], reads=(503,), required=1)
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
