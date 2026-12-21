// Word cloud: aggregation, layout (no overlaps, stable positions) and PNG export.
import { isBlocked } from "./common.js";

export const CLOUD_FONT = '"Archivo", "Noto Kufi Arabic", "Noto Sans", "Noto Sans Hebrew", "Noto Sans Devanagari", ' +
  '"Noto Sans Thai", "Noto Sans JP", "Noto Sans KR", "Noto Sans SC", system-ui, sans-serif';

export const COLORS = { red: "#EC3013", ink: "#201E1D", paper: "#F3F2F2", grey: "#9B9797", mid: "#605D5D", light: "#C9C7C7", coral: "#ED5E48" };
const PALETTE = [COLORS.paper, COLORS.paper, COLORS.paper, COLORS.light, COLORS.grey, COLORS.coral, COLORS.red];

const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
export const isRtl = (s) => RTL.test(s);

export function hash(str) { let h = 2166136261; for (const c of str) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

// Group answers into phrases. Hidden and blocked phrases are left out.
export function aggregate(answers, hidden) {
  const m = new Map();
  for (const a of answers.values()) {
    if (!a.key || hidden.has(a.key) || isBlocked(a.key)) continue;
    let p = m.get(a.key);
    if (!p) { p = { key: a.key, text: a.text, count: 0, first: a.ts, last: a.ts }; m.set(a.key, p); }
    p.count++;
    if (a.ts < p.first) { p.first = a.ts; p.text = a.text; }
    if (a.ts > p.last) p.last = a.ts;
  }
  return [...m.values()];
}

// Most popular phrases, plus the newest ones so every new voice gets its moment on the wall.
export function selectForDisplay(phrases, maxTop = 110, maxRecent = 20) {
  const byCount = [...phrases].sort((a, b) => b.count - a.count || a.first - b.first);
  const chosen = byCount.slice(0, maxTop);
  const inSet = new Set(chosen.map((p) => p.key));
  const recent = [...phrases].sort((a, b) => b.last - a.last).filter((p) => !inSet.has(p.key)).slice(0, maxRecent);
  return chosen.concat(recent);
}

const measureCanvas = document.createElement("canvas");
const mctx = measureCanvas.getContext("2d");

// items: ordered by priority. prev: Map key -> {cx, cy, size}. Returns Map key -> placement.
export function layoutCloud(items, W, H, prev = new Map()) {
  const maxC = Math.max(1, ...items.map((p) => p.count));
  let scale = 1, best = null;
  for (let attempt = 0; attempt < 7; attempt++) {
    const res = tryLayout(items, W, H, prev, maxC, scale);
    if (!best || res.placedCount > best.placedCount) best = res;
    if (res.ok) return res.map;
    scale *= 0.87;
  }
  return best.map;
}

function tryLayout(items, W, H, prev, maxC, scale) {
  const CELL = 5;
  const cols = Math.ceil(W / CELL), rows = Math.ceil(H / CELL);
  const grid = new Uint8Array(cols * rows);
  const map = new Map();
  const minS = Math.max(16, H * 0.048) * scale;
  const maxS = Math.max(minS * 1.5, H * 0.19 * scale);
  const step = Math.max(2, Math.min(W, H) / 220);
  const ax = Math.sqrt(W / H), ay = 1 / ax;
  let placedCount = 0, topMissing = 0;

  const free = (x0, y0, x1, y1) => {
    if (x0 < 0 || y0 < 0 || x1 > W || y1 > H) return false;
    const c0 = Math.floor(x0 / CELL), c1 = Math.ceil(x1 / CELL), r0 = Math.floor(y0 / CELL), r1 = Math.ceil(y1 / CELL);
    for (let r = r0; r < r1; r++) { const off = r * cols; for (let c = c0; c < c1; c++) if (grid[off + c]) return false; }
    return true;
  };
  const mark = (x0, y0, x1, y1) => {
    const c0 = Math.floor(x0 / CELL), c1 = Math.ceil(x1 / CELL), r0 = Math.floor(y0 / CELL), r1 = Math.ceil(y1 / CELL);
    for (let r = r0; r < r1; r++) { const off = r * cols; for (let c = c0; c < c1; c++) grid[off + c] = 1; }
  };

  items.forEach((p, i) => {
    const t = maxC > 1 ? Math.sqrt((p.count - 1) / (maxC - 1)) : 0.15;
    let size = Math.round((minS + (maxS - minS) * t) / 2) * 2;
    const weight = t > 0.45 ? 800 : 650;
    mctx.font = `${weight} ${size}px ${CLOUD_FONT}`;
    let w = mctx.measureText(p.text).width;
    if (w + size * 0.6 > W * 0.96) { size = Math.floor(size * (W * 0.96) / (w + size * 0.6)); mctx.font = `${weight} ${size}px ${CLOUD_FONT}`; w = mctx.measureText(p.text).width; }
    const bw = w + size * 0.55, bh = size * 1.38;
    const old = prev.get(p.key);
    const h = hash(p.key);
    const cx0 = old ? old.cx : W / 2 + ((h % 41) - 20) * (W / 900);
    const cy0 = old ? old.cy : H / 2 + (((h >> 8) % 21) - 10) * (H / 600);
    let placed = null;
    const maxR = Math.max(W, H);
    for (let k = 0, a = (h % 628) / 100; k < 4000; k++, a += 0.21) {
      const r = k === 0 ? 0 : step * a * 0.9;
      if (r > maxR) break;
      const cx = cx0 + r * Math.cos(a) * ax, cy = cy0 + r * Math.sin(a) * ay;
      const x0 = cx - bw / 2, y0 = cy - bh / 2;
      if (free(x0, y0, x0 + bw, y0 + bh)) { placed = { cx, cy, x: x0, y: y0, w: bw, h: bh }; break; }
    }
    if (!placed) { if (i < 25) topMissing++; return; }
    mark(placed.x + size * 0.12, placed.y + size * 0.08, placed.x + bw - size * 0.12, placed.y + bh - size * 0.08);
    placedCount++;
    const color = i === 0 ? COLORS.red : PALETTE[h % PALETTE.length];
    map.set(p.key, { ...placed, size, weight, color, text: p.text, count: p.count, rank: i });
  });
  const ok = topMissing === 0 && placedCount >= items.length * 0.92;
  return { map, ok, placedCount };
}

// Draw a finished picture of the cloud (for the archive, slides or social media).
export function renderCloudPNG({ phrases, total, width = 1920, height = 1080 }) {
  const cv = document.createElement("canvas");
  cv.width = width; cv.height = height;
  const ctx = cv.getContext("2d");
  ctx.fillStyle = COLORS.ink; ctx.fillRect(0, 0, width, height);
  const pad = width * 0.045;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = COLORS.paper; ctx.font = `900 ${height * 0.045}px ${CLOUD_FONT}`;
  ctx.textAlign = "left"; ctx.fillText("ISAPA", pad, pad + height * 0.04);
  ctx.fillStyle = COLORS.grey; ctx.font = `700 ${height * 0.032}px ${CLOUD_FONT}`;
  ctx.textAlign = "right"; ctx.fillText("1977—2027", width - pad, pad + height * 0.04);
  ctx.textAlign = "center"; ctx.fillStyle = COLORS.paper; ctx.font = `800 ${height * 0.05}px ${CLOUD_FONT}`;
  ctx.fillText("What is ISAPA to you?", width / 2, pad + height * 0.05);
  ctx.fillStyle = COLORS.grey; ctx.font = `700 ${height * 0.034}px ${CLOUD_FONT}`;
  ctx.direction = "rtl"; ctx.fillText("شو بتعنيلك ISAPA؟", width / 2, pad + height * 0.105); ctx.direction = "ltr";
  const top = height * 0.2, bottom = height * 0.1, cw = width - pad * 2, ch = height - top - bottom;
  const map = layoutCloud(selectForDisplay(phrases, 140, 0), cw, ch);
  ctx.textBaseline = "middle";
  for (const p of map.values()) {
    ctx.fillStyle = p.color; ctx.font = `${p.weight} ${p.size}px ${CLOUD_FONT}`;
    ctx.direction = isRtl(p.text) ? "rtl" : "ltr";
    ctx.fillText(p.text, pad + p.cx, top + p.cy);
    ctx.direction = "ltr";
  }
  ctx.textBaseline = "alphabetic"; ctx.textAlign = "left"; ctx.fillStyle = COLORS.grey;
  ctx.font = `600 ${height * 0.024}px ${CLOUD_FONT}`;
  ctx.fillText(`${total.toLocaleString("en")} voices · ISAPA 2027 · Amman`, pad, height - pad * 0.7);
  ctx.textAlign = "right"; ctx.fillStyle = COLORS.red; ctx.font = `900 ${height * 0.03}px ${CLOUD_FONT}`;
  ctx.fillText("50 VOICES", width - pad, height - pad * 0.7);
  return new Promise((res) => cv.toBlob(res, "image/png"));
}
