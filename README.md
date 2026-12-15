# AutoShip

A personal agent platform: give it a student's project document and it designs, builds and tests the project, then ships it as a **website on a custom domain**, an **Android app** and/or an **iOS app**. It pauses for your approval after the design and before release.

The pipeline runs on your machine with your own Claude Code login. No Anthropic API key is used; `claude -p` draws from your Claude plan. That is why this is for your use only (see `docs/design.md` § Feasibility).

```
doc ─► INTAKE ─► WORKSPACE ─► DESIGN ─► [Gate A] ─► DATABASE ─► BUILD ⇄ QA ─► [Gate B] ─► SHIP ─► DOMAIN ─► MOBILE ─► REPORT
       Claude    git/gh       Claude     you         Claude +     Claude  Claude   you       git +    Vercel +   EAS     summary
                                                    Supabase CLI                             Vercel   registrar  Android/iOS
```

## What's built

| Phase | Status | What |
| --- | --- | --- |
| 0. Agent kit | ✅ | `packages/agents`: 5 agent prompts + `.claude/` subagents and slash commands (`/intake /design /db /build /qa /ship /mobile`) |
| 1. Runner CLI | ✅ | `apps/runner`: orchestrator, `ClaudeSession`, Git / Supabase / Vercel / EAS / DNS adapters, terminal gates, usage-limit pause + resume |
| 3. Domain + hardening | ✅ in runner | Hostinger + GoDaddy DNS, log redaction, retry; manual-DNS fallback |
| 2. Web panel (local) | ✅ | `apps/web`: `pnpm dev` → http://localhost:3000 — new job + upload, live log, gates, retry/cancel, setup check |
| 2b. Supabase-backed panel | later | jobs in Supabase so the panel works away from your Mac |
| 4. Mobile control app | later | `apps/mobile` to approve from your phone |

## Setup (once)

```bash
pnpm install                  # pnpm only: npm refuses to run in this repo (devEngines)
cp .env.example .env          # fill in the tokens your targets need
pnpm autoship doctor          # shows which logins/tokens are missing
```

Tokens can go in the repo-root `.env` (git-ignored), your shell environment (wins over `.env`), or `pnpm autoship secret set <NAME>` (stored in `~/.autoship/secrets.json`).

| Needed for | What to do |
| --- | --- |
| Everything | `claude` signed in with your plan (`claude auth status`). Do **not** rely on `ANTHROPIC_API_KEY`: the runner strips it. |
| GitHub | `gh auth login` |
| Database | `pnpm autoship secret set SUPABASE_ACCESS_TOKEN` and `SUPABASE_ORG_ID` (optional `SUPABASE_REGION`, default `ap-south-1`) |
| Web | `pnpm autoship secret set VERCEL_TOKEN` (optional `VERCEL_TEAM_ID`) |
| Android + iOS builds | An [Expo](https://expo.dev) account → access token → `pnpm autoship secret set EXPO_TOKEN` |
| iOS | Apple Developer Program membership. Create an App Store Connect API key (Users and Access → Integrations), then set `EXPO_ASC_API_KEY_PATH` (the .p8 file), `EXPO_ASC_KEY_ID`, `EXPO_ASC_ISSUER_ID`, `EXPO_APPLE_TEAM_ID`. EAS then creates certificates and profiles itself. |
| Play Store upload (`--submit`) | Google Play Console account + a service account JSON key → `GOOGLE_SERVICE_ACCOUNT_KEY_PATH`. The very first Android upload of a new app must be done by hand in Play Console (Google's rule); later ones are automatic. |
| TestFlight upload (`--submit`) | Create the app once in App Store Connect and put its id in the project's `eas.json` → `submit.production.ios.ascAppId`. |
| Domains | `HOSTINGER_API_TOKEN`, or `GODADDY_API_KEY` + `GODADDY_API_SECRET`. Without them the runner prints the exact records for you to add. |

Secrets never enter a student repo, a Claude prompt or a log: the runner strips them from every Claude session and masks them in logs.

## Use the panel

```bash
pnpm dev                      # http://localhost:3000
```

- **Jobs**: start a job (student, repo, document, Website/Android/iOS), follow the live log, approve or request changes at both gates, retry or cancel.
- **Setup**: the same checks as `pnpm autoship doctor`.

The panel starts the same runner CLI described below, so you can mix the panel and the terminal; a lock stops two runners from working on one project. It only answers on this Mac. To open it from your phone on the same Wi-Fi, set `PANEL_PASSWORD` in `.env` and run `pnpm dev:lan`, then open `http://<your-mac's-ip>:3000`.

Keep the Mac awake while a job runs: the runner works on your machine.

## Run a project from the terminal

```bash
# Website only
pnpm autoship run --doc ~/Downloads/priya-project.pdf --student "Priya Sharma" \
  --repo myaccount/priya-library --domain priyalibrary.in --registrar hostinger

# Website + Android + iOS, uploaded to Play internal testing and TestFlight
pnpm autoship run --doc ./brief.docx --student "Arjun Rao" --repo myaccount/arjun-app \
  --targets web,android,ios --submit

# Mobile only
pnpm autoship run --doc ./brief.md --student "Neha" --repo myaccount/neha-app --targets android,ios
```

The terminal asks for your decision at both gates (`[a]pprove · [c]hanges · [l]ater`). Choose *later* or close the terminal, and the job waits:

```bash
pnpm autoship status                       # all jobs
pnpm autoship approve priya-sharma         # approve the current gate and continue
pnpm autoship changes priya-sharma "use a blue theme, add a returns page"
pnpm autoship resume priya-sharma          # continue after a pause
pnpm autoship retry priya-sharma           # re-run the stage that failed
```

Each student gets `~/AutoShipProjects/<slug>/` containing `intake/` (doc + `spec.json`), `repo/` (the clone), `.autoship/job.log` and `REPORT.md`.

### How Android and iOS work

- Mobile apps are **Expo (React Native)**. With web + mobile, the repo holds `apps/web` (Next.js), `apps/mobile` (Expo) and `packages/shared`, all on one Supabase backend.
- QA runs the Expo app in a browser (react-native-web) with Playwright. Native-only features are marked *skipped* in the QA report for you to check on a device.
- After Gate B, the MOBILE stage runs EAS cloud builds: Android `.aab` and iOS `.ipa`. No Xcode or Android Studio is needed on your machine. With `--submit` the builds go to Play Console (internal track) and TestFlight.
- To try an app on your phone before release: `cd ~/AutoShipProjects/<slug>/repo/apps/mobile && npx eas-cli build --profile preview --platform android` gives you an installable APK link.

## Phase 0 only (no runner)

```bash
pnpm autoship kit /path/to/student-repo
```

Then open that repo in VS Code and use `/intake`, `/design`, `/db`, `/build`, `/qa`, `/ship`, `/mobile`.

## Development

```bash
pnpm typecheck
pnpm test                                    # orchestrator, state machine, safety checks (no network)
pnpm exec tsx apps/runner/scripts/smoke-intake.ts ./some-doc.md   # one real Claude call
```

The agent prompts live in `packages/agents/prompts/*.md` and are read fresh on every run, so you can tune an agent without touching code.
