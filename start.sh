#!/bin/bash
# (Re)start the Anker poller in the background. Safe to run many times.
pkill -f /root/anker/run_anker.sh 2>/dev/null
pkill -f "http.server 8080" 2>/dev/null
sleep 1
setsid nohup /root/anker/run_anker.sh >/dev/null 2>&1 < /dev/null &
echo "anker poller started"
