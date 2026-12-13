# Working on WoW Signal

## Required skills

- When a request changes intended behavior or scope, use [specify-work](.agents/skills/specify-work/SKILL.md) to shape the canonical GitHub issue.
- Before implementing an issue and again on substantive changes before handoff, use [yagni-review](.agents/skills/yagni-review/SKILL.md) to reduce scope to the smallest correct capability.
- When planning or changing behavior, tests, or build/delivery verification, use [test-hierarchy-review](.agents/skills/test-hierarchy-review/SKILL.md) to choose evidence and review it before handoff.
- When implementing an accepted issue, changing runtime behavior, tests, or build tooling, use [implement-and-verify](.agents/skills/implement-and-verify/SKILL.md) before marking work complete.
- When documentation changes or a substantive change is ready for handoff, use [docs-review](.agents/skills/docs-review/SKILL.md) on changed and affected docs.
- When a substantive change is ready for a PR or its behavior changes after review, use [review-change](.agents/skills/review-change/SKILL.md) on the current diff and record the reviewer and revision.
- Before handoff and after delivery, use [kaizen](.agents/skills/kaizen/SKILL.md) to act on demonstrated gaps and record the outcome.

## Working agreements

GitHub issues are the canonical specs for agent work. Keep intent, scope, acceptance criteria, dependencies, plans, and progress in the issue; retain review and delivery evidence in the PR. Repository docs describe the current system and the minimum context developers and agents need. Record durable working agreements here, architecture and operational guides in `docs/architecture/`, architectural decisions in `docs/decisions/`, and reusable workflows in `.agents/skills/`.

Concentrate engineering effort on the evidence and assessment that help players choose add-ons. Use Wardley Mapping as a guide to reuse established capabilities and reserve custom development for material gaps and distinctive product needs. Before introducing tooling or automation, check existing repository and platform capabilities, then maintained open-source options. Prefer configuration and small integrations when sufficient. For a nontrivial choice, record the alternatives and rationale in the issue, considering reliability, ongoing maintenance and cognitive load, licensing, cost, and security.

Prefer one independently deliverable change per issue and short-lived branch. Aim for 50–250 lines of code changed per issue and plan for roughly 500 or fewer. Treat these as sizing guides. If a change is larger, look for a coherent, independently verifiable slice first. Keep a larger batch together when splitting would make delivery or verification harder, and record why in the issue. Merge small changes to `main` frequently and pause feature merges while `main` is red.

Use [Conventional Commits](docs/architecture/delivery.md#commit-messages) for each new non-merge commit. When authorized to merge, use a merge commit to preserve the checked messages.

## Autonomous delivery

An outcome-sized goal, implementation request, or accepted backlog batch starts the normal end-to-end workflow. The owner need only specify the desired outcome and any exceptional constraints, not the procedural steps below. Unless expressly limited to planning, research, local work, or a PR, own the work through reviewed delivery and verified production. This authorizes routine issue/PR updates, implementation, tests, review, merge through required checks, and existing deployment for that scope; it is not authorization for unrelated work, new schedules, permission changes, or destructive operations.

- Inspect the current trunk, production state, relevant issues and product direction before planning. Reuse existing issues; derive observable acceptance criteria from the requested outcome, including relevant user journeys, data/evidence integrity, regression risks, and delivery. Record scope and dependencies in GitHub.
- For multi-slice goals, act as coordinator. Select or create the smallest independently deliverable issues needed to reach the outcome and delegate independent work where capacity permits. Manage dependencies, reviews, integration and delivery rather than handing a plan back to the owner. A single small change can be handled directly.
- Apply feedback received during an active goal to its acceptance criteria and work; resolve in-scope regressions and review findings before completion. Keep going through recoverable failures.

## Batch orchestration

The coordinating agent owns the outcome or batch; individual workers own one issue each.

- Select the issues needed for the authorized goal or the requested number of ready backlog issues in priority/dependency order. Resolve material product or scope questions before dispatch; work around blocked issues within the authorized batch.
- Run independent issues in separate Codex sessions or subagents with isolated branches/worktrees, subject to available concurrency. Serialize work with dependencies or conflicting changes; queue the rest. If isolation is unavailable, run issues sequentially.
- Give each worker the issue, acceptance criteria, base revision, ownership boundaries, repository instructions, and authorized handoff target. Workers follow the required skills, fix in-scope problems, and return the exact revision/diff, verification results, review disposition, and blockers.
- The coordinator tracks progress in the issues, arranges independent review, resolves integration conflicts, and advances ready work through the existing PR and CI workflow within granted authority. Do not wait for owner input on routine engineering choices. Escalate material product or architecture decisions and blockers that cannot be resolved independently; continue other issues.
- Stop taking new work when the authorized batch is exhausted or the owner says stop; tell active workers to stop as directed, preserve their work, and summarize completed, in-progress, and blocked issues with next actions. Do not expand the batch without authorization.

Use the existing Cloud checkout as the base. Create branches or external GitHub artifacts within the authority given for the task. No new orchestration service is required to follow this workflow. If the checkout can read GitHub but has no CLI write credentials, use the authenticated GitHub connector to publish the reviewed tree on its issue branch. Verify the remote tree matches the locally tested content before opening or updating the PR; never bypass the required check or request credentials merely for convenience.

### Timed backlog sprints

When the owner requests a timed sprint (for example, “Run a one-hour backlog sprint. You orchestrate.”), the duration bounds the batch. Record one absolute deadline at the start and share it and the authorized handoff target with every worker. Keep that deadline across retries and handoffs.

- Until wrap-up, refill free slots with the highest-priority ready issues that fit the remaining time, including review. Check for existing work before dispatch. Move past blockers, track distinct findings through [Kaizen](.agents/skills/kaizen/SKILL.md) and apply the same priority and scope rules to follow-ons. If no eligible work remains, finish early.
- Reserve the last five minutes (less for short runs) for verification and handoff. Stop dispatching, collect worker revisions and check results, and preserve unfinished work. At the deadline or an earlier owner stop, end the loop and report issue and PR links, verified results, pending checks, blockers and next actions. A time limit never waives a gate or extends delivery authority.

## Verification and delivery

Run `bash scripts/bootstrap` on a fresh checkout and `npm run task -- check` for fast feedback. A change is done when the acceptance criteria are exercised, applicable checks pass, and architecture, decisions, and docs reflect the changed behavior. Require independent review and the GitHub `verify` check on the current candidate before merging. The coordinator follows the [delivery runbook](docs/architecture/delivery.md) through terminal CI results, verified live revision and relevant behavior, then records evidence in the PR/issue and closes completed work. A green local check, open PR, or merge is not completion of a production goal. For an unavailable check or review, try a practical alternative, state any remaining blocker, and never count unverified work as passing.
