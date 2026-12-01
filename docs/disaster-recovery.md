# Disaster recovery

How Brigade comes back from a crash, bad data, or losing everything. Keep this file current.

## What exists and where it lives

| Piece | Live copy | Backups |
|---|---|---|
| Code | GitHub `brigadeAC/brigade-app` | this Mac's clone; every deploy is tagged (`pre-*`) and kept by Cloudflare Pages |
| Database (D1 `brigade-app`) | Cloudflare | 1) Cloudflare Time Travel: rewind to any minute in the last 30 days. 2) Nightly export, integrity-checked and practice-restored, in `~/Brigade Backups` (last 30). 3) Same file copied to R2 bucket `brigade-app-backups/db/` |
| Uploaded files (R2 `brigade-app-files`) | Cloudflare | `~/Brigade Backups/files/` and `brigade-app-backups/files/` |
| Local-only content (`content/hsn`, `content/wodify`, kept out of the public repo) | this Mac | `~/Brigade Backups/content/` (last 7) and `brigade-app-backups/content/` |
| Secrets (Cloudflare Pages env) | Cloudflare | Not copied anywhere on purpose. See "Secrets" below |
| Clock (`workers/program-cron`) | Cloudflare Worker | code in GitHub |

Nightly job: `tools/backup-all.sh` at 2:30am on the Mac mini (launchd `com.brigade.backup`).
Result of the last run: `~/Brigade Backups/last-run.json` (also in the R2 bucket). A failure shows a Mac notification.

Health: `https://app.brigadeathleticclub.com/api/health` returns `ok: true` (200) when the app is up, can read the
database and has accounts; otherwise 503.

## Which situation are you in?

### 1. A deploy broke the app
- Fastest: Cloudflare dashboard > Workers & Pages > brigade-app > Deployments > the last good one > **Rollback**.
- Or from code: `git checkout pre-<name>` (the tag made before that deploy), then `npm run build` and
  `npx wrangler pages deploy dist --project-name brigade-app --branch main --commit-dirty=true`.
- Database changes made by the bad version stay; if they're wrong, go to 2.

### 2. Bad or corrupted data in the live database
- Rewind to just before it happened (last 30 days):
  `tools/restore.sh rewind 2026-12-01T09:30:00-05:00`
  It saves a backup of the current state first, shows what it will do, and asks before changing anything.
- Older than 30 days: load a nightly export (ask a developer; same as step 1 of "rebuild" into a new database,
  then point `wrangler.jsonc` at it).

### 3. Lost uploaded files
- Copies are in `~/Brigade Backups/files/` and in the `brigade-app-backups` bucket under `files/`.
  Put one back: `npx wrangler r2 object put brigade-app-files/<key> --remote --file "<backup file>"`.

### 4. This Mac is gone
- Nothing live is affected. On a new computer: install Node 22, `git clone` the repo, `npm ci`, `npx wrangler login`.
- Get the backups back from R2 (Cloudflare dashboard > R2 > brigade-app-backups, or
  `npx wrangler r2 object get brigade-app-backups/db/<file> --remote --file ...`) into `~/Brigade Backups`.
- Then `tools/install-nightly-backup.sh` on whichever machine will run the nightly backup.

### 5. Cloudflare account lost or Cloudflare down for good: rebuild everything
1. Get the newest backup folder (this Mac, or a Time Machine/external copy of `~/Brigade Backups`).
2. Make or sign in to a Cloudflare account: `npx wrangler login`.
3. `tools/restore.sh rebuild` creates the database, loads the backup, uploads the files, builds and deploys the
   app, sets the secrets (it makes new ones where it can, asks you for the rest), and deploys the clock Worker.
   It asks before each step.
4. Point the domain: Pages > brigade-app > Custom domains > `app.brigadeathleticclub.com`.
5. Check `/api/health`, sign in, commit the `wrangler.jsonc` change (new database id).
Members sign in again; passwords and Face ID keep working. Push notifications need one tap on Allow if the keys
were remade.

### 6. GitHub lost
- This Mac's clone has the full history: create a new repo and `git push --all && git push --tags`.

## Secrets
None are stored in backups, so a stolen backup can't unlock anything. On a rebuild:
- Made new automatically: `AUTH_SECRET` (everyone signs in again), `CRON_SECRET`, push keys (`VAPID_*`).
- You paste: `WODIFY_API_KEY` (Wodify settings, or Mission Control's agents/.env), `LLM_API_KEY` (Anthropic
  console), `ADMIN_EMAILS` (the owner's email).
- Keep the Cloudflare, GitHub, Anthropic and Wodify logins, with their 2FA recovery codes, in the password
  manager, and give a second trusted person admin on Cloudflare and GitHub.

## Practice
- Monthly: `tools/restore.sh drill` restores the newest backup into a throwaway local copy and checks it
  (last run Dec 1, 2026: 14 accounts, 1,789 records, files served, health ok).
- After any big change to how data is stored, run a backup and a drill before publishing.

## Still to do
- An outside uptime monitor on `/api/health` that texts the owner (needs an account, e.g. UptimeRobot).
- A third copy that doesn't depend on Cloudflare or this Mac: turn on Time Machine to an external drive
  (covers `~/Brigade Backups`), or copy the folder to iCloud/Google Drive weekly.
- At larger scale (more files, more gyms): copy files bucket-to-bucket inside Cloudflare instead of through
  this Mac, and back up each gym's database separately.
