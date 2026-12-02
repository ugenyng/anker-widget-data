# anker-widget-data — scripts

Код поллера Anker для iPhone-виджета. Ветка `main` — только данные (`anker.json`), её перезаписывает (push --force) сервер; код живёт здесь, в ветке `scripts`.

- `setup.sh` — установка на сервер в `~/anker` (venv, `.env`, deploy-ключ, crontab).
- `run_anker.sh` — бесконечный цикл: опрос Anker → `anker.json` → push в `main`.
- `start.sh` — (пере)запуск `run_anker.sh` в фоне.

Пути в `run_anker.sh`/`start.sh` — рабочие версии с сервера (`/home/orca/anker`); `setup.sh` подставляет вместо них свой `$HOME/anker`.

## Запуск только через cron

Поллер должен запускаться cron'ом, а не из интерактивной или агентской сессии: процесс, запущенный из сессии, живёт в её cgroup и умирает вместе с ней при закрытии сессии (даже с `setsid nohup`). `setup.sh` ставит в crontab:

```
@reboot /home/orca/anker/start.sh
*/5 * * * * pgrep -f '/home/orca/anker/[r]un_anker.sh' >/dev/null || /home/orca/anker/start.sh
```

Чтобы перезапустить вручную, не запускайте `start.sh` из своей сессии — остановите процесс (`pkill -f '/home/orca/anker/[r]un_anker.sh'`), и cron поднимет его в течение 5 минут.
