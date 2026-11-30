// Anker SOLIX widget for Scriptable (iOS) — v2
// Sizes: small, medium, large, lock screen (circular, rectangular, inline).
// Data is published by your server every 5 minutes to GitHub.

const API_URL = "https://api.github.com/repos/ugenyng/anker-widget-data/contents/anker.json?ref=main";
const RAW_URL = "https://raw.githubusercontent.com/ugenyng/anker-widget-data/main/anker.json";
const STALE_MIN = 20;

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

function bgGradient(st) {
  const g = new LinearGradient();
  g.locations = [0, 1];
  g.colors =
    st.mode === "charge"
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
      if ((b[2] || 0) > (b[3] || 0) + 5) {
        ctx.setFillColor(new Color("#32d6ff", 0.1));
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
    const df = new DateFormatter();
    df.dateFormat = "HH:mm";
    for (const k of [0, 6, 12, 18, 24]) {
      const t = t0 + (k / 24) * span;
      const x = Math.min(w - 26, Math.max(0, X(t) - 13));
      ctx.setTextAlignedLeft();
      ctx.drawTextInRect(k === 24 ? "сейчас" : df.string(new Date(t * 1000)), new Rect(x, h - 12, 34, 12));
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

// ---------- layouts ----------
function small(w, d, st, col) {
  header(w, d, st, col, 11);
  w.addSpacer(4);
  const row = w.addStack();
  row.addSpacer();
  const ring = row.addImage(ringImage(d.percent, col, 180, 16, {
    text: d.percent != null ? d.percent + "%" : "—",
    sub: st.mode === "charge" ? "+" + watts(d.inputW) : st.mode === "discharge" ? "−" + watts(d.outputW) : "",
    subColor: col,
  }));
  ring.imageSize = new Size(86, 86);
  row.addSpacer();
  w.addSpacer(4);
  const l = w.addStack();
  l.addSpacer();
  txt(l, st.eta || st.label, Font.semiboldSystemFont(10), st.eta ? WHITE : DIM);
  l.addSpacer();
  w.addSpacer(2);
  const fs = w.addStack();
  fs.addSpacer();
  footer(fs, d);
  fs.addSpacer();
}

function medium(w, d, st, col) {
  const main = w.addStack();
  main.centerAlignContent();
  const left = main.addStack();
  left.layoutVertically();
  left.centerAlignContent();
  const ring = left.addImage(ringImage(d.percent, col, 220, 18, {
    text: d.percent != null ? d.percent + "%" : "—",
    sub: st.label,
    subColor: col,
  }));
  ring.imageSize = new Size(108, 108);
  main.addSpacer(14);
  const right = main.addStack();
  right.layoutVertically();
  header(right, d, st, col, 12);
  right.addSpacer(6);
  statRow(right, "arrow.down.circle.fill", "Вход", watts(d.inputW), new Color("#32d6ff"));
  right.addSpacer(3);
  statRow(right, "arrow.up.circle.fill", "Выход", watts(d.outputW), new Color("#ff9f0a"));
  right.addSpacer(3);
  statRow(right, "clock.fill", st.mode === "charge" ? "До 100%" : "Хватит на",
          (st.eta || "—").replace(/^до 100% · |^хватит на /, ""), col);
  right.addSpacer(6);
  const ch = right.addImage(chartImage(d.history, 340, 56, col));
  ch.imageSize = new Size(170, 28);
  right.addSpacer(3);
  footer(right, d);
}

function large(w, d, st, col) {
  header(w, d, st, col, 13);
  w.addSpacer(8);
  const top = w.addStack();
  top.centerAlignContent();
  const ring = top.addImage(ringImage(d.percent, col, 260, 20, {
    text: d.percent != null ? d.percent + "%" : "—",
    sub: st.label,
    subColor: col,
  }));
  ring.imageSize = new Size(124, 124);
  top.addSpacer(14);
  const r = top.addStack();
  r.layoutVertically();
  txt(r, st.eta || "—", Font.boldRoundedSystemFont(15), WHITE, 2);
  r.addSpacer(6);
  statRow(r, "arrow.down.circle.fill", "Вход", watts(d.inputW), new Color("#32d6ff"));
  r.addSpacer(3);
  statRow(r, "arrow.up.circle.fill", "Выход", watts(d.outputW), new Color("#ff9f0a"));
  r.addSpacer(3);
  if (d.energyWh) {
    statRow(r, "battery.75", "В батарее", (d.energyWh / 1000).toFixed(2).replace(".", ",") + " кВт·ч", col);
    r.addSpacer(3);
  }
  statRow(r, "thermometer.medium", "Темп.", d.tempC != null ? d.tempC + "°C" : "—", DIM);

  w.addSpacer(10);
  // ports
  const ports = w.addStack();
  const port = (icon, label, val, on) => {
    const s = ports.addStack();
    s.layoutVertically();
    s.backgroundColor = new Color("#ffffff", on ? 0.1 : 0.05);
    s.cornerRadius = 10;
    s.setPadding(6, 8, 6, 8);
    const t = s.addStack();
    t.centerAlignContent();
    sym(t, icon, 10, on ? WHITE : FAINT);
    t.addSpacer(3);
    txt(t, label, Font.semiboldSystemFont(10), on ? DIM : FAINT);
    txt(s, watts(val), Font.semiboldRoundedSystemFont(12), on ? WHITE : FAINT);
    ports.addSpacer(6);
  };
  port("poweroutlet.type.f.fill", "AC", d.acOutW, (d.acOutW || 0) > 0);
  port("cable.connector", "USB-C", d.usbcOutW, (d.usbcOutW || 0) > 0);
  port("cable.connector.horizontal", "USB-A", d.usbaOutW, (d.usbaOutW || 0) > 0);
  port("car.fill", "Авто", d.carOutW, (d.carOutW || 0) > 0);

  w.addSpacer(10);
  txt(w, "Заряд за 24 часа", Font.semiboldSystemFont(10), DIM);
  w.addSpacer(3);
  const ch = w.addImage(chartImage(d.history, 620, 150, col, { labels: true }));
  ch.imageSize = new Size(310, 75);
  w.addSpacer();
  footer(w, d);
}

function lockCircular(w, d, st) {
  const img = w.addImage(ringImage(d.percent, Color.white(), 120, 12, {
    text: d.percent != null ? String(d.percent) : "—",
    fontSize: 40,
    track: new Color("#ffffff", 0.25),
    sub: st.mode === "charge" ? "⚡︎" : "%",
    subColor: Color.white(),
  }));
  img.imageSize = new Size(58, 58);
  img.centerAlignImage();
}

function lockRect(w, d, st) {
  const t = w.addStack();
  t.centerAlignContent();
  sym(t, st.mode === "charge" ? "bolt.fill" : "battery.75", 12, WHITE);
  t.addSpacer(4);
  txt(t, (d.percent ?? "—") + "%", Font.boldRoundedSystemFont(20), WHITE);
  t.addSpacer(6);
  txt(t, st.mode === "charge" ? "+" + watts(d.inputW) : st.mode === "discharge" ? "−" + watts(d.outputW) : "", Font.semiboldSystemFont(11), WHITE);
  w.addSpacer(3);
  const b = w.addImage(barImage(d.percent, 300, 12, Color.white()));
  b.imageSize = new Size(150, 6);
  w.addSpacer(3);
  txt(w, st.eta || "Anker · " + ago(d.updatedAt), Font.systemFont(11), WHITE);
}

function lockInline(w, d, st) {
  const s = (st.mode === "charge" ? "⚡︎ " : "🔋 ") + (d.percent ?? "—") + "%" + (st.eta ? " · " + st.eta.replace(/^до 100% · |^хватит на /, "") : "");
  txt(w, s, Font.systemFont(12), WHITE);
}

// ---------- main ----------
const d = await load();
const st = state(d);
const col = accent(d, st);
const family = config.widgetFamily || "medium";
const w = new ListWidget();
w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
w.url = "scriptable:///run/" + encodeURIComponent(Script.name());

if (family.startsWith("accessory")) {
  w.addAccessoryWidgetBackground = family !== "accessoryInline";
  if (family === "accessoryCircular") lockCircular(w, d, st);
  else if (family === "accessoryRectangular") lockRect(w, d, st);
  else lockInline(w, d, st);
} else {
  w.backgroundGradient = bgGradient(st);
  if (family === "small") { w.setPadding(12, 12, 10, 12); small(w, d, st, col); }
  else if (family === "large" || family === "extraLarge") { w.setPadding(16, 16, 14, 16); large(w, d, st, col); }
  else { w.setPadding(12, 14, 12, 14); medium(w, d, st, col); }
}

if (config.runsInWidget) {
  Script.setWidget(w);
} else {
  const pick = await (async () => {
    const a = new Alert();
    a.title = "Предпросмотр";
    a.addAction("Маленький");
    a.addAction("Средний");
    a.addAction("Большой");
    a.addCancelAction("Закрыть");
    return await a.presentSheet();
  })();
  const fams = ["small", "medium", "large"];
  if (pick >= 0 && pick < 3) {
    const pw = new ListWidget();
    pw.backgroundGradient = bgGradient(st);
    pw.url = w.url;
    if (pick === 0) { pw.setPadding(12, 12, 10, 12); small(pw, d, st, col); await pw.presentSmall(); }
    if (pick === 1) { pw.setPadding(12, 14, 12, 14); medium(pw, d, st, col); await pw.presentMedium(); }
    if (pick === 2) { pw.setPadding(16, 16, 14, 16); large(pw, d, st, col); await pw.presentLarge(); }
  }
}
Script.complete();
