"""Exercise the production retry loop without publishing or waiting."""

import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class PagesRelease(unittest.TestCase):
    def deploy(self, stale_probes):
        script = Path("scripts/pages-release").resolve()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)

            def executable(name, body):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("#!/usr/bin/env bash\nset -eu\n" + body)
                path.chmod(0o700)

            executable("git", 'echo candidate')
            executable("node_modules/.bin/wrangler", 'echo upload >> events')
            executable("curl", """echo '{"result":{"canonical_deployment":{
              "deployment_trigger":{"metadata":{"commit_hash":"candidate"}},
              "latest_stage":{"status":"success"}}}}'
""")
            executable("sleep", 'echo "wait $1" >> events')
            executable("node", """
[[ "$2" == https://test.pages.dev && "$3" == candidate ]]
case "$1" in
  scripts/http-contract.mjs)
    echo http >> events
    (( $(grep -c '^http$' events) > STALE_PROBES )) ;;
  scripts/discovery-contract.mjs) echo discovery >> events ;;
  *) exit 2 ;;
esac
""")
            (root / "release.json").write_text('{"revision":"candidate"}')
            subprocess.run(["tar", "-cf", "site.tar", "release.json"], cwd=root, check=True)
            (root / "site.tar.sha256").write_bytes(
                subprocess.check_output(["sha256sum", "site.tar"], cwd=root))
            result = subprocess.run(
                ["bash", script, "deploy", "."], cwd=root, timeout=10,
                env=dict(PATH=directory + os.pathsep + os.environ["PATH"],
                         CLOUDFLARE_PROJECT_NAME="test", CLOUDFLARE_ACCOUNT_ID="a" * 32,
                         CLOUDFLARE_API_TOKEN="test", STALE_PROBES=str(stale_probes)),
                text=True, capture_output=True, check=False,
            )
            return result, (root / "events").read_text().splitlines()

    def test_public_release_catches_up_after_six_stale_probes(self):
        result, events = self.deploy(6)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(events, ["upload"] + ["http", "wait 10"] * 6 + ["http", "discovery"])

    def test_persistent_mismatch_fails_without_republishing(self):
        result, events = self.deploy(100)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Production verification failed for candidate", result.stderr)
        self.assertEqual(events, ["upload"] + ["http", "wait 10"] * 9 + ["http"])
