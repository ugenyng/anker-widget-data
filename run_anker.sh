#!/bin/bash
# Anker poller loop for the Altare sandbox (no systemd, no free inbound port).
# Every INTERVAL seconds: poll Anker cloud -> /home/orca/anker/anker.json -> push to GitHub
# repo ugenyng/anker-widget-data (deploy key with write access to that repo only).
# The iPhone widget reads https://raw.githubusercontent.com/ugenyng/anker-widget-data/main/anker.json
# Start/restart: /home/orca/anker/start.sh
cd /home/orca/anker || exit 1
INTERVAL=${INTERVAL:-300}
[ -f .env ] || { echo "$(date -Is) .env missing" >>run.log; exit 1; }
set -a; . ./.env; set +a

export GIT_SSH_COMMAND="ssh -i /home/orca/anker/keys/gh_deploy -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
publish() {
  mkdir -p pub && cd pub || return 1
  [ -d .git ] || { git init -q -b main && git remote add origin git@github.com:ugenyng/anker-widget-data.git; }
  cp ../anker.json anker.json
  printf '# Anker widget data\nUpdated automatically by the server. Data: anker.json\n' > README.md
  git checkout -q --orphan tmp 2>/dev/null || git checkout -q -B tmp
  git add -A
  git -c user.name=anker-server -c user.email=anker-server@localhost commit -q -m "update $(date -Is)" >/dev/null
  git branch -D main -q 2>/dev/null; git branch -m main
  git push -q -f origin main 2>&1 | tail -2
  cd ..
}

while true; do
  .venv/bin/python poll_anker.py --out /home/orca/anker/anker.json >>run.log 2>&1
  publish >>run.log 2>&1 || echo "$(date -Is) publish failed" >>run.log
  # keep log small
  tail -n 300 run.log > run.log.tmp && mv run.log.tmp run.log
  sleep "$INTERVAL"
done
