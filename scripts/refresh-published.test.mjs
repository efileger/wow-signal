import { afterEach, expect, it } from "vitest";
import { cp, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refreshPublished } from "./refresh-published.mjs";

let directory;
afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});
async function prepare() {
  directory = await mkdtemp(join(tmpdir(), "refresh-published-"));
  await cp(new URL("../evidence/", import.meta.url), directory, {
    recursive: true,
  });
  const pointer = join(directory, "published.json");
  const read = async (path) => JSON.parse(await readFile(path, "utf8"));
  const initial = await read(pointer);
  const previousPath = join(directory, initial.snapshot);
  const original = await readFile(previousPath, "utf8");
  return { pointer, read, initial, previousPath, original };
}

it("does not create checkpoints on no-op or failed collection and can recover", async () => {
  const { pointer, read, initial, original, previousPath } = await prepare();
  const published = JSON.parse(original);
  const recoveredAt = new Date(
    Date.parse(published.collectedAt) + 1_000,
  ).toISOString();
  const changedAddon = published.addons[0];
  const before = await readdir(join(directory, "snapshots"));
  expect(
    await refreshPublished({
      directory,
      collect: async ({ previous }) => previous,
    }),
  ).toMatchObject({ updated: false, requests: 0 });
  await expect(
    refreshPublished({
      directory,
      collect: async () => {
        throw new Error("429 controlled failure");
      },
    }),
  ).rejects.toThrow("429");
  await expect(
    refreshPublished({
      directory,
      collect: async ({ previous }) => ({
        ...previous,
        addons: previous.addons.slice(1),
      }),
    }),
  ).rejects.toThrow();
  expect(await read(pointer)).toEqual(initial);
  expect(await readdir(join(directory, "snapshots"))).toEqual(before);
  const recovered = await refreshPublished({
    directory,
    collect: async ({ previous, onRequest }) => {
      onRequest();
      const next = globalThis.structuredClone(previous);
      next.collectedAt = recoveredAt;
      next.addons[0].revision.value.sha =
        changedAddon.revision.value.sha === "b".repeat(40)
          ? "a".repeat(40)
          : "b".repeat(40);
      next.addons[0].revision.source.observedAt = next.collectedAt;
      return next;
    },
  });
  expect(recovered).toMatchObject({
    updated: true,
    requests: 1,
    changedRevisionAddonIds: [changedAddon.id],
  });
  const promoted = await read(pointer);
  expect(promoted).toEqual({ ...initial, snapshot: recovered.snapshot });
  expect(await readFile(previousPath, "utf8")).toEqual(original);
  expect(await read(join(directory, promoted.snapshot))).toMatchObject({
    collectedAt: recoveredAt,
  });
});
