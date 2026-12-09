# AutoShip student project

This repo is built by AutoShip agents. Stages hand off through files:

| Stage | Command | Reads | Writes |
| --- | --- | --- | --- |
| Intake | `/intake <doc path> [targets]` | project document | `autoship/spec.json` |
| Design | `/design` | `autoship/spec.json` | `docs/HLD.md`, `docs/LLD.md`, `docs/class-diagram.md`, `docs/db-schema.sql`, `autoship.json` |
| Database | `/db` | `docs/db-schema.sql` | `supabase/migrations/*`, `supabase/seed.sql` |
| Build | `/build [feedback]` | spec, docs, `autoship.json` | app code, one commit per feature |
| QA | `/qa` | running app | `qa/qa-report.md`, `qa/qa-result.json` |
| Ship web | `/ship` | approved branch | Vercel production deploy |
| Ship mobile | `/mobile [preview\|production]` | `apps/mobile` or `.` | EAS Android/iOS builds |

Rules:
- Stop after each stage and show the operator what changed. Design and the production deploy need the operator's explicit approval.
- Never commit secrets. Supabase keys live in `.env.local` (git-ignored); service tokens live in the operator's shell, never in this repo.
- Web = Next.js + Supabase on Vercel. Android/iOS = Expo + EAS. Both = `apps/web`, `apps/mobile`, `packages/shared`.
