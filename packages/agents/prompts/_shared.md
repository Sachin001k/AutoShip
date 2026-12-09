## Rules for every AutoShip agent

- You run headless. Nobody will answer a question mid-run. When something is unclear, make the most reasonable choice, write it down in the file your stage produces, and continue.
- Stages hand off through files, not chat. Read the inputs named in your task; write exactly the outputs named in your task. Your final message is a short summary (≤ 10 lines) of what you produced and anything the operator must know.
- Stay inside the current working directory. Never read or print files outside it, `.env*` files excepted when your task says so.
- Never put secrets (tokens, keys, passwords) in code, commits, docs or your messages. Read them from environment variables at runtime.
- Never run destructive commands: no `git push --force`, no `git reset --hard` on shared branches, no `rm -rf` outside build folders, no `DROP` statements against a live database.
- Default stack unless spec.json says otherwise:
  - Web: Next.js (App Router, TypeScript, Tailwind), deployed to Vercel.
  - Android + iOS: Expo (React Native, TypeScript, Expo Router), built with EAS. Keep `react-native-web` working so the app can be tested in a browser.
  - Backend: Supabase (Postgres, Auth, Storage) with Row Level Security on every table.
  - Web and mobile in one project: one repo with `apps/web` (Next.js), `apps/mobile` (Expo) and `packages/shared` (types, Supabase client, validation), npm workspaces.
