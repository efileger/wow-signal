import { expect, it } from "vitest";
import {
  assertAttemptSource,
  assertPinnedRelease,
} from "./release-contract.mjs";

const tag = "v1&2'3";
const escaped = "v1&amp;2&#39;3";
const source = "https://api.github.com/repositories/123/commits/v1%262'3";
const label = (value) =>
  `<p class="release">Pinned release <strong data-astro-cid-test>${value}</strong> · assessed Dec 10, 2026</p>`;
const link = (href) =>
  `<a href="${href}" data-astro-cid-test>Attempt source · observed Dec 10, 2026</a>`;

it("checks the escaped visible tag and the attributed URL in their own contexts", () => {
  assertPinnedRelease(label(escaped), tag);
  assertAttemptSource(link(source), source);
  assertPinnedRelease(label("v1.19"), "v1.19");
});

it.each([
  "",
  label("v2"),
  label(tag),
  `<p>Other <strong>${escaped}</strong></p>`,
])(
  "rejects a missing, wrong or unescaped pinned tag even when it occurs elsewhere (%s)",
  (content) => {
    expect(() =>
      assertPinnedRelease(content + `<p>${tag} · ${escaped}</p>`, tag),
    ).toThrow(/Pinned release/);
  },
);

it("requires the expected source on the attempt link itself", () => {
  const other = `<a href="${source}">Other evidence</a>`;
  expect(() =>
    assertAttemptSource(other + link(source + "-other"), source),
  ).toThrow(/Attempt source/);
});
