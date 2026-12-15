import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { assessGroundedEvidence } from "./grounded-assessment.mjs";

const saved = JSON.parse(
  readFileSync(
    new URL(
      "../evidence/grounded/refresh-2026-12-14T01-25-06-472Z.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const sample = (name) => saved.entries.find((pin) => pin.name === name);
const replay = (pin, category = "utility") =>
  assessGroundedEvidence({
    ...saved,
    entries: [pin],
    assessmentAttempts: [],
  }).assessments[0].tasks.find((task) => task.category === category)
    .reportedDefaults;

it("reports dated original statements only for relevant tasks", () => {
  const tweaks = sample("tweaks-forever");
  expect(replay(tweaks)).toEqual([
    {
      line: 110,
      category: "utility",
      quote:
        "Repairs, selling junk and faster auto loot start on; everything else that acts for you starts off.",
      source: tweaks.documentation.source,
    },
  ]);
  const plus = sample("ForeverPlusPlus");
  expect(replay(plus, "navigation").map((e) => e.line)).toContain(113);
  expect(replay(plus, "economy")).toEqual([]);
  // The compass row mentions three different tasks.
  expect(replay(plus, "quests")).toEqual([]);
  expect(
    replay(sample("Dans-Spell-Range"), "action-bars").map((e) => e.line),
  ).toEqual([43, 44]);
  expect(replay(sample("smooth-animated-bars"), "unit-frames")).toEqual([]);
});

function fixture(...quotes) {
  const pin = sample("tweaks-forever");
  return JSON.parse(
    JSON.stringify({
      ...pin,
      documentation: {
        ...pin.documentation,
        value: quotes.map((quote, index) => ({ line: index + 1, quote })),
      },
    }).replaceAll("1382015987", "8765432101"),
  );
}

it("follows a new identity and expires opt-in advice until the next attributed release", () => {
  expect(replay(fixture("Auto-repair is opt-in."))).toHaveLength(1);
  expect(
    replay(fixture("Auto repair, junk sales and fast auto loot start off.")),
  ).toHaveLength(1);
  const pin = fixture("Auto-repair requires explicit opt-in.");
  expect(replay(pin)[0].quote).toBe(pin.documentation.value[0].quote);
  pin.revision = pin.manifestTree.revision = "b".repeat(40);
  pin.release.tag = "v-next";
  expect(replay(pin)).toEqual([]);
  const docs = pin.documentation;
  docs.value[0].quote = "Auto-repair is enabled by default.";
  docs.source.url = docs.source.url.replace(docs.revision, pin.revision);
  docs.revision = pin.revision;
  expect(replay(pin)[0].quote).toBe(docs.value[0].quote);
  docs.status = "conflicting";
  expect(replay(pin)).toEqual([]);
});

it.each([
  "Automatically repairs your gear.",
  "Auto-repair is optional.",
  "Auto-repair is not on by default.",
  "Auto-repair is planned to be on by default.",
  "Auto-repair may be on by default.",
  "Enable auto-repair. The default UI stays visible.",
  "Auto-repair is optional. Chat is on by default.",
  "Auto-repair is available but chat is on by default.",
  "Auto-repair is on by default, unless",
  "Auto-repair starts off and is on by default.",
  "Unlike auto-repair, chat is on by default.",
  "Auto-repair is off, chat is on by default.",
  "We plan to make sure auto-repair is on by default.",
  "Auto-repair should be off, chat starts on.",
  "| Tooltip | Mentions auto-repair. On by default. |",
  "| Tooltip | Mentions auto-repair (on by default) |",
  "Auto-repair is on by default...",
  "Auto-repair is off by default?",
  "Auto-repair was on by default.",
  "Auto-repair is opt-in on Retail.",
  "| Auto-repair | Proposed change. On by default. |",
  "| Auto-repair | Coming later. On by default. |",
  "| Auto-repair | We hope to implement this someday. Off by default. |",
  "| Auto-repair | Off. On by default. |",
  "| Auto-repair | Off by default. On by default. |",
  "[Auto-repair](https://example.org/) is on by default.",
])("withholds uncertain or unrelated text %s", (quote) => {
  expect(replay(fixture(quote))).toEqual([]);
});

it.each([
  "Auto-repair requires explicit activation.",
  "Auto-repair is off for new profiles.",
  "Auto-repair is off out of the box.",
  "Auto-repair off on first launch.",
  "You must enable auto-repair manually.",
  "Auto-repair needs to be switched on.",
])("withholds competing instructions: %s", (other) => {
  expect(replay(fixture("Auto-repair is on by default.", other))).toEqual([]);
});

it("withholds contradictory prose or rows and ambiguous line references", () => {
  expect(
    replay(
      fixture("Auto-repair is opt-in.", "Auto-repair is on out of the box."),
    ),
  ).toEqual([]);
  expect(
    replay(
      fixture(
        "Auto-repair is on by default.",
        "Auto-repair is disabled by default.",
      ),
    ),
  ).toEqual([]);
  expect(
    replay(
      fixture(
        "| Auto-repair | Repairs your gear (on by default) |",
        "| **Auto repair** | Repairs your gear (off by default) |",
      ),
    ),
  ).toEqual([]);
  const pin = fixture(
    "Auto-repair is on by default.",
    "Automatically repairs your gear.",
  );
  pin.documentation.value[1].line = 1;
  expect(replay(pin)).toEqual([]);
});
