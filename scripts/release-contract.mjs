import assert from "node:assert/strict";

export const escapedText = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char],
  );

export function assertPinnedRelease(content, tag) {
  const label = content.match(
    /<p\b[^>]*>\s*Pinned release\s+<strong\b[^>]*>([^<]*)<\/strong>/,
  );
  assert.equal(label?.[1], escapedText(tag), "Pinned release tag visible");
}

export function assertAttemptSource(details, url) {
  const link = details.match(
    /<a\b[^>]*\shref="([^"]+)"[^>]*>\s*Attempt source\b/,
  );
  // Astro only escapes ampersands and double quotes in double-quoted attributes.
  const href = new URL(url).href
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;");
  assert.equal(link?.[1], href, "Attempt source attribution");
}
