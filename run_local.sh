#!/bin/bash
# Anker poller loop on the OpenBot instabox host.
# Every INTERVAL s: poll Anker -> anker.json -> force-push to github ugenyng/anker-widget-data (main).
# Secrets are read from the OpenBot vault files at each run, never copied.
D=/var/lib/openbot/OpenBot/Agents/agent-250a37a5-606f-40ad-bbd9-f7633207baea/anker-srv
V=/var/lib/openbot/.config/OpenBot/agent-api-keys/.vault/agent-250a37a5-606f-40ad-bbd9-f7633207baea
INTERVAL=${INTERVAL:-300}
cd "$D" || exit 1

publish() {
  local T B
  T="$(cat "$V/GH_TOKEN")" || return 1
  B=$(printf 'x-access-token:%s' "$T" | base64 -w0)
  mkdir -p pub && cd pub || return 1
  [ -d .git ] || git init -q -b main
  cp ../anker.json anker.json
  printf '# Anker widget data\nUpdated automatically. Data: anker.json\n' > README.md
  git checkout -q --orphan tmp 2>/dev/null || git checkout -q -B tmp
  git add -A
  git -c user.name=anker-server -c user.email=anker-server@localhost commit -q -m "update $(date -Is)" >/dev/null
  git branch -D main -q 2>/dev/null; git branch -m main
  git -c http.extraheader="Authorization: Basic $B" push -q -f https://github.com/ugenyng/anker-widget-data.git main 2>&1 | tail -2
  cd ..
}

while true; do
  ANKER_EMAIL="$(cat "$V/ANKER_EMAIL")" ANKER_PASSWORD="$(cat "$V/ANKER_PASSWORD")" ANKER_COUNTRY=UA \
    .venv/bin/python poll_anker.py --out "$D/anker.json" >>run.log 2>&1
  publish >>run.log 2>&1 || echo "$(date -Is) publish failed" >>run.log
  tail -n 300 run.log > run.log.tmp && mv run.log.tmp run.log
  sleep "$INTERVAL"
done
