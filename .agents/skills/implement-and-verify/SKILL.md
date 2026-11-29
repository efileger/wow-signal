---
name: implement-and-verify
description: Use when implementing an accepted issue or changing runtime behavior, tests, or build tooling. Run the repository verification commands and record exact outcomes.
---

# Implement and verify

Read the issue and relevant architecture or ADR. Use [yagni-review](../yagni-review/SKILL.md) before implementation. Make the smallest change that satisfies the acceptance criteria. Use [test-hierarchy-review](../test-hierarchy-review/SKILL.md) to choose the lowest-cost reliable evidence; start with a failing test where practical. Update affected documentation and record meaningful architecture decisions in the same change. Before handoff, repeat the applicable review passes and use [docs-review](../docs-review/SKILL.md) to check affected documentation.

Run `bash scripts/bootstrap` when provisioning or updating tooling. Use `npm run task -- check` during work and `npm run task -- verify` before claiming completion.

- For player-facing changes, validate the actual decision journey against the intended audience, not just component rendering. Lead with purpose, fit, meaningful tradeoffs and plain-language compatibility; leave method/evidence details accessible on demand. Remove or demote controls that do not narrow or clarify a decision. Inspect the rendered catalog at desktop, 390px and 320px widths; exercise relevant search, filters, evidence disclosure, empty states and accessibility, check overflow and browser errors. Use an available browser without adding a repository dependency solely for exploration. Distinguish browser/agent checks from representative-player validation.
- For evidence and assessment changes, replay the real inputs and verify the rendered output against the method, including missing, stale and conflicting evidence. Research/reuse feasible independent validation where it would resolve a material gap; distinguish declarations, claims, simulated checks and actual client observations. Record remaining limits and concrete follow-ons instead of claiming untested behavior.
- On a regression, diagnose the cause, fix it, add a focused test at the lowest practical level, and rerun affected checks. If a higher-level check proves distinct integration or delivery behavior, retain it.

Report the checked revision, acceptance evidence and any blocked checks. Use [review-change](../review-change/SKILL.md) for independent review before merging; the coordinator owns the full production delivery loop described in [AGENTS.md](../../../AGENTS.md).
