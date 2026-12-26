import { svgoOptimizer } from "astro/config";
import { expect, it } from "vitest";

// The catalog build doesn't opt into Astro's lazy SVGO import. Exercise the
// selector adapter directly while we override SVGO 4.1.0's dependencies.
it("inlines a compound SVG selector on only the matching sibling", async () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10">
    <style>g > rect[data-k="a"]:not(.skip):nth-child(1) { fill: #00f }</style>
    <g>
      <rect data-k="a" width="8" height="7"/>
      <rect data-k="a" x="10" width="8" height="7" fill="red"/>
    </g>
  </svg>`;
  const output = await svgoOptimizer().optimize(svg, "selectors.svg");
  const shapes = output.match(/<(?:path|rect)\b[^>]*>/g);
  expect(shapes).toHaveLength(2);
  expect(shapes[0]).toMatch(/fill(?:="|:)(?:#00f|blue)\b/);
  expect(shapes[1]).toMatch(/fill(?:="|:)(?:red|#f00)\b/);
  expect(shapes[1]).not.toMatch(/fill(?:="|:)(?:#00f|blue)\b/);
});
