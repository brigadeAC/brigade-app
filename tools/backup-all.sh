#!/bin/bash
# Full backup of everything that is not in GitHub:
#   1. the live database (exported, integrity-checked, practice-restored)  -> tools/backup-db.sh
#   2. uploaded files (photos, PDFs, chat media) from the R2 bucket
#   3. local-only content folders that are kept out of the public repo
#   4. a second copy of all of it in a separate R2 bucket, so losing this Mac loses nothing
# Usage: tools/backup-all.sh [--full]   (--full re-copies every file to the second bucket; runs nightly from launchd; see tools/install-nightly-backup.sh)
# Folder: $BRIGADE_BACKUP_DIR or ~/Brigade Backups. Contains member data: keep it private, never commit it.
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
cd "$(dirname "$0")/.."
DEST="${BRIGADE_BACKUP_DIR:-$HOME/Brigade Backups}"
LIVE_BUCKET="brigade-app-files"
COPY_BUCKET="${BRIGADE_BACKUP_BUCKET:-brigade-app-backups}"
STAMP="$(date +%Y-%m-%d-%H%M)"
umask 077
mkdir -p "$DEST/files" "$DEST/content"
W() { npx --yes wrangler "$@"; }

fail() {
  echo "BACKUP FAILED: $*"
  printf '{"ok":false,"at":"%s","error":"%s"}\n' "$(date -u +%FT%TZ)" "$*" > "$DEST/last-run.json"
  osascript -e "display notification \"$*\" with title \"Brigade backup failed\"" >/dev/null 2>&1 || true
  exit 1
}
trap 'fail "stopped at line $LINENO"' ERR

# 1. Database
tools/backup-db.sh "$DEST" || fail "database export"
DB="$(ls -1t "$DEST"/brigade-*.sql.gz | head -1)"

# 2. Uploaded files. Every file the app stores is referenced in the database as /api/files/<key>
#    or as a chat attachment "key", so the keys come from the export; files already saved are skipped.
TOTAL=0; NEW=0; MISSING=0; NEWLIST="$(mktemp)"
while read -r key; do
  [ -n "$key" ] || continue
  TOTAL=$((TOTAL + 1))
  out="$DEST/files/$key"
  [ -s "$out" ] && continue
  mkdir -p "$(dirname "$out")"
  if W r2 object get "$LIVE_BUCKET/$key" --remote --file "$out" >/dev/null 2>&1 && [ -s "$out" ]; then
    NEW=$((NEW + 1)); echo "$key" >> "$NEWLIST"
  else
    rm -f "$out"; MISSING=$((MISSING + 1))
  fi
done < <(gzip -dc "$DB" | grep -oE '(/api/files/|"key"[: \\"]{1,6})(uploads|chat)/[A-Za-z0-9._/-]+\.[A-Za-z0-9]{1,8}' \
          | sed -E 's#^.*(uploads|chat)/#\1/#' | sort -u)

# 3. Local-only content (gitignored because the repo is public)
CONTENT=""
DIRS=(); for d in content/hsn content/wodify; do [ -d "$d" ] && DIRS+=("$d"); done
if [ ${#DIRS[@]} -gt 0 ]; then
  CONTENT="$DEST/content/content-$STAMP.tar.gz"
  tar -czf "$CONTENT" "${DIRS[@]}"
  ls -1t "$DEST"/content/content-*.tar.gz | tail -n +8 | while read -r f; do rm -f "$f"; done
fi

# 4. Second copy in its own bucket (created the first time)
W r2 bucket create "$COPY_BUCKET" >/dev/null 2>&1 || true
W r2 object put "$COPY_BUCKET/db/$(basename "$DB")" --remote --file "$DB" >/dev/null 2>&1 || fail "copy database to $COPY_BUCKET"
[ -n "$CONTENT" ] && { W r2 object put "$COPY_BUCKET/content/$(basename "$CONTENT")" --remote --file "$CONTENT" >/dev/null 2>&1 || fail "copy content to $COPY_BUCKET"; }
# Every local file not yet recorded as copied goes up (so a new bucket or a new machine catches up).
# On the 1st of the month, or with --full, everything is copied again to repair anything removed there.
COPIED="$DEST/.copied-$COPY_BUCKET.txt"; touch "$COPIED"
if [ "${1:-}" = "--full" ] || [ "$(date +%d)" = "01" ]; then : > "$COPIED"; fi
UPLOADED=0
while read -r f; do
  key="${f#"$DEST/files/"}"
  grep -qxF "$key" "$COPIED" && continue
  W r2 object put "$COPY_BUCKET/files/$key" --remote --file "$f" >/dev/null 2>&1 || fail "copy $key to $COPY_BUCKET"
  echo "$key" >> "$COPIED"; UPLOADED=$((UPLOADED + 1))
done < <(find "$DEST/files" -type f)
rm -f "$NEWLIST"

SUMMARY="{\"ok\":true,\"at\":\"$(date -u +%FT%TZ)\",\"database\":\"$(basename "$DB")\",\"files\":$TOTAL,\"new_files\":$NEW,\"missing_files\":$MISSING,\"copied_files\":$UPLOADED,\"content\":\"$(basename "${CONTENT:-none}")\",\"copy_bucket\":\"$COPY_BUCKET\"}"
echo "$SUMMARY" > "$DEST/last-run.json"
W r2 object put "$COPY_BUCKET/last-run.json" --remote --file "$DEST/last-run.json" >/dev/null 2>&1 || true
echo "Backup done: $SUMMARY"
