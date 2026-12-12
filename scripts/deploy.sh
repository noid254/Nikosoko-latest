#!/usr/bin/env bash
# Deploys one commit of main to nikosoko.com, on the server, and puts the old version back if the new one does not answer.
#
# GitHub Actions runs it over SSH after CI passes on main (.github/workflows/deploy.yml). It can also be run by hand,
# as root on the server:
#
#   bash /home/sysadmin/htdocs/nikosoko.com/scripts/deploy.sh <commit>     # a commit that is on origin/main
#   bash /home/sysadmin/htdocs/nikosoko.com/scripts/deploy.sh              # the newest commit on origin/main
#
# What it does, in order. Nothing visitors see changes until step 5, and steps 1 to 4 stop safely on any error.
#   1. Checks the commit is on origin/main and that nobody has edited tracked files on the server.
#   2. Moves the checkout forward to it (fast-forward only).
#   3. Copies database.sqlite to .deploy/ (the last 10 copies are kept).
#   4. Installs packages and builds into dist.next/, while the live site keeps running from dist/.
#   5. Swaps dist.next/ in (the old build is kept as dist.prev/), restarts pm2 "nikosoko" and runs the smoke test.
#   6. If the smoke test fails: swaps dist.prev/ back, resets the checkout to the old commit, restarts, and exits 1.
#
# The SSH key GitHub uses is limited in authorized_keys to this one script (see docs/deploy.md), so the key can only
# deploy a commit that is already on main. The commit arrives as the script's argument or as SSH_ORIGINAL_COMMAND.

set -Eeuo pipefail

APP_DIR="${APP_DIR:-/home/sysadmin/htdocs/nikosoko.com}"
PM2_NAME="${PM2_NAME:-nikosoko}"
BASE_URL="${BASE_URL:-http://127.0.0.1:3002}"
BRANCH=main
KEEP_DB_COPIES=10

# A non-interactive SSH login has a short PATH; nvm's node and pm2 are added when they are there.
export PATH="/usr/local/bin:/usr/bin:/bin:${PATH:-}"
if [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then
  # nvm.sh is not written for "set -u".
  set +u
  # shellcheck disable=SC1091
  . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" >/dev/null
  set -u
fi

say() { printf '[deploy %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
fail() { say "STOPPED: $*"; exit 1; }
git_() { git -c safe.directory="$APP_DIR" -C "$APP_DIR" "$@"; }

for tool in git node npm pm2 curl flock; do
  command -v "$tool" >/dev/null || fail "$tool is not on the PATH for this login"
done

# ---------------------------------------------------------------- stage 1: choose and check out the commit
if [ "${1:-}" != "--build" ]; then
  # One deploy at a time. A second one waits up to 10 minutes for the first to finish.
  exec 9>/tmp/nikosoko-deploy.lock
  flock -w 600 9 || fail "another deploy is still running"

  want="${1:-${SSH_ORIGINAL_COMMAND:-}}"
  want="${want//[[:space:]]/}"
  if [ -n "$want" ] && ! [[ "$want" =~ ^[0-9a-f]{40}$ ]]; then
    fail "expected a full 40-character commit id, got something else"
  fi

  cd "$APP_DIR"
  # npm install rewrites package-lock.json on every run while the committed one is out of date. That file is
  # generated, so its changes are dropped; any other edit to a tracked file stops the deploy.
  git_ checkout --quiet -- package-lock.json 2>/dev/null || true
  if [ -n "$(git_ status --porcelain --untracked-files=no)" ]; then
    git_ status --short --untracked-files=no
    fail "the server has edits to tracked files (listed above). Commit them to GitHub or undo them, then deploy again."
  fi

  say "fetching origin/$BRANCH"
  git_ fetch --quiet origin "$BRANCH"
  [ -n "$want" ] || want="$(git_ rev-parse "origin/$BRANCH")"
  git_ merge-base --is-ancestor "$want" "origin/$BRANCH" || fail "commit $want is not on origin/$BRANCH"

  prev="$(git_ rev-parse HEAD)"
  if [ "$prev" = "$want" ]; then
    say "commit ${want:0:7} is already checked out; checking that the site answers"
    node scripts/smoke-test.mjs "$BASE_URL" && exit 0
    fail "the site is not answering correctly on ${want:0:7}; look at: pm2 logs $PM2_NAME --lines 50"
  fi
  git_ merge-base --is-ancestor "$prev" "$want" || fail "the server's commit ${prev:0:7} is not behind ${want:0:7}; fast-forward is not possible"

  say "moving from ${prev:0:7} to ${want:0:7}"
  git_ merge --quiet --ff-only "$want"
  # Hand over to the script as it is in the new commit, so changes to the build steps take effect on this deploy.
  exec bash "$APP_DIR/scripts/deploy.sh" --build "$prev" "$want"
fi

# ---------------------------------------------------------------- stage 2: build, swap, check, roll back
prev="$2"
want="$3"
cd "$APP_DIR"

restore_checkout() {
  say "putting the checkout back to ${prev:0:7}"
  git_ reset --quiet --hard "$prev"
  npm install --no-audit --no-fund --loglevel=error || say "npm install for the old version failed; look before the next restart"
}

if [ -f database.sqlite ]; then
  mkdir -p .deploy && chmod 700 .deploy
  copy=".deploy/database.$(date -u +%Y%m%d-%H%M%S).${prev:0:7}.sqlite"
  cp -p database.sqlite "$copy"
  say "database copied to $copy"
  # Keep the newest copies only.
  ls -1t .deploy/database.*.sqlite 2>/dev/null | tail -n +$((KEEP_DB_COPIES + 1)) | xargs -r rm -f --
fi

say "installing packages"
if ! npm install --no-audit --no-fund --loglevel=error; then
  restore_checkout
  fail "npm install failed; the live site was not touched"
fi

say "building into dist.next/ (the live site keeps running)"
rm -rf dist.next
if ! BUILD_OUT=dist.next npm run build --silent; then
  rm -rf dist.next
  restore_checkout
  fail "the build failed; the live site was not touched"
fi
[ -f dist.next/server.cjs ] && [ -f dist.next/index.html ] || { restore_checkout; fail "the build did not produce dist.next/server.cjs and index.html"; }

# Phones that still have the old page open ask for its old script files, so those stay available after the swap.
if [ -d dist/assets ]; then
  mkdir -p dist.next/assets
  cp -n dist/assets/* dist.next/assets/ 2>/dev/null || true
fi

say "switching to the new build and restarting $PM2_NAME"
rm -rf dist.prev dist.failed
[ -d dist ] && mv dist dist.prev
mv dist.next dist
# A plain restart keeps the settings pm2 already holds (BRIDGE_SECRET, BOOKINGS_OPEN and the rest). --update-env would
# replace them with this SSH login's environment, so it is never used here.
pm2 restart "$PM2_NAME" >/dev/null

if SMOKE_WAIT_SECONDS=40 node scripts/smoke-test.mjs "$BASE_URL"; then
  echo "$want" > .deploy/live-commit
  say "done: ${want:0:7} is live (previous build kept in dist.prev/)"
  exit 0
fi

say "the new version did not pass the smoke test; rolling back"
pm2 logs "$PM2_NAME" --lines 30 --nostream 2>/dev/null | tail -n 30 || true
mv dist dist.failed
[ -d dist.prev ] && mv dist.prev dist
restore_checkout
pm2 restart "$PM2_NAME" >/dev/null
if SMOKE_WAIT_SECONDS=40 node scripts/smoke-test.mjs "$BASE_URL"; then
  fail "rolled back to ${prev:0:7}, which answers again. The failed build is in dist.failed/."
fi
fail "rolled back to ${prev:0:7}, but the site still does not answer. Look at: pm2 logs $PM2_NAME --lines 100"
