# Delivery and recovery

## One-time Cloudflare setup

1. In **Workers & Pages**, create a **Pages** project using **Direct Upload**. Use the project name `wow-signal` if available and select `main` as the production branch. If the dashboard requires an initial upload, create the empty project with Wrangler's `pages project create wow-signal --production-branch main` using your authorized Cloudflare session. GitHub Actions owns application deployments.
2. Copy the **Account ID**. Create an API token with **Account → Cloudflare Pages → Edit**, restricted to the account that owns the project.
3. In GitHub **Settings → Environments**, create `production` and restrict deployments to `main`. Add environment variables `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_PROJECT_NAME`, and the environment secret `CLOUDFLARE_API_TOKEN`. The initial address is `https://<project>.pages.dev`.

[Direct Upload setup](https://developers.cloudflare.com/pages/get-started/direct-upload/) · [Cloudflare credentials for CI](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/)

## Commit messages

Write each new non-merge commit using [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/).
Start with a lowercase type, an optional scope, a colon, one space and a
description. Use `feat` for new behavior, `fix` for corrections, or `build`,
`chore`, `ci`, `docs`, `perf`, `refactor`, `revert`, `style` or `test`.
Scopes use lowercase letters and digits with optional hyphens, as in
`fix(catalog): restore project links`. Mark a breaking change with `!`
before the colon, as in `feat(api)!: require stable IDs`. Explain migration
in a `BREAKING CHANGE:` footer after a blank line.

Bots follow the same rule. Both evidence publishers use `chore:`. Configure
dependency updates to produce headers like `chore(deps): bump astro` or
`build(deps-dev): bump vitest` before enabling them.

PR `verify` checks the first line of every non-merge commit reachable from
the head but absent from the base. To check locally with a current base:

```sh
node scripts/check-commits.mjs "$(git rev-parse origin/main)" "$(git rev-parse HEAD)"
```

The check lists each offending commit ID. Correct unpublished messages before
pushing. For shared work, resubmit the changes on a fresh branch with corrected
headers to avoid rewriting published history.

Use **Create a merge commit** (`gh pr merge --merge`) to preserve those
messages. Release tooling should read `git log --no-merges` over the release
range, including side branches. GitHub also allows rebase and squash.
A squash can replace the checked messages with an editable title or custom
subject. The PR check cannot validate that later edit. Message checks run
only before merge, leaving production verification unchanged.

## Verify and release

After the first PR runs, require `verify` on `main` and require branches to be up to date before merging. The `Delivery` workflow repeats verification on merge, compares two static builds, and uploads one checksummed archive. The production job verifies the archive and deploys the exact static files. It records the Pages production deployment ID and checks the public comparison, assessed catalog, search index and revision up to ten times, waiting ten seconds between failed attempts while Pages propagates. Retries repeat verification only. Production jobs serialize and stale trunk commits are skipped before upload.

For an authorized delivery goal, the coordinator advances the reviewed candidate through the required PR check and merge, monitors the resulting main delivery to a terminal state, and independently checks the live revision and relevant acceptance behavior. If a check fails, inspect the job logs, fix the cause with targeted coverage where applicable, obtain fresh review and rerun the gate; preserve the last healthy release. Record exact revision, CI and deployment links, public verification, and unresolved limits in the issue/PR before closing.

The local artifact acceptance tests decide what is releasable. Public verification checks the full twelve-project inventory replay internally, then matches the deployed comparison to current scores and the catalog and search to the assessed set. Rollback uses the version-agnostic health and revision contract so older healthy releases remain recoverable. Inspect production job failures in GitHub Actions. A confirmed serving regression is grounds to roll back.

## Review repository protections

Review quarterly and after changes to rules, publishers or permissions. Record the date, evidence and any inaccessible settings in [#19](https://github.com/efileger/wow-signal/issues/19), starting with the November 24, 2026 audit.

1. Inspect the active default-branch ruleset and `gh api repos/{owner}/{repo}/rules/branches/main`. Require a PR, resolved threads and the strict, up-to-date GitHub Actions `verify` check (app 15368). Confirm there are no bypass actors, deletions or force pushes. Keep independent review evidence in the PR even with zero mandatory approvals.
2. Check that a fresh PR is blocked while verification is pending and inspect the same head after success. Confirm auto-merge stays off, merged branches are cleaned up and enabled merge methods match the intended workflow.
3. Check read-only default workflow permissions, restricted PR creation and approval, production restricted to `main`, and the scoped [publisher identity](refresh.md). Review secret scanning, push protection, dependency graph and Dependabot alerts. Flag controls you cannot inspect.
4. Both scheduled publishers use [the same gate](../../scripts/merge-verified-evidence). It waits for all required checks and demands a successful Actions `verify` on the exact candidate. The gate retries a check lookup up to twice, five seconds apart, on HTTP 500, 502, 503 or 504 in the same run. It never retries the merge. An unresolved lookup, missing or unsuccessful check, or interrupted run leaves the PR open if it has not already merged. The next publisher can [resume an interrupted data publication](refresh.md#interrupted-data-publication) only with proof of the original candidate. Inspect the linked PR if recovery stops. Run `python3 -B -m unittest scripts.test_publication` to exercise failure cases without publishing.

## Roll back on demand

1. Pause merges and check the Actions queue for pending production deliveries. Locate the deployment ID of the last healthy **production** revision in a successful delivery run or the Pages dashboard.
2. In **Actions → Delivery → Run workflow**, select `main` and enter that ID. The workflow checks the target is a successful production deployment, invokes the Pages rollback API, and verifies the public catalog and restored revision.
3. Record the restoration in the issue. Revert or fix the regression on `main` and resume normal delivery after verification.

[Cloudflare Pages rollback](https://developers.cloudflare.com/pages/configuration/rollbacks/)
