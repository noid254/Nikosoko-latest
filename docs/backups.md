# Nightly backups of nikosoko.com

Every night at 02:30 Nairobi time a systemd timer runs `scripts/backup.sh` as root. It copies, into
`/var/backups/nikosoko` (readable by root only):

- **The database**: `db/database.<UTC time>.sqlite.gz`, checked with `PRAGMA integrity_check` before it is kept. The last
  14 days are kept, and never fewer than the newest 3 copies.
- **Uploads**: `files/uploads/` (pictures) and `files/private_uploads/` (ID scans). New and changed files are added;
  nothing is pruned, so a file deleted by mistake can still be found here.
- **The token key**: `files/token_secret`, so people stay signed in after a restore.

It does not stop or change the app. CI runs the same script on every push and restores the copy to check it.

Deploys also save a copy of the database in `.deploy/` (the last 10), so a bad deploy can be undone without these.

These copies are on the same server. They cover a bad deploy, a mistaken delete or a corrupted file, but not losing
the server itself. For that, see "Copies off the server" below.

## One-time setup (owner, as root)

Merge the pull request first, and let the deploy finish (or run `git pull` in the app folder), so the files below are on
the server.

    cd /home/sysadmin/htdocs/nikosoko.com
    cp ops/systemd/nikosoko-backup.service ops/systemd/nikosoko-backup.timer /etc/systemd/system/
    systemctl daemon-reload
    systemctl enable --now nikosoko-backup.timer
    systemctl start nikosoko-backup.service      # one run now, to check it
    journalctl -u nikosoko-backup.service -n 20 --no-pager

The last command should end with `backup: done`. `systemctl list-timers nikosoko-backup.timer` shows the next run.

## Checking on it

    cat /var/backups/nikosoko/last-success          # time of the last good run (UTC)
    ls -lh /var/backups/nikosoko/db | tail -n 3
    journalctl -u nikosoko-backup.service --since yesterday --no-pager

A failed run shows `backup: FAILED:` and the reason in the journal, and `systemctl status nikosoko-backup.service` shows
it as failed.

## Restoring the database

Pick a copy, then, as root:

    cd /home/sysadmin/htdocs/nikosoko.com
    pm2 stop nikosoko
    cp database.sqlite database.before-restore.sqlite
    gunzip -c /var/backups/nikosoko/db/database.<UTC time>.sqlite.gz > database.sqlite
    pm2 start nikosoko
    curl -s http://127.0.0.1:3002/api/health

Anything saved after that copy was made is lost, so restore only the copy you need. `database.before-restore.sqlite`
is there if you change your mind. To bring back an upload, copy it from `/var/backups/nikosoko/files/` to the same
place under the app folder.

## Settings (optional)

Put any of these in `/etc/default/nikosoko-backup`, one per line as `NAME=value`, then nothing else is needed (the
next run reads it):

| Setting | Default | What it does |
|---|---|---|
| `BACKUP_DIR` | `/var/backups/nikosoko` | Where copies go |
| `KEEP_DAYS` | `14` | Days of database copies to keep |
| `OFFSITE_REMOTE` | unset | An rclone remote to copy the backup folder to after each run |
| `PING_URL` | unset | A URL to open after each good run, for a monitor that warns you when the pings stop (such as healthchecks.io) |

## Copies off the server

The backup includes ID scans, so a copy that leaves the server must be encrypted. rclone's `crypt` remote does that
before anything is uploaded. Once, as root: `apt install rclone`, then `rclone config` to add a remote for the storage
you choose (for example Backblaze B2 or Google Drive), then a second remote of type `crypt` on top of it, named for
example `nikosoko-crypt`. Keep the crypt password somewhere other than this server: without it the copies cannot be
read. Then add `OFFSITE_REMOTE=nikosoko-crypt:nikosoko` to `/etc/default/nikosoko-backup`.

## Turning it off

    systemctl disable --now nikosoko-backup.timer
