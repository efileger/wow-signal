import { afterEach, expect, it } from "vitest";
import { cp, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { refreshPublishedDiscovery } from "./refresh-discovery-published.mjs";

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
  const initial = await read(pointer);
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
    collect: async ({ previous }) => ({
      ...previous,
      collectedAt: new Date(due()).toISOString(),
      projects: previous.projects.map((project, i) =>
        i === 0 ? { ...project, availability: "not-seen" } : project,
      ),
    }),
  });
  expect(recovered).toMatchObject({
    updated: true,
    requests: 5,
    projects: previous.projects.length,
    newProjects: 0,
    notSeen: previous.projects.filter(
      (project, i) => i === 0 || project.availability === "not-seen",
    ).length,
  });
  expect(await read(pointer)).toEqual({
    ...initial,
    snapshot: recovered.snapshot,
  });
  expect(await readFile(previousPath, "utf8")).toEqual(original);
  const current = await read(join(directory, recovered.snapshot));
  expect(current.projects[0].availability).toBe("not-seen");
  const again = await refreshPublishedDiscovery({
    directory,
    now: due,
    collect: async () => {
      throw new Error("must not collect again");
    },
  });
  expect(again).toMatchObject({ updated: false, requests: 0 });
});
