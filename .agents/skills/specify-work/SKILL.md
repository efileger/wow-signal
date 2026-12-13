---
name: specify-work
description: Use when a request changes intended behavior or scope. Produce or update the canonical GitHub issue with intent, scope, observable acceptance criteria, and dependencies.
---

# Specify work

Read current product direction, existing issues, architecture and deployed behavior where relevant. Translate the owner’s outcome into observable acceptance criteria; infer routine verification and delivery requirements rather than asking the owner to repeat them. Resolve material product or architecture decisions only when necessary. Use the repository issue form to write acceptance criteria that a reviewer can exercise. Size each issue using the small-batch working agreement in [AGENTS.md](../../../AGENTS.md). Each slice should deliver a verifiable outcome. Use [yagni-review](../yagni-review/SKILL.md) on the proposed scope and [test-hierarchy-review](../test-hierarchy-review/SKILL.md) to identify suitable verification for behavioral or delivery changes. Link dependencies and explain in the issue if a larger batch needs to stay together. Keep the issue canonical when it exists. For an authorized implementation goal, create or update the necessary canonical issues without a separate prompt; for a request limited to advice or drafting, do not write them without authorization.

Apply the reuse-first working agreement in [AGENTS.md](../../../AGENTS.md) when the issue introduces new tooling or automation. For nontrivial choices, capture the existing capabilities or maintained open-source options considered and the reason for the selected approach in the issue.

For player-facing changes, identify the audience, the decision they need to make, and what would demonstrate success. For assessment changes, define a usable result and turn the relevant [assessment checks](../kaizen/SKILL.md#assessment-checks) into observable acceptance criteria. Do not merely restate technical limitations if a small credible verification step can address them.
