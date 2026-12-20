import {
  mkdirSync,
  mkdtempDisposableSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readGroundedInput, checkGroundedArchive } from "./grounded-input.mjs";

const pilot = "pilot-2026-11-29.json";
const refresh = "refresh-2026-12-19T15-12-36-471Z.json";
function fixture() {
  const root = mkdtempDisposableSync(join(tmpdir(), "grounded-input-"));
  const directory = join(root.path, "evidence/grounded");
  mkdirSync(directory, { recursive: true });
  const publish = (snapshot) =>
    writeFileSync(
      join(directory, "published.json"),
      JSON.stringify({ snapshot }),
    );
  writeFileSync(join(directory, pilot), '{"entries":[]}');
  writeFileSync(join(directory, refresh), '{"entries":[1]}');
  publish(refresh);
  return { ...root, directory, publish };
}

it("parses every checked-in grounded archive offline", () => {
  checkGroundedArchive();
});

it("uses the current pointer on rotation and rollback, checking archives separately", () => {
  using root = fixture();
  checkGroundedArchive(root.path);
  expect(readGroundedInput(root.path)).toEqual({ entries: [1] });
  root.publish(pilot);
  expect(readGroundedInput(root.path)).toEqual({ entries: [] });
  writeFileSync(join(root.directory, refresh), "[");
  expect(readGroundedInput(root.path)).toEqual({ entries: [] });
  expect(() => checkGroundedArchive(root.path)).toThrow(refresh);
  root.publish(refresh);
  expect(() => readGroundedInput(root.path)).toThrow(refresh);
});

it("rejects missing, unexpected, traversing and non-string pointers", () => {
  using root = fixture();
  writeFileSync(join(root.directory, "other.json"), "{}");
  expect(() => checkGroundedArchive(root.path)).toThrow();
  for (const name of [
    "refresh-missing.json",
    "other.json",
    "published.json",
    "../grounded/" + pilot,
    join(root.directory, pilot),
    [pilot],
    null,
  ]) {
    root.publish(name);
    expect(() => readGroundedInput(root.path)).toThrow();
  }
});

it("rejects malformed pointer JSON and a linked archive even when inactive", () => {
  using root = fixture();
  symlinkSync(
    join(root.directory, pilot),
    join(root.directory, "refresh-old.json"),
  );
  expect(() => checkGroundedArchive(root.path)).toThrow("refresh-old.json");
  writeFileSync(join(root.directory, "published.json"), "[");
  expect(() => readGroundedInput(root.path)).toThrow("published.json");
});

it.each([
  "evidence",
  "evidence/grounded",
  "evidence/grounded/published.json",
  "evidence/grounded/" + refresh,
])("refuses symlinked %s", (relative) => {
  using root = fixture();
  const path = join(root.path, relative);
  renameSync(path, path + ".original");
  symlinkSync(path + ".original", path);
  expect(() => readGroundedInput(root.path)).toThrow();
});
