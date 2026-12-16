// Anker SOLIX widget for Scriptable (iOS) — v3 (power status: свет есть / света нет / нет связи)
// Sizes: small, medium, large, lock screen (circular, rectangular, inline).
// Data is published by your server every 5 minutes to GitHub.
// Can be run directly or through AnkerLoader.js (downloads this file from the `scripts` branch).

const API_URL = "https://api.github.com/repos/ugenyng/anker-widget-data/contents/anker.json?ref=main";
const RAW_URL = "https://raw.githubusercontent.com/ugenyng/anker-widget-data/main/anker.json";
const STALE_MIN = 20;
const OFFLINE_MIN = 15; // no fresh data from the station for longer than this = "Нет связи"
const GRID_W = 5;
const TZ = "Europe/Kyiv";

// ---------- data ----------
async function get(url, headers) {
  const r = new Request(url);
  r.timeoutInterval = 15;
  if (headers) r.headers = headers;
  return await r.loadJSON();
}

async function load() {
  const fm = FileManager.local();
  const cache = fm.joinPath(fm.documentsDirectory(), "anker-widget-cache.json");
  let d = null;
  try {
    d = await get(API_URL, { Accept: "application/vnd.github.raw+json", "Cache-Control": "no-cache" });
    if (!d || d.percent === undefined) d = null;
  } catch (e) {}
  if (!d) {
    try { d = await get(RAW_URL + "?t=" + Date.now()); } catch (e) {}
  }
  if (d && d.percent !== undefined) {
    try { fm.writeString(cache, JSON.stringify(d)); } catch (e) {}
    return d;
  }
  try {
    const c = JSON.parse(fm.readString(cache));
    c.offline = true;
    return c;
  } catch (e) {
    return { ok: false, error: "нет связи", offline: true };
  }
}

// ---------- helpers ----------
const minsAgo = (iso) => (iso ? (Date.now() - new Date(iso).getTime()) / 60000 : 1e9);

function ago(iso) {
  if (!iso) return "—";
  const m = Math.round(minsAgo(iso));
  if (m < 1) return "только что";
  if (m < 60) return m + " мин назад";
  const h = Math.floor(m / 60);
  return h < 24 ? h + " ч назад" : Math.floor(h / 24) + " д назад";
}

function dur(h) {
  if (h == null || !isFinite(h) || h <= 0) return null;
  if (h > 99) return ">99 ч";
  const H = Math.floor(h);
  const M = Math.round((h - H) * 60);
  if (H === 0) return M + " мин";
  return M ? `${H} ч ${M} мин` : `${H} ч`;
}

function watts(w) {
  w = Math.round(w || 0);
  return w >= 1000 ? (w / 1000).toFixed(1).replace(".", ",") + " кВт" : w + " Вт";
}

function state(d) {
  const p = d.percent ?? 0;
  const inW = d.inputW || 0, outW = d.outputW || 0;
  const cap = d.capacityWh || 2048;
  const net = inW - outW;
  if (inW > 5 && net > 5) {
    const h = p >= 100 ? null : ((100 - p) / 100) * cap / net;
    return { mode: "charge", label: "Заряжается", eta: h ? "до 100% · " + dur(h) : "почти полная" };
  }
  if (outW > 3) {
    const h = d.remainingH || (p / 100) * cap / outW;
    return { mode: "discharge", label: "От батареи", eta: dur(h) ? "хватит на " + dur(h) : "" };
  }
  return { mode: "idle", label: "Ожидание", eta: "" };
}


// ---------- power status (свет есть / нет / нет связи) ----------
// Kyiv time "HH:mm" (or "dd.MM HH:mm" if not today in Kyiv)
function kyivParts(dt) {
  for (const tz of [TZ, "Europe/Kiev"]) {
    try {
      const f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
      const o = {};
      for (const p of f.formatToParts(dt)) o[p.type] = p.value;
      if (o.hour === "24") o.hour = "00";
      return { day: o.day + "." + o.month, hm: o.hour + ":" + o.minute };
    } catch (e) {}
  }
  // no Intl time zones: EET/EEST approximation (last Sunday of March/October not exact)
  const m = dt.getUTCMonth();
  const k = new Date(dt.getTime() + (m > 2 && m < 10 ? 3 : 2) * 3600000);
  const p2 = (n) => String(n).padStart(2, "0");
  return { day: p2(k.getUTCDate()) + "." + p2(k.getUTCMonth() + 1), hm: p2(k.getUTCHours()) + ":" + p2(k.getUTCMinutes()) };
}

function kyiv(iso, timeOnly) {
  if (!iso) return "—";
  const a = kyivParts(new Date(iso));
  if (timeOnly || a.day === kyivParts(new Date()).day) return a.hm;
  return a.day + " " + a.hm;
}

function durMin(m) {
  if (m == null || !isFinite(m)) return "";
  m = Math.max(0, Math.round(m));
  if (m < 60) return m + " мин";
  const H = Math.floor(m / 60), M = m % 60;
  if (H >= 24) { const D = Math.floor(H / 24), h = H % 24; return h ? `${D} д ${h} ч` : `${D} д`; }
  return M ? `${H} ч ${M} мин` : `${H} ч`;
}

function hoursShort(h) {
  if (h == null || !isFinite(h) || h <= 0) return null;
  if (h < 1) return Math.round(h * 60) + " мин";
  if (h < 10) return (Math.round(h * 2) / 2).toString().replace(".", ",") + " ч";
  return Math.round(h) + " ч";
}

const hasIn = (d) => Math.max(d.acInW || 0, d.solarInW || 0, d.inputW || 0) > GRID_W || d.acInPlug === true;

// Start of the current grid state from history, for old anker.json without gridChangedAt
function sinceFromHistory(d, on) {
  const h = (d.history || []).filter((x) => Array.isArray(x));
  let since = null;
  for (let i = h.length - 1; i >= 0; i--) {
    if (((h[i][2] || 0) > GRID_W) !== on) break;
    if (i < h.length - 1 && h[i + 1][0] - h[i][0] > OFFLINE_MIN * 60) break;
    since = h[i][0];
  }
  return since ? new Date(since * 1000).toISOString() : d.updatedAt;
}

// kind: on | off | offline | error
function power(d) {
  const lastOnline = d.lastOnlineAt || d.updatedAt;
  const age = minsAgo(lastOnline);
  const pct = d.percent != null ? d.percent + "%" : "—";
  const stationSilent = d.online === false || (d.online === undefined && /did not report|не в сети/.test(d.error || ""));
  // a failed poll (our server / Anker cloud) is not "no link with the station": say so even when it lasts long
  if (d.ok === false && !stationSilent && !d.offline) {
    return {
      kind: "error", emoji: "⚪", color: new Color("#c7c7cc"), title: "Ошибка Anker",
      detail: "данные " + kyiv(lastOnline || d.updatedAt), extra: age > OFFLINE_MIN ? "было " + pct : "", short: "!", // the error text is in the footer
    };
  }
  if (!lastOnline || age > OFFLINE_MIN) {
    const since = lastOnline ? kyiv(lastOnline) : "";
    return {
      kind: "offline", emoji: "🟠", color: new Color("#ff9f0a"), title: "Нет связи",
      detail: since ? "с " + since : "",
      extra: d.offline ? "нет интернета на телефоне · было " + pct : "было " + pct,
      short: "?",
    };
  }
  const grid = d.grid === "on" || d.grid === "off" ? d.grid : hasIn(d) ? "on" : "off";
  const since = d.grid === grid && d.gridChangedAt ? d.gridChangedAt : sinceFromHistory(d, grid === "on");
  // after a long gap in data the real start is unknown: gridChangedAt is only "not later than"
  const approx = d.grid === grid && d.gridChangedApprox === true;
  if (grid === "on") {
    return {
      kind: "on", emoji: "🟢", color: new Color("#30d158"), title: "Свет есть",
      detail: since ? "с " + (approx ? "~" : "") + kyiv(since) : "", extra: "", since, short: "⚡︎",
    };
  }
  const p = d.percent ?? 0, out = d.outputW || 0;
  // the station's own estimate (accounts for inverter losses) first, then the server's energy / output
  const rt = out < GRID_W ? null : d.remainingH > 0 ? d.remainingH : d.runtimeH != null ? d.runtimeH : (p / 100) * (d.capacityWh || 2048) / out;
  const rts = hoursShort(rt);
  return {
    kind: "off", emoji: "🔴", color: new Color("#ff453a"), title: "Света нет",
    detail: (approx ? "≥ " : "") + durMin(minsAgo(since)), extra: rts ? "хватит на ~" + rts : "нагрузки нет", since, runtime: rts, short: "нет",
  };
}

const line1 = (ps) => ps.emoji + " " + ps.title + (ps.detail ? " · " + ps.detail : "");

// Outages for the last 24 h, newest first: [{type, start, end, minutes}]
function outages24(d) {
  const t0 = Date.now() - 24 * 3600 * 1000;
  let list = Array.isArray(d.outages) ? d.outages : null;
  if (!list) {
    // old json: rebuild "no input" runs from history
    list = [];
    let cur = null;
    for (const h of d.history || []) {
      const off = (h[2] || 0) <= GRID_W;
      const iso = new Date(h[0] * 1000).toISOString();
      if (off && !cur) cur = { type: "off", start: iso, end: null };
      if (!off && cur) { cur.end = iso; list.push(cur); cur = null; }
    }
    if (cur) list.push(cur);
  }
  return list
    .filter((o) => !o.end || new Date(o.end).getTime() >= t0)
    .map((o) => Object.assign({}, o, { minutes: (new Date(o.end || Date.now()) - new Date(o.start)) / 60000 }))
    .reverse();
}

function levelColor(p) {
  if (p == null) return new Color("#8e8e93");
  if (p <= 15) return new Color("#ff453a");
  if (p <= 35) return new Color("#ff9f0a");
  if (p <= 60) return new Color("#ffd60a");
  return new Color("#30d158");
}

function accent(d, st) {
  return st.mode === "charge" ? new Color("#32d6ff") : levelColor(d.percent);
}

function bgGradient(st, ps) {
  const g = new LinearGradient();
  g.locations = [0, 1];
  g.colors =
    ps && ps.kind === "off"
      ? [new Color("#3a1416"), new Color("#120708")]
      : ps && ps.kind === "offline"
      ? [new Color("#33240f"), new Color("#100b05")]
      : st.mode === "charge"
      ? [new Color("#0b2a3a"), new Color("#05121a")]
      : st.mode === "discharge"
      ? [new Color("#1f1f24"), new Color("#0c0c0f")]
      : [new Color("#1a2420"), new Color("#0b0f0d")];
  g.startPoint = new Point(0, 0);
  g.endPoint = new Point(1, 1);
  return g;
}

// ---------- drawing ----------
function ringImage(p, color, size, lw, opts = {}) {
  const ctx = new DrawContext();
  ctx.size = new Size(size, size);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const c = size / 2, r = c - lw / 2 - 1;
  const arc = (from, to, col) => {
    const steps = Math.max(2, Math.ceil(Math.abs(to - from) * 90));
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const a = -Math.PI / 2 + 2 * Math.PI * (from + (to - from) * (i / steps));
      pts.push(new Point(c + r * Math.cos(a), c + r * Math.sin(a)));
    }
    const path = new Path();
    path.addLines(pts);
    ctx.addPath(path);
    ctx.setStrokeColor(col);
    ctx.setLineWidth(lw);
    ctx.strokePath();
    // round caps
    for (const t of [from, to]) {
      const a = -Math.PI / 2 + 2 * Math.PI * t;
      ctx.setFillColor(col);
      ctx.fillEllipse(new Rect(c + r * Math.cos(a) - lw / 2, c + r * Math.sin(a) - lw / 2, lw, lw));
    }
  };
  arc(0, 0.9999, opts.track || new Color("#ffffff", 0.12));
  const v = Math.max(0, Math.min(100, p || 0)) / 100;
  if (v > 0.005) arc(0, v, color);
  if (opts.text) {
    ctx.setTextAlignedCenter();
    ctx.setFont(Font.boldRoundedSystemFont(opts.fontSize || size * 0.26));
    ctx.setTextColor(opts.textColor || Color.white());
    const fs = opts.fontSize || size * 0.26;
    const y = c - fs * 0.62 + (opts.sub ? -fs * 0.12 : 0);
    ctx.drawTextInRect(opts.text, new Rect(0, y, size, fs * 1.3));
    if (opts.sub) {
      const sf = fs * 0.36;
      ctx.setFont(Font.semiboldSystemFont(sf));
      ctx.setTextColor(opts.subColor || new Color("#ffffff", 0.6));
      ctx.drawTextInRect(opts.sub, new Rect(0, y + fs * 1.12, size, sf * 1.4));
    }
  }
  return ctx.getImage();
}

function chartImage(hist, w, h, color, opts = {}) {
  const ctx = new DrawContext();
  ctx.size = new Size(w, h);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const padB = opts.labels ? 14 : 2, padT = 4;
  const ch = h - padB - padT;
  const now = Date.now() / 1000, span = 24 * 3600, t0 = now - span;
  const X = (t) => ((t - t0) / span) * w;
  const Y = (p) => padT + ch - (Math.max(0, Math.min(100, p)) / 100) * ch;

  // grid 0/50/100
  for (const g of [0, 50, 100]) {
    const gp = new Path();
    gp.addLines([new Point(0, Y(g)), new Point(w, Y(g))]);
    ctx.addPath(gp);
    ctx.setStrokeColor(new Color("#ffffff", g === 50 ? 0.06 : 0.1));
    ctx.setLineWidth(1);
    ctx.strokePath();
  }
  const pts = (hist || []).filter((x) => x[0] >= t0).map((x) => new Point(X(x[0]), Y(x[1])));
  if (pts.length >= 2) {
    // charging periods highlight
    for (let i = 1; i < hist.length; i++) {
      const a = hist[i - 1], b = hist[i];
      if (b[0] < t0) continue;
      if (b[0] - a[0] > OFFLINE_MIN * 60) continue; // gap = no data
      const tint = (b[2] || 0) > (b[3] || 0) + 5 ? new Color("#32d6ff", 0.1)
        : (b[2] || 0) <= GRID_W ? new Color("#ff453a", 0.1) : null; // charging / no light
      if (tint) {
        ctx.setFillColor(tint);
        ctx.fillRect(new Rect(X(Math.max(a[0], t0)), padT, Math.max(1, X(b[0]) - X(Math.max(a[0], t0))), ch));
      }
    }
    const area = new Path();
    area.addLines([new Point(pts[0].x, Y(0)), ...pts, new Point(pts[pts.length - 1].x, Y(0))]);
    area.closeSubpath();
    ctx.addPath(area);
    ctx.setFillColor(new Color(color.hex, 0.18));
    ctx.fillPath();
    const line = new Path();
    line.addLines(pts);
    ctx.addPath(line);
    ctx.setStrokeColor(color);
    ctx.setLineWidth(2);
    ctx.strokePath();
    const last = pts[pts.length - 1];
    ctx.setFillColor(color);
    ctx.fillEllipse(new Rect(last.x - 3, last.y - 3, 6, 6));
  } else {
    ctx.setFont(Font.systemFont(10));
    ctx.setTextColor(new Color("#ffffff", 0.4));
    ctx.setTextAlignedCenter();
    ctx.drawTextInRect("график появится через час", new Rect(0, padT + ch / 2 - 7, w, 14));
  }
  if (opts.labels) {
    ctx.setFont(Font.systemFont(9));
    ctx.setTextColor(new Color("#ffffff", 0.4));
    for (const k of [0, 6, 12, 18, 24]) {
      const t = t0 + (k / 24) * span;
      const x = Math.min(w - 26, Math.max(0, X(t) - 13));
      ctx.setTextAlignedLeft();
      ctx.drawTextInRect(k === 24 ? "сейчас" : kyiv(new Date(t * 1000).toISOString(), true), new Rect(x, h - 12, 34, 12));
    }
  }
  return ctx.getImage();
}

function barImage(p, w, h, color) {
  const ctx = new DrawContext();
  ctx.size = new Size(w, h);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const bg = new Path();
  bg.addRoundedRect(new Rect(0, 0, w, h), h / 2, h / 2);
  ctx.addPath(bg);
  ctx.setFillColor(new Color("#ffffff", 0.18));
  ctx.fillPath();
  const fw = Math.max(h, (w * Math.max(0, Math.min(100, p || 0))) / 100);
  const fg = new Path();
  fg.addRoundedRect(new Rect(0, 0, fw, h), h / 2, h / 2);
  ctx.addPath(fg);
  ctx.setFillColor(color);
  ctx.fillPath();
  return ctx.getImage();
}

// ---------- UI pieces ----------
function sym(stack, name, size, color) {
  const s = SFSymbol.named(name);
  if (!s) return;
  s.applyFont(Font.semiboldSystemFont(size));
  const img = stack.addImage(s.image);
  img.imageSize = new Size(size + 2, size + 2);
  img.tintColor = color;
}

function txt(stack, s, font, color, lines = 1) {
  const t = stack.addText(String(s));
  t.font = font;
  t.textColor = color;
  t.lineLimit = lines;
  t.minimumScaleFactor = 0.6;
  return t;
}

const WHITE = Color.white();
const DIM = new Color("#ffffff", 0.6);
const FAINT = new Color("#ffffff", 0.4);

function header(w, d, st, col, size = 12) {
  const h = w.addStack();
  h.centerAlignContent();
  sym(h, st.mode === "charge" ? "bolt.fill" : st.mode === "discharge" ? "powerplug.fill" : "battery.100", size, col);
  h.addSpacer(4);
  txt(h, (d.name || "Anker").replace("SOLIX ", ""), Font.semiboldSystemFont(size), DIM);
  h.addSpacer();
  const stale = minsAgo(d.updatedAt) > STALE_MIN || d.offline || d.ok === false;
  const dot = h.addText("●");
  dot.font = Font.systemFont(size - 3);
  dot.textColor = stale ? new Color("#ff9f0a") : new Color("#30d158");
}

function statRow(stack, icon, label, value, color) {
  const r = stack.addStack();
  r.centerAlignContent();
  sym(r, icon, 11, color);
  r.addSpacer(5);
  txt(r, label, Font.systemFont(11), DIM);
  r.addSpacer();
  txt(r, value, Font.semiboldRoundedSystemFont(12), WHITE);
}

function footer(w, d) {
  const f = w.addStack();
  f.centerAlignContent();
  let s = "обновлено " + ago(d.updatedAt);
  if (d.offline) s = "нет сети · " + s;
  const warn = d.ok === false && d.error;
  txt(f, warn ? "⚠︎ " + (/did not report|не в сети/.test(d.error) ? "станция не в сети" : d.error) : s,
      Font.systemFont(9), warn ? new Color("#ff9f0a") : FAINT);
}

// Big status block: "🔴 Света нет · 2 ч 15 мин" + "хватит на ~20 ч"
function statusBlock(w, ps, size, opts = {}) {
  const b = w.addStack();
  b.layoutVertically();
  if (opts.box) {
    b.backgroundColor = new Color(ps.color.hex, 0.16);
    b.cornerRadius = 12;
    b.setPadding(7, 10, 7, 10);
  }
  if (opts.split) {
    txt(b, ps.emoji + " " + ps.title, Font.heavySystemFont(size), ps.color);
    const sub = [ps.detail, ps.extra].filter(Boolean).join(" · ");
    if (sub) txt(b, sub, Font.semiboldSystemFont(size * 0.66), WHITE);
  } else {
    txt(b, line1(ps), Font.heavySystemFont(size), ps.color);
    if (ps.extra) txt(b, ps.extra, Font.semiboldSystemFont(size * 0.62), WHITE);
  }
  if (opts.fill) { const r = b.addStack(); r.addSpacer(); }
  return b;
}

// ---------- layouts ----------
function small(w, d, st, col, ps) {
  statusBlock(w, ps, 16, { split: true });
  w.addSpacer(4);
  const row = w.addStack();
  row.addSpacer();
  const ring = row.addImage(ringImage(d.percent, col, 180, 16, {
    text: d.percent != null ? d.percent + "%" : "—",
    sub: ps.kind === "offline" ? "" : st.mode === "charge" ? "+" + watts(d.inputW) : st.mode === "discharge" ? "−" + watts(d.outputW) : "",
    subColor: col,
  }));
  ring.imageSize = new Size(72, 72);
  row.addSpacer();
  w.addSpacer();
  const fs = w.addStack();
  fs.addSpacer();
  footer(fs, d);
  fs.addSpacer();
}

function medium(w, d, st, col, ps) {
  const main = w.addStack();
  main.centerAlignContent();
  const left = main.addStack();
  left.layoutVertically();
  left.centerAlignContent();
  const ring = left.addImage(ringImage(d.percent, col, 220, 18, {
    text: d.percent != null ? d.percent + "%" : "—",
    sub: ps.kind === "offline" ? "давно" : st.label,
    subColor: col,
  }));
  ring.imageSize = new Size(104, 104);
  main.addSpacer(12);
  const right = main.addStack();
  right.layoutVertically();
  statusBlock(right, ps, 17);
  right.addSpacer(5);
  statRow(right, "arrow.down.circle.fill", "Вход", watts(d.inputW), new Color("#32d6ff"));
  right.addSpacer(2);
  statRow(right, "arrow.up.circle.fill", "Выход", watts(d.outputW), new Color("#ff9f0a"));
  right.addSpacer(5);
  const ch = right.addImage(chartImage(d.history, 340, 52, col));
  ch.imageSize = new Size(170, 26);
  right.addSpacer(3);
  footer(right, d);
}

function large(w, d, st, col, ps) {
  header(w, d, st, col, 12);
  w.addSpacer(6);
  statusBlock(w, ps, 22, { box: true, fill: true });
  w.addSpacer(8);
  const top = w.addStack();
  top.centerAlignContent();
  const ring = top.addImage(ringImage(d.percent, col, 240, 20, {
    text: d.percent != null ? d.percent + "%" : "—",
    sub: ps.kind === "offline" ? "давно" : st.label,
    subColor: col,
  }));
  ring.imageSize = new Size(96, 96);
  top.addSpacer(14);
  const r = top.addStack();
  r.layoutVertically();
  statRow(r, "arrow.down.circle.fill", "Вход", watts(d.inputW), new Color("#32d6ff"));
  r.addSpacer(3);
  statRow(r, "arrow.up.circle.fill", "Выход", watts(d.outputW), new Color("#ff9f0a"));
  r.addSpacer(3);
  statRow(r, "clock.fill", st.mode === "charge" ? "До 100%" : "Хватит на",
          (st.eta || "—").replace(/^до 100% · |^хватит на /, ""), col);
  r.addSpacer(3);
  statRow(r, "thermometer.medium", "Темп.", d.tempC != null ? d.tempC + "°C" : "—", DIM);

  w.addSpacer(8);
  txt(w, "Заряд за 24 часа", Font.semiboldSystemFont(10), DIM);
  w.addSpacer(2);
  const ch = w.addImage(chartImage(d.history, 620, 120, col, { labels: true }));
  ch.imageSize = new Size(310, 60);

  w.addSpacer(6);
  const outs = outages24(d);
  const totalMin = outs.filter((o) => o.type === "off").reduce((a, o) => a + o.minutes, 0);
  txt(w, outs.length ? "Отключения за сутки" + (totalMin ? " · без света " + durMin(totalMin) : "") : "За сутки отключений не было",
      Font.semiboldSystemFont(10), DIM);
  for (const o of outs.slice(0, 3)) {
    const row = w.addStack();
    row.centerAlignContent();
    // startApprox/endApprox: real start/end unknown (gap in data), so the duration is a lower bound
    txt(row, (o.type === "off" ? "🔴 " : "🟠 нет связи ") + (o.startApprox ? "~" : "") + kyiv(o.start) + "–" +
        (o.end ? (o.endApprox ? "~" : "") + kyiv(o.end, true) : "сейчас"), Font.systemFont(11), WHITE);
    row.addSpacer();
    txt(row, (o.startApprox || o.endApprox ? "≥ " : "") + durMin(o.minutes), Font.semiboldRoundedSystemFont(11), o.end ? DIM : WHITE);
  }
  w.addSpacer();
  footer(w, d);
}

function lockCircular(w, d, st, ps) {
  const img = w.addImage(ringImage(d.percent, Color.white(), 120, 12, {
    text: d.percent != null ? String(d.percent) : "—",
    fontSize: 40,
    track: new Color("#ffffff", 0.25),
    sub: ps.short,
    subColor: Color.white(),
  }));
  img.imageSize = new Size(58, 58);
  img.centerAlignImage();
}

function lockRect(w, d, st, ps) {
  txt(w, ps.title + (ps.detail ? " · " + ps.detail : ""), Font.boldSystemFont(15), WHITE);
  w.addSpacer(2);
  const b = w.addImage(barImage(d.percent, 300, 10, Color.white()));
  b.imageSize = new Size(150, 5);
  w.addSpacer(2);
  const info = ps.kind === "off" && ps.runtime ? "хватит ~" + ps.runtime
    : ps.kind === "offline" ? "было" : st.mode === "charge" ? "+" + watts(d.inputW) : "";
  txt(w, (d.percent ?? "—") + "%" + (info && ps.kind !== "offline" ? " · " + info : ps.kind === "offline" ? " (последнее)" : ""),
      Font.systemFont(12), WHITE);
}

function lockInline(w, d, st, ps) {
  const s = (ps.kind === "on" ? "⚡︎ Свет есть" : ps.kind === "off" ? "Света нет " + ps.detail : ps.title) + " · " + (d.percent ?? "—") + "%";
  txt(w, s, Font.systemFont(12), WHITE);
}

// ---------- main ----------
const d = await load();
const st = state(d);
const ps = power(d);
const col = ps.kind === "offline" ? new Color("#8e8e93") : accent(d, st);
const family = config.widgetFamily || "medium";
const w = new ListWidget();
w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
w.url = "scriptable:///run/" + encodeURIComponent(Script.name());

if (family.startsWith("accessory")) {
  w.addAccessoryWidgetBackground = family !== "accessoryInline";
  if (family === "accessoryCircular") lockCircular(w, d, st, ps);
  else if (family === "accessoryRectangular") lockRect(w, d, st, ps);
  else lockInline(w, d, st, ps);
} else {
  w.backgroundGradient = bgGradient(st, ps);
  if (family === "small") { w.setPadding(12, 12, 10, 12); small(w, d, st, col, ps); }
  else if (family === "large" || family === "extraLarge") { w.setPadding(14, 16, 12, 16); large(w, d, st, col, ps); }
  else { w.setPadding(12, 14, 12, 14); medium(w, d, st, col, ps); }
}

if (config.runsInWidget) {
  Script.setWidget(w);
} else {
  const pick = await (async () => {
    const a = new Alert();
    a.title = "Предпросмотр";
    a.message = line1(ps) + (ps.extra ? "\n" + ps.extra : "");
    a.addAction("Маленький");
    a.addAction("Средний");
    a.addAction("Большой");
    a.addCancelAction("Закрыть");
    return await a.presentSheet();
  })();
  if (pick >= 0 && pick < 3) {
    const pw = new ListWidget();
    pw.backgroundGradient = bgGradient(st, ps);
    pw.url = w.url;
    if (pick === 0) { pw.setPadding(12, 12, 10, 12); small(pw, d, st, col, ps); await pw.presentSmall(); }
    if (pick === 1) { pw.setPadding(12, 14, 12, 14); medium(pw, d, st, col, ps); await pw.presentMedium(); }
    if (pick === 2) { pw.setPadding(14, 16, 12, 16); large(pw, d, st, col, ps); await pw.presentLarge(); }
  }
}
Script.complete();
