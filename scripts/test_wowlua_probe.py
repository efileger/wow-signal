"""Deterministic tests of the offline probe planner/cache; no Docker required."""
import copy
import importlib.util
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("probe", pathlib.Path(__file__).with_name("probe-wowlua.py"))
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class ResourceLimitTests(unittest.TestCase):
    supported = {
        "CgroupDriver": "systemd",
        "MemoryLimit": True,
        "CpuCfsPeriod": True,
        "CpuCfsQuota": True,
        "PidsLimit": True,
    }

    def test_supported_docker_drivers(self):
        for driver in ("systemd", "cgroupfs"):
            info = dict(self.supported, CgroupDriver=driver)
            with self.subTest(driver=driver), patch.object(subprocess, "check_output", return_value=json.dumps(info)):
                probe.require_resource_limits()

    def test_missing_disabled_and_indeterminate_controls_stop_cold_collection(self):
        for field in self.supported:
            for value in (None, False, 1, "true", "none"):
                info = dict(self.supported)
                if value is None:
                    del info[field]
                else:
                    info[field] = value
                with self.subTest(field=field, value=value), patch.object(
                        subprocess, "check_output", return_value=json.dumps(info)):
                    with self.assertRaisesRegex(RuntimeError, "docker info"):
                        probe.collect_probe(pathlib.Path("missing-inputs"), "action-bars", ("Tidy",))

    def test_unavailable_or_malformed_docker_info_stops_collection(self):
        for result in ("", "invalid", "[]", "null", FileNotFoundError(), subprocess.CalledProcessError(1, "docker"),
                       subprocess.TimeoutExpired("docker", 10)):
            with self.subTest(result=result), patch.object(subprocess, "check_output", side_effect=[result]):
                with self.assertRaisesRegex(RuntimeError, "docker info"):
                    probe.require_resource_limits()


class CacheTests(unittest.TestCase):
    def setUp(self):
        self.inputs = probe.cache_inputs("action-bars", ("Tidy",))
        self.payload = {
            "record": {"observedAt": "2026-11-30T00:00:00Z", "results": [{"revision": "pinned"}]},
            "transcript": "recorded\n",
        }

    def test_changes_to_relevant_inputs_invalidate(self):
        baseline = probe.content_key(self.inputs)
        for path, value in [
            (("packages", "Tidy", "revision"), "different revision"),
            (("packages", "Tidy", "release"), "different release"),
            (("packages", "Tidy", "archiveSha256"), "different archive"),
            (("client", "build"), "70500"),
            (("client", "apiBuild"), "70900"),
            (("harness", "revision"), "different harness"),
            (("harness", "uiRevision"), "different UI"),
            (("harness", "binarySha256"), "different binary bytes"),
            (("harness", "containerImage"), "different runtime environment"),
            (("scenarioVersion",), 2),
            (("runnerSha256",), "different code"),
            (("profile",), "inventory"),
        ]:
            with self.subTest(path=path):
                changed = copy.deepcopy(self.inputs)
                parent = changed
                for field in path[:-1]:
                    parent = parent[field]
                parent[path[-1]] = value
                self.assertNotEqual(baseline, probe.content_key(changed))

    def test_unrelated_release_update_does_not_invalidate_selected_addon(self):
        before = probe.content_key(probe.cache_inputs("action-bars", ("Tidy",)))
        original = probe.PACKAGES["BagsForever"]
        try:
            probe.PACKAGES["BagsForever"] = dict(original, revision="new revision")
            self.assertEqual(before, probe.content_key(probe.cache_inputs("action-bars", ("Tidy",))))
        finally:
            probe.PACKAGES["BagsForever"] = original

    def test_exact_cli_replay_needs_no_docker_or_probe_inputs(self):
        with tempfile.TemporaryDirectory() as root:
            cache = pathlib.Path(root)
            transcript = cache / "transcript.jsonl"
            probe.cached_probe(cache, self.inputs, lambda: self.payload)
            output = subprocess.check_output([
                sys.executable, probe.__file__, root, transcript,
                "--profile", "action-bars", "--addon", "Tidy", "--cache-dir", root,
            ], env={"PATH": ""})
            self.assertEqual(json.loads(output)["observedAt"], self.payload["record"]["observedAt"])
            self.assertEqual(transcript.read_text(), self.payload["transcript"])

    def test_unchanged_reuses_observation_changed_runs_again(self):
        calls = []

        def collect():
            calls.append(True)
            return self.payload

        with tempfile.TemporaryDirectory() as root:
            cache_dir = pathlib.Path(root)
            first = probe.cached_probe(cache_dir, self.inputs, collect)
            second = probe.cached_probe(cache_dir, self.inputs, collect)
            self.assertEqual(first, second)
            self.assertEqual(len(calls), 1)
            changed = copy.deepcopy(self.inputs)
            changed["client"]["build"] = "70500"
            probe.cached_probe(cache_dir, changed, collect)
            self.assertEqual(len(calls), 2)
            self.assertEqual(len(list(cache_dir.glob("*.json"))), 2)

    def test_failed_collection_is_not_cached_and_corruption_is_not_accepted(self):
        with tempfile.TemporaryDirectory() as root:
            cache_dir = pathlib.Path(root)

            def fail():
                raise RuntimeError("mock failure")

            with self.assertRaisesRegex(RuntimeError, "mock failure"):
                probe.cached_probe(cache_dir, self.inputs, fail)
            self.assertEqual(list(cache_dir.iterdir()), [])
            probe.cached_probe(cache_dir, self.inputs, lambda: self.payload)
            file = next(cache_dir.glob("*.json"))
            bundle = json.loads(file.read_text())
            bundle["payload"]["record"]["observedAt"] = "corrupted"
            file.write_text(json.dumps(bundle))
            with self.assertRaisesRegex(ValueError, "integrity"):
                probe.cached_probe(cache_dir, self.inputs, fail)


class SelectionTests(unittest.TestCase):
    def test_real_inventory_snapshot_accepts_pinned_releases_and_rejects_stale_release(self):
        evidence = pathlib.Path(__file__).parent.parent / "evidence"
        snapshot_path = evidence / "snapshots/inventory-2026-11-30T00-33-41.254Z.json"
        snapshot = json.loads(snapshot_path.read_text())
        probe.check_snapshot(snapshot, ("BagsForever", "AKForeverBags"))
        previous = json.loads((evidence / "snapshots/2026-11-29-inventory-refresh.json").read_text())
        with self.assertRaisesRegex(ValueError, "does not match reviewed probe pins"):
            probe.check_snapshot(previous, ("AKForeverBags",))
        # The unchanged release can still use its independent cache.
        probe.check_snapshot(previous, ("BagsForever",))
        current = next(a for a in snapshot["addons"] if a["id"] == probe.PACKAGES["BagsForever"]["addonId"])
        current["release"]["value"]["assets"][0]["id"] += 1
        with self.assertRaisesRegex(ValueError, "does not match reviewed probe pins"):
            probe.check_snapshot(snapshot, ("BagsForever",))
        current["release"]["value"]["assets"][0]["id"] -= 1
        current["revision"]["value"]["sha"] = "changed"
        with self.assertRaisesRegex(ValueError, "does not match reviewed probe pins"):
            probe.check_snapshot(snapshot, ("BagsForever",))
        with self.assertRaisesRegex(ValueError, "no unique entry"):
            probe.check_snapshot(snapshot, ("Tidy",))


class ScenarioTests(unittest.TestCase):
    def test_unique_visible_control_is_located_by_semantics(self):
        tree = {"visible": True, "children": [
            {"visible": True, "text": "Enabled"},
            {"visible": True, "type": "Button", "rect": {"x": 10, "y": 20, "width": 6, "height": 4}},
        ]}
        self.assertEqual(probe.visible_button(tree, "Enabled"), {"x": 13, "y": 22})
        self.assertIsNone(probe.visible_button(tree, "Missing"))
        self.assertIsNone(probe.visible_button({"children": [tree, tree]}, "Enabled"))
        tree["visible"] = False
        self.assertIsNone(probe.visible_button(tree, "Enabled"))


if __name__ == "__main__":
    unittest.main()
