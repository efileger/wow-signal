---
name: kaizen
description: Before handoff and after delivery, use observed WoW Signal failures, feedback and verification evidence to fix small gaps or record a bounded follow-on.
---

# Kaizen

Before handoff, compare the requested outcome with implementation, review and verification evidence. After [delivery](../../../docs/architecture/delivery.md), the coordinator checks the live revision and behavior against that outcome before closing. Revisit earlier fixes when friction recurs.

## Assessment checks

Apply only relevant checks. Reuse existing evidence and record limits.

- **Coverage.** Reconcile the entire source cohort by stable ID against the public catalog, search and comparison. Count each excluded identity once by primary reason. Compare exclusions with fresh, permitted evidence. Separate unattempted projects, attempts, usable assessments and published results.
- **Eligibility and scores.** Test real matches, missed cases and false positives such as an unrelated README mention. Check changed revisions, stale sources and method updates. Trace each score to its task, method, pinned sources and uncertainty. Keep documentation, simulations and observed client behavior distinct.
- **Automation.** Measure usable results, requests, duration and cost against provider and runner limits. Label estimates and simulations. Verify headroom, retries, same-day repeats without duplicate work, preservation of prior evidence and rollback.

## Act on findings

1. Treat failed acceptance criteria, regressions and missing required checks as blockers. Fix and reverify or report the concrete blocker. A follow-on cannot satisfy a failed gate.
2. Fix small, demonstrated in-scope gaps at their source on the branch. Improve the test, skill or guide when it would prevent recurrence. Reproduce the failure, rerun affected checks and repeat independent review for substantive changes. After merge, use the usual reviewed delivery path.
3. For a larger or separate evidenced gap, search open and closed issues and PRs by symptom and affected behavior. Check whether a previous fix still works. Update the canonical issue with new evidence. For a distinct gap, file one [issue](../../../.github/ISSUE_TEMPLATE/change.yml). Include reproduction steps and inputs, observed and expected results, impact, evidence links, boundaries, dependencies and verifiable acceptance criteria. Cross-link the originating issue and PR.

Respect [task authority](../../../AGENTS.md#autonomous-delivery). With read-only scope, return findings or draft issue text. Tracking a gap does not authorize implementation. Record fixes, verification and follow-on links in the existing PR or handoff. Routine decisions and speculation need no ticket or process change. No action is a valid outcome.
