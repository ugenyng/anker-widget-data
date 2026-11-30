"""Read a new Anker password from stdin and store it in /root/anker/.env (never prints it)."""
import os
import sys

pw = sys.stdin.read().strip()
if not pw:
    sys.exit("empty password")
quoted = "'" + pw.replace("'", "'\\''") + "'"
path = "/root/anker/.env"
lines = [l for l in open(path, encoding="utf-8").read().splitlines() if not l.startswith("ANKER_PASSWORD=")]
lines.append("ANKER_PASSWORD=" + quoted)
with open(path, "w", encoding="utf-8") as f:
    f.write("\n".join(lines) + "\n")
os.chmod(path, 0o600)
print("env updated")
