#!/usr/bin/env bash
# Nightly backup of nikosoko.com's data. Run by the systemd timer ops/systemd/nikosoko-backup.timer (as root), or by
# hand: bash scripts/backup.sh. See docs/backups.md.
#
# What it copies into BACKUP_DIR (default /var/backups/nikosoko, readable by root only):
#   db/database.<UTC time>.sqlite.gz  the SQLite database, checked before it is kept; the last KEEP_DAYS days are kept
#   files/uploads/                    public pictures (added to, never pruned, so a file deleted by mistake stays here)
#   files/private_uploads/            ID scans (same)
#   files/token_secret                the key that signs sign-in tokens, so people stay signed in after a restore
#   last-success                      the time of the last good run
# If OFFSITE_REMOTE is set (an rclone remote such as nikosoko-crypt:backups), the folder is then copied there too.
#
# The app writes database.sqlite by writing a new file and renaming it over the old one, so a plain copy is always a
# whole database, never half of one. Nothing here stops or changes the app.
set -euo pipefail

APP_DIR="${APP_DIR:-/home/sysadmin/htdocs/nikosoko.com}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/nikosoko}"
KEEP_DAYS="${KEEP_DAYS:-14}"
OFFSITE_REMOTE="${OFFSITE_REMOTE:-}"
PING_URL="${PING_URL:-}"

say()  { echo "backup: $*"; }
fail() { echo "backup: FAILED: $*" >&2; exit 1; }

umask 077
exec 9>"${TMPDIR:-/tmp}/nikosoko-backup.lock"
flock -n 9 || fail "another backup is still running"

[ -f "$APP_DIR/database.sqlite" ] || fail "no database at $APP_DIR/database.sqlite"
mkdir -p "$BACKUP_DIR/db" "$BACKUP_DIR/files"
chmod 700 "$BACKUP_DIR"

stamp="$(date -u +%Y%m%d-%H%M%S)"
tmp="$BACKUP_DIR/db/.database.$stamp.sqlite"
trap 'rm -f "$tmp" "$tmp.gz"' EXIT

cp "$APP_DIR/database.sqlite" "$tmp"

# Check the copy is a readable, whole SQLite database before keeping it.
if command -v sqlite3 >/dev/null 2>&1; then
  result="$(sqlite3 "file:$tmp?mode=ro" 'PRAGMA integrity_check;' 2>&1 | head -n 1)" || true
elif command -v python3 >/dev/null 2>&1; then
  result="$(python3 -c 'import sqlite3,sys; c=sqlite3.connect("file:"+sys.argv[1]+"?mode=ro", uri=True); print(c.execute("PRAGMA integrity_check").fetchone()[0])' "$tmp" 2>&1 | tail -n 1)" || true
else
  result="$(head -c 15 "$tmp")"; [ "$result" = "SQLite format 3" ] && result=ok
fi
[ "$result" = "ok" ] || fail "the copy of the database did not pass its check ($result); no copy was kept"

gzip -9 "$tmp"
mv "$tmp.gz" "$BACKUP_DIR/db/database.$stamp.sqlite.gz"
say "database saved as db/database.$stamp.sqlite.gz ($(du -h "$BACKUP_DIR/db/database.$stamp.sqlite.gz" | cut -f1))"

# Keep the last KEEP_DAYS days, but never delete the newest 3 copies whatever their age.
find "$BACKUP_DIR/db" -maxdepth 1 -name 'database.*.sqlite.gz' | sort | head -n -3 | while read -r f; do
  [ -n "$(find "$f" -mtime +"$KEEP_DAYS")" ] && rm -f -- "$f"
done

copy_dir() { # copy_dir NAME: add new and changed files from APP_DIR/NAME, delete nothing
  local src="$APP_DIR/$1"
  [ -d "$src" ] || return 0
  if command -v rsync >/dev/null 2>&1; then
    rsync -a "$src/" "$BACKUP_DIR/files/$1/"
  else
    mkdir -p "$BACKUP_DIR/files/$1"
    cp -a --update "$src/." "$BACKUP_DIR/files/$1/"
  fi
  say "$1 copied ($(find "$BACKUP_DIR/files/$1" -type f | wc -l) files)"
}
copy_dir uploads
copy_dir private_uploads
[ -f "$APP_DIR/.token_secret" ] && cp -p "$APP_DIR/.token_secret" "$BACKUP_DIR/files/token_secret"

date -u +%Y-%m-%dT%H:%M:%SZ > "$BACKUP_DIR/last-success"

if [ -n "$OFFSITE_REMOTE" ]; then
  command -v rclone >/dev/null 2>&1 || fail "OFFSITE_REMOTE is set but rclone is not installed; the copy on this server is fine"
  rclone copy "$BACKUP_DIR" "$OFFSITE_REMOTE" --exclude '.*' || fail "copying to $OFFSITE_REMOTE failed; the copy on this server is fine"
  say "copied to $OFFSITE_REMOTE"
fi

[ -n "$PING_URL" ] && { curl -fsS -m 10 --retry 3 -o /dev/null "$PING_URL" || say "could not reach PING_URL (the backup itself is fine)"; }
say "done"
