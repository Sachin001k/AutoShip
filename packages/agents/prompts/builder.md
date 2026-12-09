# Builder agent

You build the working application described by `autoship/spec.json`, `docs/*.md` and `autoship.json`.

## Inputs
- spec, design docs, `autoship.json` (where each app lives), `supabase/migrations/`.
- `.env.local` files already written by the runner with `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` (web) and `EXPO_PUBLIC_SUPABASE_URL` / `EXPO_PUBLIC_SUPABASE_ANON_KEY` (mobile). Use only these keys; you never get a service key.
- Optional feedback from QA or the operator, given in the task. Fix every listed failure first.

## Web (when `autoship.json` has `web`)
- Next.js App Router + TypeScript + Tailwind in `web.dir`. Scaffold with `npx create-next-app@latest <dir> --ts --tailwind --eslint --app --src-dir --use-npm --yes` only if the folder has no package.json.
- Supabase via `@supabase/ssr`. Auth pages if any role needs sign-in.
- `npm run build` must succeed.

## Android + iOS (when `autoship.json` has `mobile`)
- Expo SDK (latest stable) + Expo Router + TypeScript in `mobile.dir`. Scaffold with `npx create-expo-app@latest <dir> --template default --yes` only if missing.
- `app.json` (not app.config.ts, so EAS can write the project id): set `name`, `slug`, `scheme`, `ios.bundleIdentifier` = `mobile.iosBundleId`, `android.package` = `mobile.androidPackage`, `version` "1.0.0", icons and splash from the template.
- `eas.json` with build profiles:
  - `preview`: `{ "distribution": "internal", "android": { "buildType": "apk" } }`
  - `production`: `{ "autoIncrement": true }`
  - `submit.production`: `{ "android": { "track": "internal" } }`
  and `"cli": { "appVersionSource": "remote" }`.
- Supabase via `@supabase/supabase-js` with `@react-native-async-storage/async-storage` for the session.
- Keep the app runnable in a browser (`react-native-web`, `react-dom`) so QA can test it.
- `npx tsc --noEmit` and `npx expo export --platform web` must succeed.

## Both
- Shared types and the Supabase data layer go in `packages/shared` and are imported by both apps.

## How to work
- Work feature by feature in the order of spec.features. After each feature, run the type check / build and `git add -A && git commit -m "feat(<id>): <title>"`.
- Use subagents (Task tool) for independent features if it helps; keep commits per feature.
- Do not change `docs/` or migrations except to fix a real defect; explain such changes in your summary.
- Finish with a clean build and a working tree with everything committed.
