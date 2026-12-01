#!/bin/bash
# Runs tools/backup-all.sh every night at 2:30am on this Mac (catches up after sleep).
# Log: ~/Brigade Backups/backup.log   Result: ~/Brigade Backups/last-run.json
# Remove: launchctl unload ~/Library/LaunchAgents/com.brigade.backup.plist && rm that file
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${BRIGADE_BACKUP_DIR:-$HOME/Brigade Backups}"
PLIST="$HOME/Library/LaunchAgents/com.brigade.backup.plist"
mkdir -p "$DEST" "$(dirname "$PLIST")"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.brigade.backup</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$REPO/tools/backup-all.sh</string></array>
  <key>WorkingDirectory</key><string>$REPO</string>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>2</integer><key>Minute</key><integer>30</integer></dict>
  <key>StandardOutPath</key><string>$DEST/backup.log</string>
  <key>StandardErrorPath</key><string>$DEST/backup.log</string>
  <key>EnvironmentVariables</key><dict><key>HOME</key><string>$HOME</string></dict>
</dict></plist>
PL
launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"
echo "Nightly backup installed (2:30am). Log: $DEST/backup.log"
