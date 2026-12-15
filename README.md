# WoW Signal

WoW Signal helps World of Warcraft Forever players assess and compare add-ons using evidence beyond downloads and popularity. Compare add-ons by task and inspect the README evidence behind each documented fit score. The separate bag comparison provides reviewed estimates, compatibility declarations and explicit uncertainty.

See the [product direction](docs/product/vision.md) for what WoW Signal aims to measure, the first release and the next self-maintaining catalog milestone.

## Develop in Codex Cloud

From the repository root, run:

```sh
bash scripts/bootstrap
npm run task -- dev -- --host 0.0.0.0 --port 4321
npm run task -- check
npm run task -- verify
```

If Astro starts in the background, use `npm run dev -- status` or `npm run dev -- stop`. Use the pinned Linux toolchain in [the architecture notes](docs/architecture/README.md). Run setup again when the lockfiles or tool pins change. Use [AGENTS.md](AGENTS.md) for the issue and review workflow, and [the delivery runbook](docs/architecture/delivery.md) for Cloudflare setup and recovery.

To collect the first add-on evidence snapshot without building or deploying the site, see [manual evidence collection](docs/architecture/README.md#collect-evidence-manually).

To replay the accepted first assessment with saved evidence and manual observations, see [assessment replay](docs/architecture/README.md#generate-a-replayable-assessment).
