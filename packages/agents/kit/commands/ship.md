---
description: Deploy the web app to Vercel production (after my approval)
---
Ask me to confirm the production deploy (Gate B) and wait for a yes. Then, from the web app's folder in `autoship.json`:
1. Commit any remaining changes and push the current branch; open a PR to main with `gh pr create --fill` and merge it with `gh pr merge --squash` only after I confirm.
2. `vercel link --yes` then `vercel env add` for NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (production) if missing.
3. `vercel deploy --prod --yes` and give me the URL.
