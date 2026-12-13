"""Opt-in, offline release probes using wowlua's existing MCP test interface."""

import argparse
import datetime
import hashlib
import json
import pathlib
import subprocess
import sys
import tempfile
import time
import zipfile

IMAGE = "ubuntu@sha256:29ac5e68db830ab61b7d77c1ffdb78c73f0631de88a5d77bf4399868f64f38dd"
BINARY = "0e7e851693a357f6a43185a3669cae50571a636e77aef00043907cde8b77d4e5"
UI_REVISION = "4cd0ab752a77164f654ccbca9d0c1fe8dafceebe"
STRINGS_REVISION = "c5a49d394564f20c508c71014d6f60d9cd240c71"
STRINGS_HASH = "913b816604dedc2083c3d585d103971265e08a410a463b468496e5bab9827e8d"
# Keep release pins separate from scenario code, so changing one release does
# not invalidate unrelated observations that share this runner.
PACKAGES = json.loads((pathlib.Path(__file__).resolve().parent.parent /
                       "evidence/fixtures/wowlua/probe-packages.json").read_text())
PROFILES = {
    "inventory": ("AKForeverBags", "BagsForever"),
    "action-bars": ("Tidy",),
}
CLIENT = {"name": "World of Warcraft: Forever", "interface": 16001, "build": "70450", "apiBuild": "70888"}
HARNESS = {
    "name": "wowlua", "version": "0.13.17", "revision": "ea50b8feaf991e45ac6d8ef2928ab390911c9149",
    "sourceUrl": "https://github.com/DomenikIrrgang/wowlua/tree/ea50b8feaf991e45ac6d8ef2928ab390911c9149",
    "binarySha256": BINARY, "uiRevision": UI_REVISION, "stringsRevision": STRINGS_REVISION,
    "stringsSha256": STRINGS_HASH, "containerImage": IMAGE,
}
SCENARIO_VERSION = 1
BAGS = ('mock.defineItem(2589, {name="Linen Cloth", quality=1}); '
        'mock.defineItem(159, {name="Refreshing Spring Water", quality=1}); '
        'mock.setBag(0, {slots=16, items={[1]=2589,[2]=159}}); '
        'mock.setBag(5, {slots=4, items={[1]=2589}})')
GROW = 'mock.setBag(5, {slots=6, items={[1]=2589,[5]=159}})'
BUILD = '"1.60.1", "70450", "Oct 15 2026", 16001,'


def pinned(path, digest):
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Pinned checksum differs: {path.name}")


def visible_button(tree, label):
    """Locate a labeled control using its actual visible frame tree, not coordinates guessed from source."""
    matches = []

    def visit(node):
        children = node.get("children", [])
        if node.get("visible") and any(child.get("text") == label and child.get("visible") for child in children):
            matches.extend(child["rect"] for child in children
                           if child.get("type") == "Button" and child.get("visible") and child.get("rect"))
        for child in children:
            visit(child)
    visit(tree)
    if len(matches) != 1:
        return None
    rect = matches[0]
    return {"x": rect["x"] + rect["width"] / 2, "y": rect["y"] + rect["height"] / 2}


def run(root, package, transcript, profile):
    name = package.name
    bind = lambda src, dst: ["--mount", f"type=bind,src={src},dst={dst},readonly"]
    args = ["docker", "run", "--rm", "-i", "--pull=never", "--network", "none",
            "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--user", "65534:65534", "--pids-limit", "64", "--memory", "1536m",
            "--cpus", "1", "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=512m"]
    args += bind(root / "wowlua", "/wowlua") + bind(package, f"/addon/{name}")
    args += bind(root / "ui/camelot/Interface", "/ui/camelot/Interface")
    args += bind(root / "ui/strings", "/ui/strings")
    args += ["--workdir", f"/addon/{name}", IMAGE, "/usr/bin/env", "-i", "HOME=/tmp",
             "PATH=/usr/bin:/bin", "WOWLUA_HOME=/tmp/wowlua", "WOWLUA_WOW_PATH=/tmp/no-wow",
             "WOWLUA_UI_SOURCE=/ui", "/bin/sh", "-ec",
             'test "$(id -u)" = 65534; test "$(ls /sys/class/net)" = lo; '
             'test ! -w /; test ! -w .; test ! -w /wowlua; test ! -w /ui/camelot/Interface; '
             'exec /usr/bin/timeout -k 5s 120s /wowlua mcp --offline -j 1']
    calls = transcript[name] = []
    with subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as proc:
        def rpc(method, params):
            request = {"jsonrpc": "2.0", "id": len(calls) + 1, "method": method, "params": params}
            proc.stdin.write(json.dumps(request) + "\n")
            proc.stdin.flush()
            response = json.loads(proc.stdout.readline(2_000_000))
            calls.append({"request": request, "response": response})
            if response.get("id") != request["id"] or "result" not in response:
                raise RuntimeError("Invalid MCP reply")
            return response["result"]

        def tool(tool_name, **arguments):
            result = rpc("tools/call", {"name": tool_name, "arguments": arguments})
            if result.get("isError"):
                raise RuntimeError(f"Harness tool failed: {tool_name}")
            return "\n".join(item["text"] for item in result["content"] if item["type"] == "text")

        def ev(expression):
            return tool("eval", expression=expression).split("\noutput:")[0]

        def advance(frames=12):
            tool("advance", frames=frames)

        def scenario(id, label, passed, detail):
            # An unexpected observation may be an emulator limitation; do not
            # assign fail unless independently established as an add-on failure.
            return {"id": id, "label": label, "outcome": "pass" if passed else "unsupported", "detail": detail}

        true = "true (boolean)"
        try:
            info = rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                      "clientInfo": {"name": "wow-signal", "version": "1"}})
            if info["serverInfo"]["version"] != "0.13.17":
                raise RuntimeError("Harness version mismatch")
            started = tool("start_session", addon=True, flavor="camelot", clock="manual")
            if "session of the addon: running" not in started or not ev("GetBuildInfo()").startswith(BUILD):
                raise RuntimeError("Unexpected session status or build")
            if name == "Smoke":
                tool("click", frame="WowSignalSmoke")
                # Both the positive control and a deliberately false assertion must be distinguished.
                if ev("SmokeClicks == 1") != true or ev("SmokeClicks == 2") != "false (boolean)":
                    raise RuntimeError("Harness sanity controls failed")
                if profile == "action-bars":
                    return ev("MainActionBar and MainActionBar:IsVisible()")
                tool("world", script='mock.setBag(5, {slots=4, items={[1]=2589}})')
                ev("OpenAllBags()")
                advance()
                before = ev("ContainerFrame6.Items and #ContainerFrame6.Items")
                tool("world", script=GROW)
                advance()
                after = ev("ContainerFrame6.Items and #ContainerFrame6.Items")
                return before, after
            result = []
            loaded = ev(f'C_AddOns.IsAddOnLoaded("{name}")')
            result.append(scenario("load", "Simulator reports release loaded", loaded == "true, true (boolean)",
                                   f"Raw released TOC/Lua after login: IsAddOnLoaded = {loaded}; this flag alone cannot establish absence of Lua errors."))
            if profile == "action-bars":
                native = ev("MainActionBar and MainActionBar:IsVisible()")
                replacement = ev("TidyBar1 and TidyBar1:IsVisible()")
                result.append(scenario("default-path", "Stock action bar remains visible by default",
                                       native == true and replacement == "nil (nil)",
                                       f"Stock bar visible: {native}; replacement visibility: {replacement}."))
                tool("slash", command="/tidy")
                advance()
                opened = ev("TidyOptions and TidyOptions:IsVisible()")
                if opened != true:
                    result.append(scenario("enable-replacement", "Replaces stock bars when enabled", False,
                                           "Configuration window not visible."))
                else:
                    tree, _ = json.JSONDecoder().raw_decode(tool("frame_tree", root="TidyOptions"))
                    switch = visible_button(tree, "Enabled")
                    if switch is not None:
                        tool("click", **switch)
                        advance()
                        enabled = ev("TidyBar1 and TidyBar1:IsVisible()")
                        stock = ev("MainActionBar and MainActionBar:IsVisible()")
                        detail = f"After activating the visible Enabled switch: replacement {enabled}; stock {stock}."
                        result.append(scenario("enable-replacement", "Replaces stock bars when enabled",
                                               enabled == true and stock == "false (boolean)", detail))
                    else:
                        result.append(scenario("enable-replacement", "Replaces stock bars when enabled", False,
                                               "Expected unique visible Enabled switch not found."))
                tool("slash", command="/tidy")
                advance()
                closed = ev("TidyOptions and TidyOptions:IsVisible()")
                result.append(scenario("configuration", "Opens and closes settings with /tidy",
                                       opened == true and closed == "false (boolean)",
                                       f"Options visibility after opening: {opened}; after closing: {closed}."))
                result.append(scenario("layout-and-bindings", "Changes bar layout and assigned keys", False,
                                       "Not exercised; requires a working configuration workflow and independently checked secure bindings."))
                return result
            tool("world", script=BAGS)
            advance(5)
            initial = ev("C_Container.GetContainerNumSlots(5)")
            tool("press_key", key="B")
            advance()
            if name == "BagsForever":
                custom = ev("BagsForeverFrame:IsVisible()")
                native = ev("ContainerFrame1:IsVisible()")
                slot = ev("BagsForeverItem5_1:IsVisible()")
                result.append(scenario("open", "Opens replacement bags with B", custom == slot == true and native == "false (boolean)",
                                       f"Replacement visible: {custom}; reagent slot visible: {slot}; native backpack visible: {native}."))
                search = "BagsForeverSearch"
            else:
                backpack = ev("ContainerFrame1:IsVisible()")
                reagent = ev("ContainerFrame6:IsVisible()")
                result.append(scenario("open", "Opens native backpack and reagent bag with B", backpack == reagent == true,
                                       f"Native backpack visible: {backpack}; reagent bag visible: {reagent}."))
                search = "BagItemSearchBox"
            tool("click", frame=search)
            tool("type_text", text="Linen")
            advance(5)
            query = ev(f"{search}:GetText()")
            if name == "BagsForever":
                match = ev("BagsForeverItem0_1:GetAlpha()")
                other = ev("BagsForeverItem0_2:GetAlpha()")
                result.append(scenario("search", "Search dims non-matching items", query == '"Linen" (string)' and match == "1 (number)" and other.endswith(" (number)") and 0 < float(other.split()[0]) < 0.3,
                                       f"Entered {query}; matching alpha {match}; non-matching alpha {other}. Equal alpha is inconclusive; not verified in client."))
            else:
                result.append(scenario("search", "Native bag search filters inventory", False,
                                       f"Entered {query}; wowlua's native SetItemSearch is a no-op. Filtering cannot be established."))
            tool("world", script=GROW)
            advance()
            count = ev("C_Container.GetContainerNumSlots(5)")
            if name == "BagsForever":
                five = ev("BagsForeverItem5_5:IsVisible()")
                six = ev("BagsForeverItem5_6:IsVisible()")
                result.append(scenario("inventory-change", "Updates reagent slots when the bag grows", initial == "4 (number)" and count == "6 (number)" and five == six == true,
                                       f"Model slots {initial} → {count}; new slots 5 and 6 visible: {five}, {six}."))
                tool("slash", command="/bf")
                advance()
                closed = ev("BagsForeverFrame:IsVisible()")
                tool("slash", command="/bf")
                advance()
                reopened = ev("BagsForeverFrame:IsVisible()")
                result.append(scenario("default-path", "Toggles the replacement window with /bf", closed == "false (boolean)" and reopened == true,
                                       f"First command visibility: {closed}; second: {reopened}."))
            else:
                rendered = ev("ContainerFrame6.Items and #ContainerFrame6.Items")
                result.append(scenario("inventory-change", "Updates native reagent layout when the bag grows", initial == "4 (number)" and count == rendered == "6 (number)",
                                       f"Model slots {initial} → {count}; native UI still has {rendered}. See fixture baseline for the same discrepancy without the add-on."))
                tool("slash", command="/fbags diag")
                default = ev("AKForeverBagsDB.diag.options.backpackKeyOpensAll")
                result.append(scenario("default-path", "Backpack key option enabled by default", default == true and backpack == reagent == true,
                                       f"Fresh profile option: {default}; backpack and equipped reagent frames opened earlier with B. This does not establish differentiation from the stock client."))
                ev("BagItemSearchBox:ClearFocus()")
                ev("CloseAllBags()")
                ev('C_CVar.SetCVar("combinedBags", "1")')
                setting = ev('C_CVar.GetCVar("combinedBags")')
                tool("press_key", key="B")
                advance()
                combined = ev("ContainerFrameCombinedBags:IsVisible()")
                tool("slash", command="/fbags diag")
                moved = ev("AKForeverBagsDB.diag.reagents.moved")
                result.append(scenario("reagent-merge", "Merges reagent slots into the combined view", setting == '\"1\" (string)' and combined == true and moved == "6 (number)",
                                       f"Combined-bags setting: {setting}; combined UI visible: {combined}; diagnostic moved slots: {moved}. This probe does not independently establish real-client behavior."))
            return result
        finally:
            try:
                if sys.exc_info()[0] is None:
                    tool("stop_session")
            finally:
                proc.stdin.close()
                if proc.wait(timeout=15) != 0 and sys.exc_info()[0] is None:
                    raise RuntimeError("Harness exited unsuccessfully")


def cache_inputs(profile, names):
    return {
        "profile": profile, "scenarioVersion": SCENARIO_VERSION,
        "client": CLIENT, "harness": HARNESS,
        "runnerSha256": hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest(),
        "packages": {name: PACKAGES[name] for name in names},
    }


def check_snapshot(snapshot, names):
    # Selection is based on the actual collected release identity, not a name
    # match or a stale branch/tag. Unknown releases need a reviewed adapter pin.
    client = snapshot["client"]
    if any(client.get(field) != CLIENT[field] for field in ("name", "interface")):
        raise ValueError("Snapshot targets a different client")
    for name in names:
        package = PACKAGES[name]
        matches = [addon for addon in snapshot["addons"] if addon["id"] == package["addonId"]]
        if len(matches) != 1:
            raise ValueError(f"{name}: no unique entry in snapshot")
        addon = matches[0]
        actual_revision = addon["revision"]["value"] or {}
        actual_release = addon["release"]["value"] or {}
        declaration = addon["clientDeclaration"]["value"] or []
        if (actual_revision.get("kind") != "release-tag" or actual_revision.get("sha") != package["revision"]
                or actual_release.get("tag") != package["release"]
                or not any(a["name"] == package["archive"] and a["id"] == package["assetId"]
                           for a in actual_release.get("assets", []))
                or CLIENT["interface"] not in declaration):
            raise ValueError(f"{name}: current collected release does not match reviewed probe pins")


def content_key(inputs):
    return hashlib.sha256(json.dumps(inputs, sort_keys=True).encode()).hexdigest()


def cached_probe(cache_dir, inputs, collect):
    # Cache complete records, including their original observation time and
    # transcript. An interrupted/failed run never becomes reusable evidence.
    key = content_key(inputs)
    cache_dir.mkdir(parents=True, exist_ok=True)
    path = cache_dir / f"{key}.json"
    if path.exists():
        bundle = json.loads(path.read_text())
        if bundle["inputs"] != inputs or bundle["key"] != key:
            raise ValueError("Cache inputs do not match; discard the local cache entry")
        payload = bundle["payload"]
        if bundle["payloadSha256"] != content_key(payload):
            raise ValueError("Cache record failed its integrity check")
        if not isinstance(payload["record"]["results"], list) or not payload["transcript"]:
            raise ValueError("Incomplete cached probe")
        print(f"Using cached probe {key}", file=sys.stderr)
        return payload
    payload = collect()
    bundle = {"key": key, "inputs": inputs, "payload": payload, "payloadSha256": content_key(payload)}
    with tempfile.TemporaryDirectory(dir=cache_dir) as working:
        file = pathlib.Path(working) / "result.json"
        file.write_text(json.dumps(bundle))
        file.replace(path)
    return payload


def require_resource_limits():
    # Rootless Docker can accept limit flags without enforcing them.
    message = ("Offline probes require Docker cgroups for 1 CPU, 1536 MiB and 64 PIDs. "
               "Check docker info --format '{{json .}}' for CgroupDriver systemd or cgroupfs "
               "and MemoryLimit, CpuCfsPeriod, CpuCfsQuota and PidsLimit all true.")
    try:
        info = json.loads(subprocess.check_output(
            ["docker", "info", "--format", "{{json .}}"], timeout=10, stderr=subprocess.DEVNULL))
    except (OSError, subprocess.SubprocessError, ValueError):
        raise RuntimeError(message) from None
    controls = ("MemoryLimit", "CpuCfsPeriod", "CpuCfsQuota", "PidsLimit")
    if (not isinstance(info, dict) or info.get("CgroupDriver") not in ("systemd", "cgroupfs")
            or any(info.get(key) is not True for key in controls)):
        raise RuntimeError(message)


def collect_probe(root, profile, names):
    started = time.monotonic()
    require_resource_limits()
    pinned(root / "wowlua", BINARY)
    pinned(root / f"ui/strings/{STRINGS_REVISION}.lua", STRINGS_HASH)
    ui = root / "ui/camelot"
    if (subprocess.check_output(["git", "-C", ui, "rev-parse", "HEAD"], text=True).strip() != UI_REVISION
            or subprocess.check_output(["git", "-C", ui, "status", "--porcelain"], text=True).strip()):
        raise ValueError("UI source must be the pristine pinned commit")
    transcript = {}
    results = []
    with tempfile.TemporaryDirectory(dir=root) as working:
        staging = pathlib.Path(working)
        smoke = staging / "Smoke"
        smoke.mkdir(mode=0o755)
        (smoke / "Smoke.toc").write_text("## Interface: 16001\n## Title: Smoke\nSmoke.lua\n")
        (smoke / "Smoke.lua").write_text("local f=CreateFrame('Button','WowSignalSmoke',UIParent)\nf:SetSize(100,30)\nf:SetPoint('CENTER')\nSmokeClicks=0\nf:SetScript('OnClick',function() SmokeClicks=SmokeClicks+1 end)\n")
        smoke.chmod(0o755)
        for path in smoke.iterdir():
            path.chmod(0o644)
        control = run(root, smoke, transcript, profile)
        expected = ("4 (number)", "4 (number)") if profile == "inventory" else "true (boolean)"
        if control != expected:
            raise RuntimeError("Native baseline changed; recalibrate evidence before publishing")
        for name in names:
            pin = PACKAGES[name]
            pinned(root / pin["archive"], pin["archiveSha256"])
            with zipfile.ZipFile(root / pin["archive"]) as bundle:
                bundle.extractall(staging)  # exact, previously inspected release bytes only
            package = staging / name
            for path in [package, *package.rglob("*")]:
                path.chmod(0o755 if path.is_dir() else 0o644)
            results.append({"addonId": pin["addonId"], "revision": pin["revision"], "release": pin["release"],
                            "archiveSha256": pin["archiveSha256"], "assetId": pin["assetId"],
                            "scenarios": run(root, package, transcript, profile), "limitations": [
                                "Offline simulated interaction only; not observed in the game.",
                                "Mixed-build emulator: runtime reports 70450; API/UI source pinned at 70888. Exact client compatibility is unverified.",
                                "Limited named UI scenarios, not combat, game server, all configurations, comprehensive Lua error/taint checks or actual rendering.",
                                "Unsupported outcomes are inconclusive, not proof of incompatibility."]})
    return {
        "transcript": "".join(json.dumps({"package": package, **call}) + "\n"
                              for package, calls in transcript.items() for call in calls),
        "record": {"schemaVersion": 1, "evidenceKind": "simulated",
                   "observedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                   "client": CLIENT, "harness": HARNESS, "profile": profile,
                   "scenarioVersion": SCENARIO_VERSION, "results": results,
                   "execution": {"wallSeconds": round(time.monotonic() - started, 3),
                                 "containers": len(names) + 1, "cpuLimit": 1, "memoryLimitMiB": 1536}},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("public_inputs", type=pathlib.Path)
    parser.add_argument("transcript", type=pathlib.Path)
    parser.add_argument("--profile", choices=PROFILES, default="inventory")
    parser.add_argument("--addon", choices=PACKAGES)
    parser.add_argument("--cache-dir", type=pathlib.Path)
    parser.add_argument("--snapshot", type=pathlib.Path, help="Require the selected release to match a collected provider snapshot.")
    args = parser.parse_args()
    names = PROFILES[args.profile]
    if args.addon and args.addon not in names:
        parser.error("add-on has no adapter for this profile")
    if args.addon:
        names = (args.addon,)
    if args.cache_dir and not args.addon:
        parser.error("select one add-on for incremental cache use")
    if args.snapshot:
        check_snapshot(json.loads(args.snapshot.read_text()), names)
    inputs = cache_inputs(args.profile, names)
    collect = lambda: collect_probe(args.public_inputs.resolve(), args.profile, names)
    payload = cached_probe(args.cache_dir, inputs, collect) if args.cache_dir else collect()
    args.transcript.write_text(payload["transcript"])
    record = dict(payload["record"], transcript=str(args.transcript), inputDigest=content_key(inputs),
                  runnerSha256=inputs["runnerSha256"])
    print(json.dumps(record, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
