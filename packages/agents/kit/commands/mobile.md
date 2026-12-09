---
description: Build Android and iOS apps with EAS
argument-hint: [preview|production] [android|ios|all]
---
From the mobile folder in `autoship.json` (default `apps/mobile`), with profile = first argument of "$ARGUMENTS" (default preview) and platform = second (default all):
1. Check `npx eas-cli whoami` works (needs EXPO_TOKEN or `eas login`). If not, stop and tell me.
2. `npx eas-cli init --non-interactive --force` if app.json has no `extra.eas.projectId`.
3. `npx eas-cli env:create` the EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY for the profile's environment if missing.
4. `npx eas-cli build --profile <profile> --platform <platform> --non-interactive --no-wait --json`.
5. Give me the build page links. For production, ask before `npx eas-cli submit --latest`.
