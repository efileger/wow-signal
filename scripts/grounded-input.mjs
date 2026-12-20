import assert from "node:assert/strict";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const snapshotName = /^(?:pilot|refresh)-[a-zA-Z0-9-]+\.json$/;

function groundedDirectory(project) {
  const evidence = join(project, "evidence");
  const directory = join(evidence, "grounded");
  for (const path of [resolve(project), evidence, directory]) {
    assert.ok(lstatSync(path).isDirectory(), `Expected a directory at ${path}`);
  }
  return directory;
}

function readJson(directory, name) {
  const path = join(directory, name);
  assert.ok(lstatSync(path).isFile(), `Expected a regular file at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (cause) {
    throw new Error(`Cannot load grounded JSON at ${path}`, { cause });
  }
}

export function readGroundedInput(project = root) {
  const directory = groundedDirectory(project);
  const { snapshot } = readJson(directory, "published.json");
  assert.match(snapshot, snapshotName);
  return readJson(directory, snapshot);
}

// Preserve the old glob's JSON syntax check without giving the bundler
// every historical snapshot. Only the selected input goes through assessment.
export function checkGroundedArchive(project = root) {
  const directory = groundedDirectory(project);
  for (const name of readdirSync(directory)) {
    if (name === "published.json") continue;
    assert.match(name, snapshotName);
    readJson(directory, name);
  }
}

// Keep the pointer as the module path so Vite invalidates it on publication.
// The query separates this JSON import from imports of the pointer itself.
const pointer = join(root, "evidence/grounded/published.json");
const id = pointer + "?grounded.json";
export const groundedInput = {
  name: "grounded-input",
  resolveId(source) {
    if (source === "virtual:grounded.json") return id;
  },
  load(source) {
    if (source === id) {
      assert.equal(this.environment.config.consumer, "server");
      this.addWatchFile(pointer);
      return JSON.stringify(readGroundedInput());
    }
  },
};
