# Deploying nikosoko.com

Every merge to `main` deploys itself once CI (lint, build and smoke test) has passed:

1. GitHub Actions runs **CI — Lint & Build** on the merge.
2. If it passes, **Deploy — Production** connects to the server over SSH and runs `scripts/deploy.sh` with the commit id.
3. `scripts/deploy.sh` builds the new version next to the live one, swaps it in, restarts pm2 `nikosoko` and runs
   `scripts/smoke-test.mjs` against `http://127.0.0.1:3002`. If that fails, it puts the previous build and commit back
   and restarts again, so the site keeps answering.
4. The workflow then runs the same smoke test against https://nikosoko.com from outside.

A failed deploy shows as a red run in the Actions tab, and GitHub emails whoever merged. To deploy the newest `main`
again without a new merge, open Actions → Deploy — Production → Run workflow.

`database.sqlite` is copied to `.deploy/` before each deploy (the last 10 copies are kept). Uploads, `.token_secret`
and the database itself are never touched by a deploy. Nightly backups are separate: see `docs/backups.md`.

## One-time setup (owner)

All commands run as `root` on the server unless it says otherwise. Nothing here prints a secret into a log.

### 1. Get the deploy script onto the server once

Merge the pull request that adds `scripts/deploy.sh` first. Then, once, by hand:

    cd /home/sysadmin/htdocs/nikosoko.com
    git fetch origin main
    git show origin/main:scripts/deploy.sh > /tmp/nikosoko-deploy.sh
    bash /tmp/nikosoko-deploy.sh

The last line should end with `done: ... is live`. If it stops with "the server has edits to tracked files", it lists
them: those edits exist only on the server and would be lost, so decide about them first.

### 2. Make a key that can only deploy

    ssh-keygen -t ed25519 -N '' -C github-deploy-nikosoko -f /root/.ssh/github_deploy_nikosoko
    printf 'command="bash /home/sysadmin/htdocs/nikosoko.com/scripts/deploy.sh",no-pty,no-port-forwarding,no-agent-forwarding,no-X11-forwarding %s\n' \
      "$(cat /root/.ssh/github_deploy_nikosoko.pub)" >> /root/.ssh/authorized_keys

The `command=` part means this key can run the deploy script and nothing else, even if it ever leaked: the most it
can do is deploy a commit that is already on `main`.

### 3. Add four secrets in GitHub

In the repository: Settings → Secrets and variables → Actions → New repository secret.

| Secret | Value |
|---|---|
| `VPS_HOST` | The server's IP address |
| `VPS_USER` | `root` |
| `VPS_SSH_KEY` | The whole output of `cat /root/.ssh/github_deploy_nikosoko` (from `-----BEGIN` to `END ... KEY-----`) |
| `VPS_KNOWN_HOSTS` | The output of the command below, with your IP in place of `SERVER_IP` |
| `VPS_PORT` | Only if SSH is not on port 22 |

    echo "SERVER_IP $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"

After pasting the private key into GitHub, remove the server's copy: `shred -u /root/.ssh/github_deploy_nikosoko`
(the `.pub` file and the line in `authorized_keys` stay).

### 4. Try it

Actions → Deploy — Production → Run workflow. It should go green and end with `all ... checks passed against
https://nikosoko.com`.

## Turning automatic deploys off

Delete the `VPS_SSH_KEY` secret (deploys then only print a message), or remove the key's line from
`/root/.ssh/authorized_keys` on the server.

## Rolling back by hand

The previous build is in `dist.prev/` and its commit is the one before `.deploy/live-commit` in `git log`. To go back:

    cd /home/sysadmin/htdocs/nikosoko.com
    git log --oneline -5                 # pick the commit to return to
    git reset --hard <commit> && npm install --no-audit --no-fund && npm run build && pm2 restart nikosoko

A rolled-back server is behind `main`, so the next merge deploys forward again. To stop that, revert the bad merge on
GitHub instead.

## Settings the app reads (pm2 environment)

These are set in pm2's environment, not in a file the app reads, and a deploy keeps them as they are:
`BOOKINGS_OPEN`, `BRIDGE_SECRET`, `QARIBU_API_URL`, `TOKEN_SECRET`, `MPESA_*`, `TWILIO_*`, `ADMIN_RECOVERY_CODE`.
`/api/health/bridge` says whether the Qaribu bridge works (`ok`, `secret-mismatch`, `not-configured-here`,
`not-configured-on-qaribu` or `qaribu-unreachable`) without showing the secret.
