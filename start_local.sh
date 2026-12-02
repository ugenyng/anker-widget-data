#!/bin/bash
# (Re)start the local Anker poller loop. Safe to run many times.
D=/var/lib/openbot/OpenBot/Agents/agent-250a37a5-606f-40ad-bbd9-f7633207baea/anker-srv
pkill -f "^/bin/bash $D/run_local.sh" 2>/dev/null
sleep 1
setsid nohup "$D/run_local.sh" >/dev/null 2>&1 < /dev/null &
echo "anker poller started"
