#!/bin/bash
# Установка поллера Anker-виджета на сервер (Debian/Ubuntu, обычный пользователь с sudo).
# Запуск: bash -c "$(curl -fsSL https://raw.githubusercontent.com/ugenyng/anker-widget-data/scripts/setup.sh)"
set -e
A="$HOME/anker"
RAW=https://raw.githubusercontent.com/ugenyng/anker-widget-data
echo ">>> 1/5 Ставлю пакеты..."
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3 python3-venv git openssh-client curl cron >/dev/null
mkdir -p "$A/keys" && cd "$A"

echo ">>> 2/5 Скачиваю скрипты..."
for f in poll_anker.py status.py run_anker.sh start.sh set_password.py; do curl -fsSL "$RAW/scripts/$f" -o "$f"; done
# скрипты в репо написаны под /home/orca/anker (vps504); старые версии — под /root/anker
sed -i -e "s#/root/anker#$A#g" -e "s#/home/orca/anker#$A#g" run_anker.sh start.sh set_password.py
sed -i '/"python3.12"/d' poll_anker.py
chmod +x run_anker.sh start.sh
[ -f anker.json ] || curl -fsSL "$RAW/main/anker.json" -o anker.json

echo ">>> 3/5 Ставлю библиотеку Anker (1-2 минуты)..."
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q --upgrade pip
.venv/bin/pip install -q "anker-solix-api @ git+https://github.com/thomluther/anker-solix-api.git"

echo ">>> 4/5 Вход в Anker"
if ! grep -q '^ANKER_EMAIL=' .env 2>/dev/null; then
  read -r -p "Почта от приложения Anker: " E </dev/tty
  printf 'ANKER_EMAIL=%s\nANKER_COUNTRY=UA\n' "$E" > .env
fi
chmod 600 .env
if ! grep -q '^ANKER_PASSWORD=' .env; then
  read -r -s -p "Пароль от Anker (буквы не видны, это нормально): " P </dev/tty; echo
  printf '%s' "$P" | python3 set_password.py; unset P
fi
echo "Проверяю связь со станцией..."
( set -a; . ./.env; set +a; .venv/bin/python poll_anker.py --out "$A/anker.json" 2>&1 | tail -1 )

echo ">>> 5/5 Ключ для GitHub"
[ -f keys/gh_deploy ] || ssh-keygen -t ed25519 -N "" -f keys/gh_deploy -C anker-instabox -q
# Поллер запускает только cron (не интерактивная/агентская сессия — иначе он умрёт вместе с её cgroup).
# @reboot — старт при загрузке; */5 — (пере)запуск в течение 5 минут, если run_anker.sh не работает.
# Сам setup поллер не запускает: первый старт сделает cron.
( crontab -l 2>/dev/null | grep -v anker/start.sh
  echo "@reboot $A/start.sh"
  echo "*/5 * * * * pgrep -f '$A/[r]un_anker.sh' >/dev/null || $A/start.sh"
) | crontab -
echo
echo "================ ГОТОВО. Скопируйте агенту ВСЁ ниже ================"
echo "Проверка: $(python3 -c "import json;d=json.load(open('$A/anker.json'));print(d.get('percent'),'%','ok' if d.get('ok') else d.get('error'))")"
cat keys/gh_deploy.pub
echo "=================================================================="
