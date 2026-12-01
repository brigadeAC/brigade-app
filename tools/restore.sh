#!/bin/bash
# Bring Brigade back. See docs/disaster-recovery.md for which one to use.
#
#   tools/restore.sh drill   [backup.sql.gz]   Practice: restore a backup into a throwaway local copy,
#                                              check it, and start it at http://localhost:8788 to click through.
#                                              Touches nothing live. Run it monthly.
#   tools/restore.sh rewind  <time>            Bad data or a bad change hit the LIVE database: rewind it to a
#                                              moment in the last 30 days (Cloudflare Time Travel), e.g.
#                                              "2026-12-01T09:30:00-05:00". Saves a backup first and asks to confirm.
#   tools/restore.sh rebuild [backup.sql.gz]   Total loss: rebuild the whole app in whatever Cloudflare account
#                                              wrangler is signed in to (a new one is fine), from GitHub code
#                                              plus the backups. Asks before each step.
#
# Backups default to $BRIGADE_BACKUP_DIR or ~/Brigade Backups (the newest one is used). If this Mac is gone,
# download the folder from the "brigade-app-backups" R2 bucket first (docs/disaster-recovery.md).
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
cd "$(dirname "$0")/.."
DEST="${BRIGADE_BACKUP_DIR:-$HOME/Brigade Backups}"
DBNAME="brigade-app"; BUCKET="brigade-app-files"; PROJECT="brigade-app"
W() { npx --yes wrangler "$@"; }
ask() { read -r -p "$1 [y/N] " a; [ "$a" = "y" ] || [ "$a" = "Y" ]; }
newest() { ls -1t "$DEST"/brigade-*.sql.gz 2>/dev/null | head -1; }
pick() { local f="${1:-$(newest)}"; [ -f "$f" ] || { echo "No backup found (looked in $DEST)."; exit 1; }; echo "$f"; }

mode="${1:-}"; shift || true
case "$mode" in

drill)
  BK="$(pick "${1:-}")"
  TMP="$(mktemp -d)"
  echo "Practice restore of $(basename "$BK") into $TMP (nothing live is touched)"
  gzip -dc "$BK" > "$TMP/db.sql"
  W d1 execute "$DBNAME" --local --persist-to "$TMP/state" --file "$TMP/db.sql" >"$TMP/log" 2>&1 || { tail -20 "$TMP/log"; exit 1; }
  n() { W d1 execute "$DBNAME" --local --persist-to "$TMP/state" --json --command "$1" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(Object.values(r[0].results[0])[0])})'; }
  USERS=$(n "SELECT COUNT(*) FROM users"); ROWS=$(n "SELECT COUNT(*) FROM entities")
  echo "Restored: $USERS accounts, $ROWS records"
  [ "$USERS" -gt 0 ] && [ "$ROWS" -gt 0 ] || { echo "DRILL FAILED: restored database is empty"; exit 1; }
  FILES=0
  if [ -d "$DEST/files" ]; then
    while read -r f; do
      key="${f#"$DEST/files/"}"
      W r2 object put "$BUCKET/$key" --local --persist-to "$TMP/state" --file "$f" >/dev/null 2>&1 && FILES=$((FILES + 1))
    done < <(find "$DEST/files" -type f)
  fi
  echo "Restored $FILES uploaded files"
  [ -d dist ] || npm run build >/dev/null
  printf 'AUTH_SECRET=%s\n' "$(openssl rand -hex 32)" > "$TMP/.dev.vars"
  cp "$TMP/.dev.vars" .dev.vars.drill
  echo "DRILL PASSED. To click through the restored copy (Ctrl-C to stop):"
  echo "  npx wrangler pages dev dist --port 8788 --persist-to \"$TMP/state\" --env-file .dev.vars.drill"
  echo "Then open http://localhost:8788/api/health  (sign-ins need real passwords; sessions don't carry over)."
  ;;

rewind)
  WHEN="${1:-}"; [ -n "$WHEN" ] || { echo "Usage: tools/restore.sh rewind <time>, e.g. 2026-12-01T09:30:00-05:00"; exit 1; }
  echo "This rewinds the LIVE database to $WHEN. Everything written after that is undone."
  echo "Saving a backup of the current state first..."
  tools/backup-db.sh "$DEST"
  W d1 time-travel info "$DBNAME" --timestamp="$WHEN"
  ask "Rewind the live database to $WHEN now?" || { echo "Stopped. Nothing changed."; exit 0; }
  W d1 time-travel restore "$DBNAME" --timestamp="$WHEN"
  echo "Rewound. Check https://app.brigadeathleticclub.com/api/health"
  ;;

rebuild)
  BK="$(pick "${1:-}")"
  echo "Rebuilding Brigade from GitHub code + $(basename "$BK")"
  W whoami
  ask "Is that the Cloudflare account to rebuild in?" || exit 0

  # 1. Database
  if W d1 info "$DBNAME" >/dev/null 2>&1; then
    echo "A database named $DBNAME already exists in this account."
    ask "Use it? (only if it is empty or you mean to overwrite it)" || exit 0
  else
    ask "Create database $DBNAME?" && W d1 create "$DBNAME"
  fi
  ID="$(W d1 info "$DBNAME" --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).uuid))')"
  if ! grep -q "\"database_id\": \"$ID\"" wrangler.jsonc; then
    sed -i '' -E "s/\"database_id\": \"[^\"]+\"/\"database_id\": \"$ID\"/" wrangler.jsonc
    echo "wrangler.jsonc now points at database $ID (commit this change)."
  fi
  if ask "Load the backup into $DBNAME?"; then
    TMP="$(mktemp -d)"; gzip -dc "$BK" > "$TMP/db.sql"
    W d1 execute "$DBNAME" --remote --file "$TMP/db.sql" --yes
  fi

  # 2. Uploaded files
  W r2 bucket create "$BUCKET" >/dev/null 2>&1 || true
  if [ -d "$DEST/files" ] && ask "Upload the backed-up files to $BUCKET?"; then
    find "$DEST/files" -type f | while read -r f; do
      W r2 object put "$BUCKET/${f#"$DEST/files/"}" --remote --file "$f" >/dev/null && printf '.'
    done; echo
  fi

  # 3. The app
  npm ci && npm run build
  W pages project list 2>/dev/null | grep -q " $PROJECT " || W pages project create "$PROJECT" --production-branch main
  W pages deploy dist --project-name "$PROJECT" --branch main --commit-dirty=true

  # 4. Secrets. The ones the app can make itself are generated; the rest you paste when asked.
  echo "Secrets: values never shown. Press Enter to skip one you don't have yet."
  printf '%s' "$(openssl rand -hex 32)" | W pages secret put AUTH_SECRET --project-name "$PROJECT"
  CRON="$(openssl rand -hex 24)"
  printf '%s' "$CRON" | W pages secret put CRON_SECRET --project-name "$PROJECT"
  if ask "Make new push-notification keys? (members tap Allow again once)"; then
    KEYS="$(npx --yes web-push generate-vapid-keys --json)"
    node -e 'console.log(JSON.parse(process.argv[1]).publicKey)' "$KEYS" | tr -d '\n' | W pages secret put VAPID_PUBLIC_KEY --project-name "$PROJECT"
    node -e 'console.log(JSON.parse(process.argv[1]).privateKey)' "$KEYS" | tr -d '\n' | W pages secret put VAPID_PRIVATE_KEY --project-name "$PROJECT"
  fi
  for S in ADMIN_EMAILS WODIFY_API_KEY LLM_API_KEY; do
    if ask "Set $S now?"; then W pages secret put "$S" --project-name "$PROJECT"; fi
  done

  # 5. The clock (program messages, renewals, Wodify sync)
  (cd workers/program-cron && printf '%s' "$CRON" | W secret put CRON_SECRET --config wrangler.toml && W deploy --config wrangler.toml)

  W pages deploy dist --project-name "$PROJECT" --branch main --commit-dirty=true
  echo
  echo "Rebuilt. Last steps (Cloudflare dashboard):"
  echo "  1. Pages > $PROJECT > Custom domains > add app.brigadeathleticclub.com (moves DNS if the domain is in this account)."
  echo "  2. Open https://$PROJECT.pages.dev/api/health  -> should say ok: true"
  echo "  3. Everyone signs in again (passwords and Face ID still work; sessions don't carry over)."
  echo "  4. Turn the nightly backup back on: tools/install-nightly-backup.sh"
  ;;

*)
  sed -n '2,16p' "$0"; exit 1 ;;
esac
