# AutoShip — design notes

Source of truth: the design doc **"AutoShip — Personal Agent Platform: Feasibility & Design"** (Claude Docs, https://claude.ai/artifact/DVTZnKNdwBo8K9GDqbrR7s). This file records what the code implements and where it differs from that doc.

## Decisions taken during the build (2026-12-09)

| Decision | Why |
| --- | --- |
| **Student projects can target `web`, `android`, `ios` in any mix** (the doc listed native mobile apps as out of scope for v1). | Operator requirement. |
| Mobile stack: **Expo (React Native) + EAS Build/Submit**. Web + mobile share one Supabase backend and a `packages/shared` folder. | One TypeScript codebase for both stores; EAS builds iOS in the cloud, so the runner needs no Mac-only tooling beyond what it already has. |
| New **MOBILE** stage after SHIP/DOMAIN; DOMAIN runs only for web with a domain; MOBILE only with a mobile target. | Stages that do not apply are skipped by the state machine, not run as no-ops. |
| QA tests the Expo app through react-native-web with Playwright; native-only behaviour is reported as `skipped`. | Keeps QA automatic on the runner; you still check native features on a device. |
| `ClaudeSession` uses the headless CLI (`claude -p --output-format stream-json`) rather than the Agent SDK. | Same plan-login billing, verifiable flags, and the doc allows either. It is still the single place Claude is started. |
| Sessions run with `--permission-mode dontAsk` + an explicit `--allowedTools` list per agent; `ANTHROPIC_API_KEY` and all service tokens are stripped from the child env. | Doc § Credentials: least privilege, plan login only. |
| Phase 1 stores jobs as JSON files under `~/AutoShipProjects/<slug>/.autoship/jobs/` and secrets in `~/.autoship/secrets.json` (600). | Phase 2 swaps these for Supabase tables and Vault behind the same `JobStore` / `SecretStore` interfaces. |
| Student projects live outside this repo (`~/AutoShipProjects`). | So this repo's CLAUDE.md never loads into a student's session. |

## Pipeline as implemented

| # | Stage | Done by | Output |
| --- | --- | --- | --- |
| 1 | INTAKE | Intake agent | `intake/spec.json` (validated with `SpecSchema`) |
| 2 | WORKSPACE | GitAdapter | repo created/cloned, branch `autoship/<job>`, spec + agent kit committed |
| 3 | DESIGN | Architect agent | `docs/HLD.md`, `LLD.md`, `class-diagram.md`, `db-schema.sql`, `autoship.json` (validated with `ManifestSchema`) |
| — | Gate A | you | approve / changes (feedback goes back to DESIGN) |
| 4 | DATABASE | Database agent → SupabaseAdapter | migrations + seed written by Claude; project created, `db push` applied by code; `.env.local` with URL + anon key |
| 5 | BUILD | Builder agent | app code, commit per feature |
| 6 | QA | QA agent | `qa/qa-report.md`, `qa/qa-result.json`; failures → BUILD, max 3 rounds |
| — | Gate B | you | approve / changes (feedback goes back to BUILD) |
| 7 | SHIP | GitAdapter, VercelAdapter | PR squash-merged to main; web: Vercel production deploy with env vars |
| 8 | DOMAIN | VercelAdapter, DnsProvider | apex A + www CNAME from Vercel's recommendation, written at Hostinger/GoDaddy or printed; waits for verification |
| 9 | MOBILE | EasAdapter | EAS project, production builds (Android `.aab`, iOS `.ipa`), optional submit to Play internal / TestFlight |
| 10 | REPORT | code | `REPORT.md` |

Any Claude stage can end in `PAUSED_LIMIT`; the runner waits for the reset time and resumes the same session id. Any stage can end in `FAILED`; `autoship retry` re-runs it.

## Code map

| Path | What |
| --- | --- |
| `packages/core` | Zod schemas (`JobInput`, `Spec`, `Manifest`, `QaResult`), job/stage types, state machine |
| `packages/agents` | `prompts/*.md`, `PROFILES` (allowed tools + required outputs), kit installer |
| `apps/runner/src/claude-session.ts` | the only code that starts Claude |
| `apps/runner/src/orchestrator.ts` | state machine driver, gates, pause/resume, failure handling |
| `apps/runner/src/stages/` | one `StageExecutor` per stage |
| `apps/runner/src/adapters/` | git/gh, Supabase, Vercel, EAS, DNS providers |

## Still open (from the design doc)

- Runner machine: laptop or always-on box.
- Should Vercel preview deploys / EAS preview builds run automatically before Gate B? (Today: manual command in the README.)
- Phase 2 is built as a **local** panel (`apps/web`, decided 2026-12-15): it reads the runner's job files and starts the runner CLI for every action; a per-project lock (`runner.pid`) keeps the panel and the terminal from driving one job twice. A Supabase-backed version (approve from anywhere) and the phone app (Phase 4) remain later work.
