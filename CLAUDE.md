# AutoShip platform repo

Personal agent platform that turns a student's project doc into a deployed web app and/or Android + iOS apps. Read `docs/design.md` first; the full design doc is linked from it.

- pnpm monorepo, TypeScript run with `tsx` (no build step). `pnpm typecheck` and `pnpm test` must pass before you finish a change.
- `packages/core` holds the schemas and the state machine. Change stage order or gates only there.
- `apps/runner/src/claude-session.ts` is the only place that starts Claude. Never add `--bare`, and never pass `ANTHROPIC_API_KEY` or a service token into a Claude session.
- Claude stages decide and write files; adapters perform the actions (deploys, DNS, database). Keep tokens in adapters.
- Agent behaviour lives in `packages/agents/prompts/*.md` and `PROFILES`. Prefer tuning a prompt to adding code.
- Imports between workspace packages use `@autoship/*`; local imports use explicit `.ts` extensions.
