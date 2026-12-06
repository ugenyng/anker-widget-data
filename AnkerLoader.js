// Anker widget loader for Scriptable (iOS).
// Downloads the latest AnkerWidget.js from GitHub (branch `scripts`) and runs it,
// so widget updates never need a reinstall on the phone. Keeps a local copy and
// uses it when there is no internet or GitHub is unavailable.
// Install: add this script to Scriptable, then put a Scriptable widget on the home/lock
// screen and choose this script. Any size works.

const CODE_URL = "https://raw.githubusercontent.com/ugenyng/anker-widget-data/scripts/AnkerWidget.js";
const CHECK_EVERY_MIN = 60; // in the widget: look for a new version at most once an hour

const fm = FileManager.local();
const codePath = fm.joinPath(fm.documentsDirectory(), "anker-widget-code.js");

function cached() {
  try { return fm.fileExists(codePath) ? fm.readString(codePath) : null; } catch (e) { return null; }
}

async function download() {
  const r = new Request(CODE_URL + "?t=" + Date.now());
  r.timeoutInterval = 15;
  const s = await r.loadString();
  const okStatus = !r.response || !r.response.statusCode || r.response.statusCode === 200;
  if (!okStatus || !s || s.indexOf("Anker SOLIX widget") < 0) throw new Error("bad download");
  return s;
}

let code = cached();
let ageMin = 1e9;
try { if (code) ageMin = (Date.now() - fm.modificationDate(codePath).getTime()) / 60000; } catch (e) {}
// In the app (tap / manual run) always refresh; in the widget only once in a while.
if (!code || !config.runsInWidget || ageMin > CHECK_EVERY_MIN) {
  try {
    const fresh = await download();
    if (fresh !== code) {
      code = fresh;
      fm.writeString(codePath, fresh);
    } else {
      fm.writeString(codePath, fresh); // touch: checked just now
    }
  } catch (e) {
    // no internet: keep the cached copy
  }
}

if (!code) {
  const w = new ListWidget();
  w.backgroundColor = new Color("#1c1c1e");
  const t = w.addText("Anker: нет интернета, виджет ещё не скачан");
  t.textColor = Color.white();
  t.font = Font.systemFont(12);
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
  if (config.runsInWidget) Script.setWidget(w); else await w.presentSmall();
  Script.complete();
} else {
  await eval("(async () => {\n" + code + "\n})()");
}
