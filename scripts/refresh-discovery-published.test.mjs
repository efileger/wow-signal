import { afterEach, expect, it } from "vitest";
import {
  cp,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { refreshPublishedDiscovery } from "./refresh-discovery-published.mjs";
import { collectDiscovery, discoveryQueries } from "./discover-addons.mjs";

let directory;
afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});
async function prepare() {
  directory = await mkdtemp(join(tmpdir(), "discovery-refresh-"));
  await cp(new URL("../evidence/discovery/", import.meta.url), directory, {
    recursive: true,
  });
  const pointer = join(directory, "published.json");
  const read = async (path) => JSON.parse(await readFile(path, "utf8"));
  // Replay the legacy five-query sample rather than the latest live snapshot.
  const initial = { snapshot: "github-topics-pilot.json", refreshDays: 1 };
  await writeFile(pointer, JSON.stringify(initial));
  const previousPath = join(directory, initial.snapshot);
  const original = await readFile(previousPath, "utf8");
  const previous = JSON.parse(original);
  const due = () =>
    Date.parse(previous.collectedAt) + initial.refreshDays * 86_400_000;
  return { pointer, read, initial, original, previousPath, previous, due };
}

it("skips unchanged cadence with zero requests and no pointer edits", async () => {
  const { pointer, initial, read, previous } = await prepare();
  const before = await readdir(directory);
  const collect = async () => {
    throw new Error("must not collect");
  };
  expect(
    await refreshPublishedDiscovery({
      directory,
      collect,
      now: () => Date.parse(previous.collectedAt),
    }),
  ).toMatchObject({ updated: false, requests: 0 });
  expect(await readdir(directory)).toEqual(before);
  expect(await read(pointer)).toEqual(initial);
});

it("preserves previous complete evidence on provider failure and recovers via a new immutable pointer", async () => {
  const { pointer, initial, read, original, previousPath, previous, due } =
    await prepare();
  const before = await readdir(directory);
  await expect(
    refreshPublishedDiscovery({
      directory,
      now: due,
      collect: async () => {
        throw new Error("429 controlled rate limit");
      },
    }),
  ).rejects.toThrow(/429/);
  await expect(
    refreshPublishedDiscovery({
      directory,
      now: due,
      collect: async ({ previous }) => ({
        ...previous,
        collectedAt: new Date(due()).toISOString(),
        projects: previous.projects.slice(1),
      }),
    }),
  ).rejects.toThrow(/dropped/);
  expect(await readdir(directory)).toEqual(before);
  expect(await read(pointer)).toEqual(initial);
  const recovered = await refreshPublishedDiscovery({
    directory,
    now: due,
    // Exercise the real collector with complete empty search responses to
    // prove the wider query set can migrate a preceding five-query snapshot.
    collect: async ({ previous }) =>
      collectDiscovery({
        previous,
        clock: () => new Date(due()),
        fetcher: async () => ({
          ok: true,
          headers: { get: () => null },
          json: async () => ({
            items: [],
            total_count: 0,
            incomplete_results: false,
          }),
        }),
      }),
  });
  expect(recovered).toMatchObject({
    updated: true,
    requests: discoveryQueries.length,
    projects: previous.projects.length,
    newProjects: 0,
    notSeen: previous.projects.length,
  });
  expect(await read(pointer)).toEqual({
    ...initial,
    snapshot: recovered.snapshot,
  });
  expect(await readFile(previousPath, "utf8")).toEqual(original);
  const current = await read(join(directory, recovered.snapshot));
  expect(current.queries).toHaveLength(discoveryQueries.length);
  expect(
    current.projects.every(({ availability }) => availability === "not-seen"),
  ).toBe(true);
  const again = await refreshPublishedDiscovery({
    directory,
    now: due,
    collect: async () => {
      throw new Error("must not collect again");
    },
  });
  expect(again).toMatchObject({ updated: false, requests: 0 });
});
