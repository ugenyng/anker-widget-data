# anker-widget-data — scripts

Код поллера Anker для iPhone-виджета. Ветка `main` — только данные (`anker.json`), её перезаписывает (push --force) сервер; код живёт здесь, в ветке `scripts`.

- `setup.sh` — установка на сервер в `~/anker` (venv, `.env`, deploy-ключ, crontab).
- `run_anker.sh` — бесконечный цикл: опрос Anker → `anker.json` → push в `main`.
- `start.sh` — (пере)запуск `run_anker.sh` в фоне.
- `poll_anker.py` — один опрос станции → `anker.json`; `status.py` — статус «свет есть / нет / нет связи»
  (поля `grid`, `gridChangedAt`, `lastOnlineAt`, `runtimeH`, `outages`), тесты: `python3 test_status.py`.
- `AnkerWidget.js` — виджет Scriptable; `AnkerLoader.js` — загрузчик: скачивает `AnkerWidget.js` из этой ветки
  и запускает (с локальной копией на случай без интернета), так что обновления виджета не требуют переустановки.

## Поля статуса в anker.json

- `grid`: `on` — есть вход из сети/солнца (> 5 Вт или AC-вход подключён), `off` — станция на связи, входа нет,
  `unknown` — нет свежих данных от станции дольше 15 минут (одиночный пропуск опроса сохраняет прошлое значение).
- `online`: `true` — станция ответила; `false` — облако Anker ответило, а станция нет (нет MQTT-данных или они старше 15 мин);
  `null` — ошибка самого облака Anker.
- `lastOnlineAt` — последний свежий ответ станции; `gridChangedAt` — последняя смена `grid`.
  После перерыва в данных дольше 30 мин (станция не в сети или ошибки сбора) старое время не переносится:
  `gridChangedAt` = первые данные после перерыва и `gridChangedApprox: true` (виджет пишет «≥ 2 ч» / «с ~15:21»).
- `runtimeH` — процент × ёмкость / выход, `null` при выходе < 5 Вт.
- `outages` — последние 50 периодов без подтверждённого света:
  `{type: "off"|"offline", start, end|null, minutes, offline?, startApprox?, endApprox?}`.
  `startApprox`/`endApprox` — начало/конец неизвестны из-за перерыва в данных (стоят крайние известные точки).
  Ошибки сбора (`online: null`) записей не создают: это сбой у нас/Anker, а не отключение и не «нет связи».

Пути в `run_anker.sh`/`start.sh` — рабочие версии с сервера (`/home/orca/anker`); `setup.sh` подставляет вместо них свой `$HOME/anker`.

## Запуск только через cron

Поллер должен запускаться cron'ом, а не из интерактивной или агентской сессии: процесс, запущенный из сессии, живёт в её cgroup и умирает вместе с ней при закрытии сессии (даже с `setsid nohup`). `setup.sh` ставит в crontab:

```
@reboot /home/orca/anker/start.sh
*/5 * * * * pgrep -f '/home/orca/anker/[r]un_anker.sh' >/dev/null || /home/orca/anker/start.sh
```

Чтобы перезапустить вручную, не запускайте `start.sh` из своей сессии — остановите процесс (`pkill -f '/home/orca/anker/[r]un_anker.sh'`), и cron поднимет его в течение 5 минут.
