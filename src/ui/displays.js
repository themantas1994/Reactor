// Control-room CRT screens: canvas 2D only. SCREENS[id].draw(ctx, sim, t); t = real seconds (flashing / flow animation).
// Dense static artwork (instrument grids, P-T map) is cached offscreen; missing or non-finite values read as ---.

import { plan, demand, netDemand, clock, BAND } from '../sim/grid.js';
import { weatherAt, season } from '../sim/weather.js';
const C = {
  bg: '#070a0d', panel: '#0d1218', edge: '#2a3440', wall: '#8592a3', dry: '#161d26', text: '#c9d4df', dim: '#8593a4', val: '#eefaff',
  title: '#12306b', green: '#2fc45e', red: '#ee3b30', amber: '#f4a900', yellow: '#f2e033', orange: '#f27a1a', cyan: '#35d3e8', grey: '#5a6570',
};
const FONT = 'Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace';
const font = (px, bold = true) => `${bold ? 'bold ' : ''}${px}px ${FONT}`;

// ---------- data access ----------
const num = (x) => (x === true ? 1 : x === false ? 0 : typeof x === 'number' && Number.isFinite(x) ? x : NaN);
const tag = (S, k) => num(S?.tags?.[k]);
const ctl = (S, k) => num(S?.ctl?.[k]);
const first = (...v) => v.find((x) => Number.isFinite(x)) ?? NaN;
const nz = (x, d = 0) => (Number.isFinite(x) ? x : d);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const fmt = (v, dec = 0) => (Number.isFinite(v) ? (Math.abs(v) >= 1e5 || (v !== 0 && Math.abs(v) < 1e-3) ? v.toExponential(1) : v.toFixed(dec)) : '---');
export const hms = (s) => {
  if (!Number.isFinite(s)) return '--:--:--';
  s = Math.max(0, Math.floor(s));
  return [s / 3600, (s / 60) % 60, s % 60].map((x) => String(Math.floor(x)).padStart(2, '0')).join(':');
};
const flash = (t, hz = 2) => Math.floor(nz(t) * hz * 2) % 2 === 0;
// equipment state of a control: 0 stopped/closed, 1 running/open, 2 between, 3 fault
const state = (S, id) => {
  const st = tag(S, id + '.st');
  if (Number.isFinite(st)) return st;
  const out = tag(S, id + '.out');
  return Number.isFinite(out) ? (out > 1 ? 1 : 0) : NaN;
};
const stColor = (st, t) => (st === 1 ? C.red : st === 0 ? C.green : st === 2 ? C.yellow : st === 3 ? (flash(t) ? C.amber : '#7a5400') : C.grey);

// liquid colour by temperature
const STOPS = [[10, 38, 84, 220], [70, 30, 170, 225], [135, 30, 175, 90], [200, 205, 200, 30], [270, 238, 128, 20], [340, 228, 42, 36]];
const LUT = Array.from({ length: 67 }, (_, i) => {
  const T = 10 + i * 5;
  let k = 1;
  while (k < STOPS.length - 1 && T > STOPS[k][0]) k++;
  const a = STOPS[k - 1], b = STOPS[k], f = clamp((T - a[0]) / (b[0] - a[0]), 0, 1);
  return `rgb(${[1, 2, 3].map((j) => Math.round(a[j] + (b[j] - a[j]) * f)).join(',')})`;
});
export const tempColor = (T) => (Number.isFinite(T) ? LUT[clamp(Math.round((T - 10) / 5), 0, LUT.length - 1)] : '#3a6a90');

// signed kg/s of a network junction (topology.js name); falls back when the tag is not published
const J = (name, alt) => (S) => { const v = tag(S, 'j.' + name); return Number.isFinite(v) ? v : typeof alt === 'function' ? alt(S) : alt ? tag(S, alt) : 0; };
const jsum = (...f) => (S) => f.reduce((a, g) => a + nz(g(S)), 0);

// ---------- primitives ----------
function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  if (typeof document !== 'undefined') { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  return null;
}
const layers = new Map();
function layer(ctx, key, w, h, paint) {
  let c = layers.get(key);
  if (c === undefined) {
    c = makeCanvas(w, h);
    if (c) paint(c.getContext('2d'));
    layers.set(key, c);
  }
  if (c) ctx.drawImage(c, 0, 0);
  else { ctx.save(); paint(ctx); ctx.restore(); }
}
function text(ctx, s, x, y, px = 16, color = C.text, align = 'left', bold = true) {
  ctx.font = font(px, bold); ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(s, x, y);
}
const rect = (ctx, x, y, w, h, fill, stroke, lw = 1) => {
  if (fill) { ctx.fillStyle = fill; ctx.fillRect(x, y, w, h); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.strokeRect(x, y, w, h); }
};
function line(ctx, pts, color, lw = 2) {
  ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  ctx.stroke();
}
// value readout: caption above a boxed numeral, centred on x, top at y
function readout(ctx, x, y, w, label, value, unit = '', px = 20, color = C.val) {
  if (label) {
    const lw = label.length * 8.3 + 6;
    rect(ctx, x - lw / 2, y - 1, lw, 16, C.bg);
    text(ctx, label, x, y + 7, 15, C.text, 'center');
  }
  const by = label ? y + 16 : y, h = px + 8;
  rect(ctx, x - w / 2, by, w, h, '#020406', C.edge);
  ctx.font = font(px);
  const uw = unit ? unit.length * 8.4 + 4 : 0;
  text(ctx, value, x + w / 2 - 5 - uw, by + h / 2 + 1, px, value === '---' ? C.dim : color, 'right');
  if (unit) text(ctx, unit, x + w / 2 - 4, by + h / 2 + 2, 15, C.dim, 'right');
}
function titleBar(ctx, sim, w, title, px = 24) {
  rect(ctx, 0, 0, w, 40, C.title);
  rect(ctx, 0, 40, w, 2, '#3b63b8');
  text(ctx, title, 14, 21, px, '#ffffff');
  const sp = num(sim?.speed);
  text(ctx, `${sp > 1 ? `x${sp}   ` : ''}SIM ${hms(num(sim?.time))}`, w - 14, 21, 20, '#cfe0ff', 'right');
}
let stipple;
function steamPattern(ctx) {
  if (stipple === undefined) {
    const c = makeCanvas(8, 8);
    if (!c || !ctx.createPattern) return (stipple = null);
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(215,228,240,0.55)';
    g.fillRect(1, 1, 2, 2); g.fillRect(5, 5, 2, 2);
    stipple = ctx.createPattern(c, 'repeat');
  }
  return stipple;
}
const gasColor = (air) => {
  const s = 1 - clamp(nz(air, 1), 0, 1);
  return `rgb(${Math.round(20 + 34 * s)},${Math.round(27 + 39 * s)},${Math.round(36 + 46 * s)})`;
};
const fluid = (S, n) => ({ lvl: clamp(nz(tag(S, n + '.lvl')) / 100, 0, 1), t: tag(S, n + '.t'), air: tag(S, n + '.air') });

// ---------- mimic engine ----------
// pipe: {n: node, pts: [[x,y],...] in flow direction, d: bore px, z: draw layer, q: S => kg/s, nom}
const P = (n, pts, o = {}) => ({ n, pts, d: 12, z: 1, nom: 100, ph: 0, last: null, ...o });
function drawPipes(ctx, S, pipes, t) {
  const pat = steamPattern(ctx);
  const zs = [...new Set(pipes.map((p) => p.z))].sort((a, b) => a - b);
  ctx.lineJoin = 'miter'; ctx.lineCap = 'butt';
  for (const z of zs) {
    const layerPipes = pipes.filter((p) => p.z === z);
    for (const p of layerPipes) line(ctx, p.pts, C.wall, p.d + 4);
    for (const p of layerPipes) {
      const f = (p.f = p.n ? fluid(S, p.n) : { lvl: p.wet?.(S) ? 1 : 0, t: p.temp?.(S), air: 1 });
      line(ctx, p.pts, gasColor(f.air), p.d);
      if (pat && f.lvl < 0.99 && nz(f.air, 1) < 0.5) line(ctx, p.pts, pat, p.d);
    }
    for (const p of layerPipes) {
      const { lvl, t: T } = p.f;
      if (lvl <= 0.005) continue;
      ctx.fillStyle = tempColor(T);
      const r = p.d / 2;
      for (let i = 1; i < p.pts.length; i++) {
        const [x1, y1] = p.pts[i - 1], [x2, y2] = p.pts[i];
        if (y1 === y2) {
          const a = Math.min(x1, x2), b = Math.max(x1, x2), h = Math.max(2, lvl * p.d);
          const li = x1 < x2 ? i - 1 : i, ri = x1 < x2 ? i : i - 1, end = p.pts.length - 1;
          const left = li === 0 || li === end ? 0 : r, right = ri === 0 || ri === end ? 0 : r;
          ctx.fillRect(a - left, y1 + r - h, b - a + left + right, h);
        } else {
          const bot = Math.max(y1, y2), h = lvl * Math.abs(y2 - y1);
          ctx.fillRect(x1 - r, bot - h, p.d, h);
        }
      }
    }
    for (const p of layerPipes) chevrons(ctx, S, p, t);
  }
}
function chevrons(ctx, S, p, t) {
  const q = nz(p.q?.(S));
  const dt = p.last === null ? 0 : clamp(t - p.last, 0, 0.2);
  p.last = t;
  if (Math.abs(q) < p.nom * 0.004) return;
  const dir = Math.sign(q), speed = 18 + 110 * Math.min(1, Math.abs(q) / p.nom), gap = 46;
  p.ph = (((p.ph + dir * speed * dt) % gap) + gap) % gap;
  const s = Math.max(4, p.d * 0.3);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = p.d > 16 ? 3 : 2; ctx.beginPath();
  let off = p.ph;
  for (let i = 1; i < p.pts.length; i++) {
    const [x1, y1] = p.pts[i - 1], [x2, y2] = p.pts[i];
    const len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len;
    for (; off < len; off += gap) {
      if (off < s || off > len - s) continue;
      const x = x1 + ux * off, y = y1 + uy * off, bx = x - ux * s * dir, by = y - uy * s * dir;
      ctx.moveTo(bx - uy * s, by + ux * s); ctx.lineTo(x, y); ctx.lineTo(bx + uy * s, by - ux * s);
    }
    off -= len;
  }
  ctx.stroke();
}
// vessel: rectangle with domed ends (rt top radius, rb bottom radius) or explicit path
function vesselPath(ctx, v) {
  const { x, y, w, h } = v, rt = v.rt ?? 8, rb = v.rb ?? 8;
  ctx.beginPath();
  ctx.moveTo(x, y + rt);
  ctx.quadraticCurveTo(x, y, x + Math.min(rt, w / 2), y);
  ctx.lineTo(x + w - Math.min(rt, w / 2), y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rt);
  ctx.lineTo(x + w, y + h - rb);
  ctx.quadraticCurveTo(x + w, y + h, x + w - Math.min(rb, w / 2), y + h);
  ctx.lineTo(x + Math.min(rb, w / 2), y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rb);
  ctx.closePath();
}
function vessel(ctx, S, v) {
  const f = v.f ? v.f(S) : fluid(S, v.n);
  const pat = steamPattern(ctx);
  ctx.save();
  vesselPath(ctx, v);
  ctx.fillStyle = gasColor(f.air); ctx.fill();
  ctx.clip();
  const h = f.lvl * v.h;
  if (pat && f.lvl < 0.99 && nz(f.air, 1) < 0.5) { ctx.fillStyle = pat; ctx.fillRect(v.x, v.y, v.w, v.h - h); }
  if (h > 0.5) {
    ctx.fillStyle = tempColor(f.t); ctx.fillRect(v.x, v.y + v.h - h, v.w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fillRect(v.x, v.y + v.h - h, v.w, f.lvl < 0.995 ? 2 : 0);
  }
  ctx.restore();
  vesselPath(ctx, v);
  ctx.strokeStyle = C.wall; ctx.lineWidth = v.wall ?? 3; ctx.stroke();
}
function pump(ctx, S, id, x, y, r, dir, t) {
  const st = state(S, id);
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = stColor(st, t); ctx.fill();
  ctx.strokeStyle = '#e8eef4'; ctx.lineWidth = 2; ctx.stroke();
  const a = { r: 0, d: Math.PI / 2, l: Math.PI, u: -Math.PI / 2 }[dir] ?? 0;
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const b = a + (i * Math.PI * 2) / 3, px = x + Math.cos(b) * r * 0.72, py = y + Math.sin(b) * r * 0.72;
    i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
  }
  ctx.closePath(); ctx.fillStyle = '#05080b'; ctx.fill();
}
function bowtie(ctx, x, y, color, vert, s = 11) {
  const h = s * 0.7;
  ctx.beginPath();
  if (vert) { ctx.moveTo(x - h, y - s); ctx.lineTo(x + h, y - s); ctx.lineTo(x - h, y + s); ctx.lineTo(x + h, y + s); }
  else { ctx.moveTo(x - s, y - h); ctx.lineTo(x - s, y + h); ctx.lineTo(x + s, y - h); ctx.lineTo(x + s, y + h); }
  ctx.closePath(); ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = '#e8eef4'; ctx.lineWidth = 1.5; ctx.stroke();
}
const valve = (ctx, S, id, x, y, t, vert, s) => bowtie(ctx, x, y, stColor(state(S, id), t), vert, s);
const valveWhen = (ctx, open, x, y, vert, s) => bowtie(ctx, x, y, open === undefined ? C.grey : open ? C.red : C.green, vert, s);
function heatx(ctx, x, y, w, h, label) {
  rect(ctx, x - w / 2, y - h / 2, w, h, '#10161e', C.wall, 2);
  const pts = [];
  for (let i = 0; i <= 8; i++) pts.push([x - w / 2 + 6 + ((w - 12) * i) / 8, y + (i % 2 ? -1 : 1) * (h / 2 - 7)]);
  line(ctx, pts, '#c9d4df', 2);
  if (label) text(ctx, label, x, y - h / 2 - 10, 14, C.dim, 'center');
}
const flowArrow = (ctx, x, y, dir = 'r') => {
  const [ux, uy] = { r: [1, 0], l: [-1, 0], u: [0, -1], d: [0, 1] }[dir];
  ctx.beginPath(); ctx.moveTo(x + ux * 9, y + uy * 9); ctx.lineTo(x - uy * 7, y + ux * 7); ctx.lineTo(x + uy * 7, y - ux * 7);
  ctx.closePath(); ctx.fillStyle = C.wall; ctx.fill();
};
function legend(ctx, x, y) {
  text(ctx, 'LIQUID °C', x, y + 7, 14, C.dim);
  for (let i = 0; i < 34; i++) rect(ctx, x + 84 + i * 6, y, 6, 14, tempColor(10 + i * 10));
  for (const v of [10, 100, 200, 300]) text(ctx, String(v), x + 84 + ((v - 10) / 10) * 6, y + 26, 14, C.dim, 'center');
}

// ---------- history ----------
const HIST_KEYS = ['tavg', 'pzr.p', 'pzr.lvl', 'subcool', 'nis.pr', 'pwr.th', 'boron', 'reactivity', 'sg1.lvl', 'sg2.lvl', 'SH.p', 'cond.p', 'turb.rpm', 'gen.mw', 'turb.vib', 'fw.t', 'nis.sr', 'nis.ir', 'th1'];
const hist = { t: [], d: Object.fromEntries(HIST_KEYS.map((k) => [k, []])) };
const HIST_DT = 5, HIST_N = 360;
const oneOverM = { c0: NaN, pts: [], x: NaN, since: 0 };
function sample(S) {
  const now = num(S?.time);
  if (!Number.isFinite(now)) return;
  const last = hist.t[hist.t.length - 1];
  if (last !== undefined && now < last) {
    hist.t.length = 0; for (const k of HIST_KEYS) hist.d[k].length = 0;
    oneOverM.pts.length = 0; oneOverM.c0 = oneOverM.x = NaN;
  } else if (last !== undefined && now - last < HIST_DT) return;
  hist.t.push(now);
  for (const k of HIST_KEYS) hist.d[k].push(tag(S, k));
  if (hist.t.length > HIST_N) { hist.t.shift(); for (const k of HIST_KEYS) hist.d[k].shift(); }
  // 1/M: one point each time the rods have moved and then sat still for 30 s
  const cps = first(tag(S, 'nis.sr'), num(S.core?.cps));
  const x = ['SA', 'SB', 'CA', 'CB', 'CC', 'CD'].reduce((a, b) => a + tag(S, 'bank.' + b), 0);
  if (!(cps > 0) || !Number.isFinite(x)) return;
  if (x !== oneOverM.x) { oneOverM.x = x; oneOverM.since = now; return; }
  if (now - oneOverM.since < 30) return;
  const prev = oneOverM.pts[oneOverM.pts.length - 1];
  if (prev && Math.abs(prev.x - x) < 4) return;
  if (!(oneOverM.c0 > 0)) oneOverM.c0 = cps;
  oneOverM.pts.push({ x, y: oneOverM.c0 / cps });
  if (oneOverM.pts.length > 60) oneOverM.pts.shift();
}
// strip chart of hist key inside a box
function strip(ctx, x, y, w, h, key, o) {
  const { min, max, log, color = C.cyan, span = HIST_DT * HIST_N } = o;
  const Y = (v) => y + h - clamp(log ? (Math.log10(Math.max(v, min)) - Math.log10(min)) / (Math.log10(max) - Math.log10(min)) : (v - min) / (max - min), 0, 1) * h;
  const d = hist.d[key], n = hist.t.length, end = hist.t[n - 1];
  ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.beginPath();
  let pen = false;
  for (let i = 0; i < n; i++) {
    const v = d[i];
    if (!Number.isFinite(v)) { pen = false; continue; }
    const px = x + w - ((end - hist.t[i]) / span) * w;
    if (px < x) continue;
    pen ? ctx.lineTo(px, Y(v)) : ctx.moveTo(px, Y(v));
    pen = true;
  }
  ctx.stroke();
}
function gridBox(ctx, x, y, w, h, nx = 6, ny = 4) {
  rect(ctx, x, y, w, h, '#030507');
  ctx.strokeStyle = '#1a232e'; ctx.lineWidth = 1; ctx.beginPath();
  for (let i = 1; i < nx; i++) { ctx.moveTo(x + (w * i) / nx, y); ctx.lineTo(x + (w * i) / nx, y + h); }
  for (let i = 1; i < ny; i++) { ctx.moveTo(x, y + (h * i) / ny); ctx.lineTo(x + w, y + (h * i) / ny); }
  ctx.stroke();
  rect(ctx, x, y, w, h, null, C.edge, 2);
}

// ---------- PRIMARY mimic ----------
const loopQ = (k) => (S) => tag(S, `loop${k}.flow`);
const coreQ = (S) => nz(tag(S, 'loop1.flow')) + nz(tag(S, 'loop2.flow'));
const accQ = (k) => (S) => first(tag(S, `acc${k}.flow`), ctl(S, 'ACC_ISO') !== 0 && tag(S, `ACC${k}.p`) > tag(S, 'pzr.p') + 0.05 && tag(S, `ACC${k}.lvl`) > 1 ? 80 : 0);
const open = (S, id) => state(S, id) === 1;
const porvQ = (k) => (S) => (open(S, 'PORV' + k) && open(S, 'PBLK' + k) ? 30 : 0);
const sprayQ = (S) => (nz(tag(S, 'PZR_SPR.out')) / 100) * (nz(tag(S, 'loop1.flow') + tag(S, 'loop2.flow')) > 100 ? 30 : 0);
const csQ = (S) => (open(S, 'CSP1') || open(S, 'CSP2') ? 80 : 0);
const running = (S, a, b) => open(S, a) || open(S, b);
const rhrFrom = (k) => (S) => (ctl(S, 'RHR_SRC') === k ? tag(S, 'rhr.flow') : 0);

const loopPipes = (k, X) => {
  const o = { d: 24, z: 4, nom: 4500 }, q = (j) => ({ ...o, q: J(j + k, loopQ(k)) });
  return [
    P('HL' + k, [[X(572), 390], [X(360), 390], [X(360), 545], [X(276), 545]], q('HLN')),
    P('SGA' + k, [[X(276), 545], [X(230), 545], [X(230), 260], [X(190), 260]], { ...q('SGI'), d: 18 }),
    P('SGB' + k, [[X(190), 260], [X(150), 260], [X(150), 562]], { ...q('UBEND'), d: 18 }),
    P('XL' + k, [[X(150), 562], [X(150), 650], [X(400), 650]], q('SGO')),
    P('CL' + k, [[X(440), 650], [X(470), 650], [X(470), 470], [X(532), 470]], q('CLN')),
  ];
};
const id_ = (x) => x, mir = (x) => 1280 - x;
const PRI_PIPES = [
  ...loopPipes(2, id_), ...loopPipes(1, mir),
  P('PZR', [[890, 390], [890, 340]], { d: 14, z: 5, q: J('SURGE', 'surge.flow'), nom: 30 }),
  P('CL1', [[810, 470], [810, 185], [846, 185]], { d: 8, z: 3, q: J('SPRAY', sprayQ), nom: 30 }),
  P('PZR', [[910, 148], [910, 95], [670, 95], [670, 145]], { d: 8, z: 2, q: J('PORV1', porvQ(1)), nom: 30 }),
  P('PZR', [[910, 128], [670, 128]], { d: 8, z: 2, q: J('PORV2', porvQ(2)), nom: 30 }),
  P('UH', [[640, 296], [640, 204]], { d: 6, z: 2, q: J('RVV', (S) => (open(S, 'RV_VENT') ? 5 : 0)), nom: 5 }),
  // accumulators and injection header
  P('ACC2', [[580, 815], [580, 840], [500, 840], [500, 600], [458, 600]], { d: 12, z: 2, q: J('ACI2', accQ(2)), nom: 80 }),
  P('ACC1', [[700, 815], [700, 840], [780, 840], [780, 600], [822, 600]], { d: 12, z: 2, q: J('ACI1', accQ(1)), nom: 80 }),
  P('SID', [[1390, 860], [500, 860], [500, 840]], { d: 12, z: 2, q: (S) => nz(tag(S, 'si.flow')) + nz(tag(S, 'rhr.flow')), nom: 200 }),
  P('SID', [[780, 860], [780, 840]], { d: 12, z: 2 }),
  P('SID', [[1520, 330], [1330, 330], [1330, 860]], { d: 12, z: 2, q: (S) => tag(S, 'si.flow'), nom: 100 }),
  P('SID', [[1520, 400], [1500, 400], [1500, 330]], { d: 12, z: 2, q: (S) => (open(S, 'SIP2') ? tag(S, 'si.flow') / 2 : 0), nom: 100 }),
  P('RHD', [[1520, 520], [1390, 520], [1390, 860]], { d: 12, z: 2, q: (S) => tag(S, 'rhr.flow'), nom: 250 }),
  P('RHD', [[1520, 590], [1500, 590], [1500, 520]], { d: 12, z: 2, q: (S) => (open(S, 'RHR2') ? tag(S, 'rhr.flow') / 2 : 0), nom: 250 }),
  // suctions
  P('RWST', [[1760, 400], [1720, 400], [1720, 150], [1612, 150]], { d: 12, z: 2, q: csQ, nom: 80 }),
  P('RWST', [[1720, 220], [1612, 220]], { d: 12, z: 2, q: (S) => (open(S, 'CSP2') ? 40 : 0), nom: 80 }),
  P('RWST', [[1720, 330], [1612, 330]], { d: 12, z: 2, q: (S) => (open(S, 'SIP1') ? tag(S, 'si.flow') / 2 : 0), nom: 80 }),
  P('RWST', [[1720, 400], [1612, 400]], { d: 12, z: 2, q: (S) => (open(S, 'SIP2') ? tag(S, 'si.flow') / 2 : 0), nom: 80 }),
  P('RWST', [[1720, 400], [1720, 470], [1680, 470], [1680, 520]], { d: 12, z: 2, q: J('RHSW', rhrFrom(0)), nom: 250 }),
  P('RHS', [[920, 545], [920, 745], [1680, 745], [1680, 590]], { d: 12, z: 3, q: J('RHSH', rhrFrom(1)), nom: 250 }),
  P('CTMT', [[1210, 915], [1680, 915], [1680, 745]], { d: 12, z: 1, q: J('RHSS', rhrFrom(2)), nom: 250 }),
  P('RHS', [[1680, 520], [1612, 520]], { d: 12, z: 3, q: (S) => (open(S, 'RHR1') ? tag(S, 'rhr.flow') / 2 : 0), nom: 250 }),
  P('RHS', [[1680, 590], [1612, 590]], { d: 12, z: 3, q: (S) => (open(S, 'RHR2') ? tag(S, 'rhr.flow') / 2 : 0), nom: 250 }),
  P('RHS', [[1680, 590], [1680, 520]], { d: 12, z: 3 }),
  // spray
  P('CSD', [[1520, 150], [1250, 150], [1250, 66], [330, 66]], { d: 9, z: 2, q: csQ, nom: 80 }),
  P('CSD', [[1520, 220], [1490, 220], [1490, 150]], { d: 9, z: 2, q: (S) => (open(S, 'CSP2') ? 40 : 0), nom: 80 }),
  P(null, [[1612, 150], [1520, 150]], { d: 9, z: 2, q: csQ, nom: 80, key: 'cs1', wet: (S) => fluid(S, 'CSD').lvl > 0.5 }),
  // CVCS
  P('LDL', [[1030, 650], [1030, 892], [1790, 892]], { d: 10, z: 0, q: J('LTDN', 'ltdn.flow'), nom: 8 }),
  P('VCT', [[1800, 962], [1800, 1012], [1612, 1012]], { d: 12, z: 2, q: (S) => (open(S, 'CHP2') ? tag(S, 'chg.flow') / (open(S, 'CHP1') ? 2 : 1) : 0), nom: 8 }),
  P('CHS', [[1690, 1012], [1690, 962], [1612, 962]], { d: 12, z: 2, q: (S) => (open(S, 'CHP1') ? tag(S, 'chg.flow') : 0), nom: 8 }),
  P('CHS', [[1720, 470], [1720, 1012]], { d: 8, z: 1 }),
  P('CHD', [[1520, 962], [1450, 962], [1450, 780], [840, 780], [840, 620], [822, 620]], { d: 10, z: 1, q: J('CHG', 'chg.flow'), nom: 8 }),
  P('CHD', [[1520, 1012], [1500, 1012], [1500, 962]], { d: 10, z: 1, q: (S) => (open(S, 'CHP2') ? tag(S, 'chg.flow') / 2 : 0), nom: 8 }),
  P('BAT', [[1862, 790], [1862, 806], [1800, 806], [1800, 832]], { d: 10, z: 2, q: J('MUB', 'mu.flow'), nom: 8 }),
];
// lines from pumps to their discharge headers
for (const [n, y, id, tg] of [['SID', 330, 'SIP1', 'si.flow'], ['SID', 400, 'SIP2', 'si.flow'], ['RHD', 520, 'RHR1', 'rhr.flow'], ['RHD', 590, 'RHR2', 'rhr.flow'], ['CSD', 220, 'CSP2', null], ['CHD', 962, 'CHP1', 'chg.flow'], ['CHD', 1012, 'CHP2', 'chg.flow']]) {
  PRI_PIPES.push(P(n, [[1612, y], [n === 'CHD' && y === 1012 ? 1500 : n === 'CSD' ? 1490 : 1520, y]], { d: n === 'CSD' ? 9 : n === 'CHD' ? 10 : 12, z: n === 'CSD' ? 2 : n === 'CHD' ? 1 : 2, q: J(id, (S) => (open(S, id) ? (tg ? tag(S, tg) / 2 : 40) : 0)), nom: n === 'CHD' ? 8 : 100 }));
}

const sgVessels = (k, X) => ({ n: 'SG' + k, x: Math.min(X(105), X(275)), y: 130, w: 170, h: 430, rt: 70, rb: 28 });
const SG_V1 = sgVessels(2, id_), SG_V2 = sgVessels(1, mir);
const PRI_VESSELS = [
  SG_V1, SG_V2,
  { n: 'UH', x: 530, y: 292, w: 220, h: 64, rt: 80, rb: 0 },
  { n: 'DC', x: 530, y: 356, w: 220, h: 334, rt: 0, rb: 90 },
  { n: 'UP', x: 568, y: 362, w: 144, h: 66, rt: 4, rb: 0, wall: 2 },
  { n: 'C3', x: 568, y: 430, w: 144, h: 60, rt: 0, rb: 0, wall: 2 },
  { n: 'C2', x: 568, y: 492, w: 144, h: 60, rt: 0, rb: 0, wall: 2 },
  { n: 'C1', x: 568, y: 554, w: 144, h: 60, rt: 0, rb: 0, wall: 2 },
  { n: 'PZR', x: 846, y: 148, w: 90, h: 192, rt: 34, rb: 34 },
  { n: 'PRT', x: 574, y: 144, w: 132, h: 60, rt: 28, rb: 28 },
  { n: 'ACC2', x: 540, y: 702, w: 80, h: 113, rt: 30, rb: 30 },
  { n: 'ACC1', x: 660, y: 702, w: 80, h: 113, rt: 30, rb: 30 },
  { n: 'RWST', x: 1760, y: 92, w: 140, h: 330, rt: 36, rb: 4 },
  { n: 'VCT', x: 1748, y: 832, w: 104, h: 130, rt: 26, rb: 26 },
  { n: 'BAT', x: 1826, y: 668, w: 74, h: 122, rt: 16, rb: 16 },
];

function priStatic(ctx) {
  // containment building
  ctx.strokeStyle = '#4d5866'; ctx.lineWidth = 7; ctx.beginPath();
  ctx.moveTo(40, 932); ctx.lineTo(40, 130); ctx.quadraticCurveTo(45, 50, 250, 50); ctx.lineTo(1070, 50);
  ctx.quadraticCurveTo(1275, 50, 1280, 130); ctx.lineTo(1280, 932); ctx.closePath(); ctx.stroke();
}
function priLabels(ctx) {
  text(ctx, 'CONTAINMENT', 58, 74, 18, C.dim);
  text(ctx, 'SG 2', 190, 172, 22, '#fff', 'center');
  text(ctx, 'SG 1', 1090, 172, 22, '#fff', 'center');
  text(ctx, 'REACTOR', 640, 339, 17, '#fff', 'center');
  text(ctx, 'PZR', 891, 172, 18, '#fff', 'center');
  text(ctx, 'RELIEF TANK', 560, 172, 15, C.text, 'right');
  text(ctx, 'PORV 1', 752, 80, 14, C.dim, 'center'); text(ctx, 'PORV 2', 752, 144, 14, C.dim, 'center');
  text(ctx, 'BLOCK', 854, 80, 14, C.dim, 'center');
  text(ctx, 'HEAD VENT', 627, 252, 14, C.dim, 'right');
  text(ctx, 'SPRAY', 800, 272, 14, C.dim, 'right');
  text(ctx, 'SURGE', 878, 364, 14, C.dim, 'right');
  text(ctx, 'RCP 2', 388, 620, 15, C.text, 'center'); text(ctx, 'RCP 1', 892, 620, 15, C.text, 'center');
  text(ctx, 'ACC 2', 580, 690, 15, C.text, 'center'); text(ctx, 'ACC 1', 700, 690, 15, C.text, 'center');
  text(ctx, 'HL 2', 430, 368, 14, C.dim, 'center'); text(ctx, 'HL 1', 780, 368, 14, C.dim, 'center');
  text(ctx, 'LETDOWN', 1044, 878, 14, C.dim); text(ctx, 'INJECTION TO COLD LEGS', 1100, 846, 14, C.dim);
  text(ctx, 'CHARGING', 920, 766, 14, C.dim); text(ctx, 'RHR SUCTION', 931, 731, 14, C.dim);
  text(ctx, 'SUMP RECIRC', 1300, 930, 14, C.dim);
  text(ctx, 'CTMT SPRAY', 1300, 134, 15, C.dim);
  text(ctx, 'RWST', 1830, 122, 20, '#fff', 'center');
  text(ctx, 'SPRAY PUMPS', 1612, 186, 14, C.dim, 'center');
  text(ctx, 'SI PUMPS', 1612, 365, 14, C.dim, 'center');
  text(ctx, 'RHR PUMPS', 1612, 555, 14, C.dim, 'center');
  text(ctx, 'CHARGING PUMPS', 1600, 1048, 14, C.dim, 'center');
  text(ctx, 'RHR HX', 1438, 495, 14, C.dim, 'center');
  text(ctx, 'VCT', 1800, 854, 18, '#fff', 'center');
  text(ctx, 'BORIC ACID', 1863, 652, 14, C.text, 'center');
  text(ctx, 'LTDN HX', 1400, 866, 14, C.dim, 'center'); text(ctx, 'ORIFICE', 1548, 872, 14, C.dim, 'center'); text(ctx, 'ISOL', 1616, 872, 14, C.dim, 'center');
  for (const x of [190, 1090]) { text(ctx, 'STEAM ▲', x, 112, 14, C.dim, 'center'); }
  // banner
  rect(ctx, 14, 948, 1262, 122, C.panel, C.edge, 2);
}
const PRI_BANNER = [
  ['REACTOR POWER', 'nis.pr', 1, '%'], ['THERMAL', 'pwr.th', 0, 'MW'], ['T AVERAGE', 'tavg', 1, '°C'], ['SUBCOOLING', 'subcool', 1, '°C'], ['RCS PRESSURE', 'pzr.p', 2, 'MPa'], ['BORON', 'boron', 0, 'ppm'], ['HEATUP RATE', 'heatrate', 0, '°C/h'],
];
function drawPrimary(ctx, S, t) {
  rect(ctx, 0, 0, 1920, 1080, C.bg);
  priStatic(ctx);
  titleBar(ctx, S, 1920, 'REACTOR COOLANT · CVCS · SAFEGUARDS');
  // containment sump
  const sump = first(tag(S, 'CTMT.lvl'), tag(S, 'ctmt.sump') * 20);
  const sh = clamp(nz(sump) * 0.9, 0, 22);
  rect(ctx, 46, 906, 1228, 22, '#10161d');
  if (sh > 0) rect(ctx, 46, 928 - Math.max(2, sh), 1228, Math.max(2, sh), tempColor(tag(S, 'CTMT.t')));
  for (const v of PRI_VESSELS) vessel(ctx, S, v);
  drawPipes(ctx, S, PRI_PIPES, t);
  priLabels(ctx);
  // containment spray droplets
  if (csQ(S) && fluid(S, 'CSD').lvl > 0.5) {
    ctx.fillStyle = tempColor(tag(S, 'CSD.t'));
    for (let x = 340; x < 540; x += 22) for (let k = 0; k < 3; k++) ctx.fillRect(x + ((x * 7) % 9), 74 + ((k * 12 + t * 60 + x) % 36), 2, 5);
  }
  // pumps
  pump(ctx, S, 'RCP2', 420, 650, 25, 'r', t); pump(ctx, S, 'RCP1', 860, 650, 25, 'l', t);
  for (const [id, y] of [['CSP1', 150], ['CSP2', 220], ['SIP1', 330], ['SIP2', 400], ['RHR1', 520], ['RHR2', 590], ['CHP1', 962], ['CHP2', 1012]]) {
    pump(ctx, S, id, 1612, y, 19, 'l', t);
    text(ctx, id.slice(-1), 1640, y - 17, 15, C.text, 'center');
  }
  // valves
  valve(ctx, S, 'PORV1', 752, 95, t); valve(ctx, S, 'PORV2', 752, 128, t);
  valve(ctx, S, 'PBLK1', 854, 95, t); valve(ctx, S, 'PBLK2', 854, 128, t);
  valve(ctx, S, 'RV_VENT', 640, 252, t, true);
  valve(ctx, S, 'PZR_SPR', 810, 252, t, true);
  valve(ctx, S, 'ACC_ISO', 500, 740, t, true); valve(ctx, S, 'ACC_ISO', 780, 740, t, true);
  valve(ctx, S, 'LTDN_ORF', 1548, 892, t); valve(ctx, S, 'LTDN_ISO', 1616, 892, t);
  valve(ctx, S, 'CHG_FCV', 1100, 780, t);
  const src = ctl(S, 'RHR_SRC');
  valveWhen(ctx, Number.isFinite(src) ? src === 0 : undefined, 1680, 494, true);
  valveWhen(ctx, Number.isFinite(src) ? src === 1 : undefined, 1640, 745, false);
  valveWhen(ctx, Number.isFinite(src) ? src === 2 : undefined, 1640, 915, false);
  heatx(ctx, 1438, 520, 66, 30); heatx(ctx, 1400, 892, 56, 26);
  // pressurizer heaters and spray
  const htr = nz(tag(S, 'PZR_HTR.out')) > 1 || state(S, 'PZR_BU') === 1;
  line(ctx, [[860, 318], [868, 304], [876, 318], [884, 304], [892, 318], [900, 304], [908, 318], [916, 304], [922, 318]], htr ? C.red : C.grey, 3);
  if (sprayQ(S) > 0.3) for (let i = -2; i <= 2; i++) line(ctx, [[846, 185], [866 + Math.abs(i) * -3, 198 + i * 9]], 'rgba(230,245,255,0.8)', 1.5);
  text(ctx, 'HEATERS', 891, 290, 14, htr ? '#fff' : C.dim, 'center');

  // ---- numbers ----
  for (const [k, x] of [[2, 190], [1, 1090]]) readout(ctx, x, 190, 66, '', fmt(tag(S, `sg${k}.lvl`), 0), '%', 18);
  for (const [k, x] of [[2, 331], [1, 1222]]) {
    const w = k === 2 ? 100 : 96;
    readout(ctx, x, 150, w, `SG${k} LEVEL`, fmt(tag(S, `sg${k}.lvl`), 1), '%');
    readout(ctx, x, 204, w, 'PRESSURE', fmt(tag(S, `sg${k}.p`), 2), 'MPa');
    readout(ctx, x, 258, w, 'SHELL', fmt(tag(S, `SG${k}.t`), 0), '°C');
  }
  readout(ctx, 757, 190, 90, 'PZR PRESS', fmt(tag(S, 'pzr.p'), 2), '', 20);
  readout(ctx, 757, 238, 90, 'PZR LEVEL', fmt(tag(S, 'pzr.lvl'), 1), '%');
  readout(ctx, 975, 280, 70, 'LIQUID', fmt(first(tag(S, 'pzr.t'), tag(S, 'PZR.t')), 0), '°C', 18);
  readout(ctx, 975, 328, 70, 'SURGE', fmt(tag(S, 'surge.flow'), 1), '', 18);
  readout(ctx, 505, 196, 96, 'PRT PRESS', fmt(tag(S, 'PRT.p'), 0), 'kPa', 18);
  readout(ctx, 505, 244, 96, 'PRT LEVEL', fmt(tag(S, 'PRT.lvl'), 0), '%', 18);
  readout(ctx, 418, 408, 88, 'T HOT 2', fmt(tag(S, 'th2'), 1), '°C');
  readout(ctx, 862, 408, 80, 'T HOT 1', fmt(tag(S, 'th1'), 1), '°C', 18);
  readout(ctx, 418, 474, 88, 'VESSEL LVL', fmt(tag(S, 'rv.lvl'), 0), '%');
  readout(ctx, 418, 528, 88, 'CORE EXIT', fmt(first(num(S.core?.cet), tag(S, 'UP.t')), 0), '°C');
  readout(ctx, 862, 492, 80, 'POWER', fmt(tag(S, 'nis.pr'), 1), '%', 18);
  readout(ctx, 862, 546, 80, 'HEAD', fmt(tag(S, 'UH.t'), 0), '°C', 18);
  for (const [k, x] of [[2, 420], [1, 860]]) {
    readout(ctx, x - (k === 2 ? 26 : -20), 682, 96, `T COLD ${k}`, fmt(tag(S, 'tc' + k), 1), '°C', 18);
  }
  readout(ctx, 394, 728, 116, 'LOOP 2 FLOW', fmt(tag(S, 'loop2.flow'), 0), 'kg/s', 18);
  readout(ctx, 1096, 668, 116, 'LOOP 1 FLOW', fmt(tag(S, 'loop1.flow'), 0), 'kg/s', 18);
  for (const [k, x] of [[2, 580], [1, 700]]) {
    readout(ctx, x, 731, 70, '', fmt(tag(S, `ACC${k}.lvl`), 0), '%', 18);
    readout(ctx, x, 766, 70, '', fmt(tag(S, `ACC${k}.p`), 1), 'MPa', 17);
  }
  readout(ctx, 1830, 150, 104, 'LEVEL', fmt(tag(S, 'RWST.lvl'), 1), '%');
  readout(ctx, 1830, 204, 104, 'TEMP', fmt(tag(S, 'RWST.t'), 0), '°C');
  readout(ctx, 1800, 882, 84, '', fmt(tag(S, 'VCT.lvl'), 0), '%');
  readout(ctx, 1863, 698, 64, '', fmt(tag(S, 'BAT.lvl'), 0), '%', 18);
  readout(ctx, 1400, 276, 110, 'SI FLOW', fmt(tag(S, 'si.flow'), 1), 'kg/s');
  readout(ctx, 1448, 420, 110, 'RHR FLOW', fmt(tag(S, 'rhr.flow'), 0), 'kg/s');
  readout(ctx, 1448, 556, 100, 'RHR OUT', fmt(tag(S, 'rhr.tout'), 0), '°C', 18);
  readout(ctx, 1180, 791, 120, '', fmt(tag(S, 'chg.flow'), 1), 'kg/s', 18);
  readout(ctx, 945, 901, 112, '', fmt(tag(S, 'ltdn.flow'), 1), 'kg/s', 16);
  readout(ctx, 1070, 901, 100, '', fmt(tag(S, 'ltdn.t'), 0), '°C', 16);
  readout(ctx, 1765, 728, 92, 'MAKEUP', fmt(tag(S, 'mu.flow'), 1), 'kg/s', 18);
  readout(ctx, 1214, 668, 104, 'SEAL INJ', fmt(tag(S, 'seal.flow'), 1), 'kg/s', 18);
  // containment atmosphere
  readout(ctx, 118, 708, 120, 'CTMT PRESS', fmt(tag(S, 'ctmt.p'), 0), 'kPa');
  readout(ctx, 118, 758, 120, 'CTMT TEMP', fmt(tag(S, 'ctmt.t'), 0), '°C');
  readout(ctx, 118, 808, 120, 'SUMP', fmt(tag(S, 'ctmt.sump'), 2), 'm');
  readout(ctx, 118, 858, 120, 'RAD mSv/h', fmt(tag(S, 'ctmt.rad'), 2), '', 18);
  // banner
  PRI_BANNER.forEach(([label, k, dec, unit], i) => readout(ctx, 104 + i * 180, 962, 166, label, fmt(tag(S, k), dec), unit, 34));
  legend(ctx, 30, 1034);
  const trip = tag(S, 'rps.trip') === 1, si = tag(S, 'si.on') === 1;
  if (trip && flash(t, 1.5)) rect(ctx, 520, 1030, 220, 34, C.red);
  text(ctx, trip ? 'REACTOR TRIP' : 'TRIP BKRS ' + (tag(S, 'rtb') === 1 ? 'CLOSED' : 'OPEN'), 630, 1048, 22, trip ? '#fff' : C.dim, 'center');
  if (si) { rect(ctx, 760, 1030, 250, 34, flash(t) ? C.red : '#6d1712'); text(ctx, 'SAFETY INJECTION', 885, 1048, 22, '#fff', 'center'); }
}

// ---------- SECONDARY mimic ----------
const msQ = (k) => J('SGS' + k, `ms${k}.flow`);
const fwQ = (k) => J('FWIV' + k, `fw${k}.flow`);
const afQ = (k) => J('AFI' + k, `af${k}.flow`);
const msT = (S) => nz(tag(S, 'ms1.flow')) + nz(tag(S, 'ms2.flow'));
const gvQ = (S) => (nz(tag(S, 'turb.gv')) > 0.5 && nz(tag(S, 'turb.rpm')) > 5 ? Math.max(1, msT(S) * (1 - nz(tag(S, 'dump.pos')) / 100)) : 0);
const dumpQ = (S) => (nz(tag(S, 'dump.pos')) > 0.5 ? Math.max(20, (tag(S, 'dump.pos') / 100) * 500) : 0);
const cdQ = J('CDX', 'cd.flow');
const feedQ = (S) => nz(tag(S, 'fw1.flow')) + nz(tag(S, 'fw2.flow'));
const cwQ = J('CWT', 'cw.flow');
const sbQ = (k) => J('MSBV' + k, (S) => (open(S, 'MSBV' + k) ? 10 : 0));

const SEC_PIPES = [
  P('SL1', [[160, 150], [160, 100], [460, 100], [460, 260], [506, 260]], { d: 22, z: 3, q: msQ(1), nom: 550 }),
  P('SL2', [[160, 562], [160, 515], [460, 515], [460, 380], [506, 380]], { d: 22, z: 3, q: msQ(2), nom: 550 }),
  P('SL1', [[310, 100], [310, 72], [380, 72], [380, 100]], { d: 6, z: 3, q: sbQ(1), nom: 10 }),
  P('SL2', [[310, 515], [310, 487], [380, 487], [380, 515]], { d: 6, z: 3, q: sbQ(2), nom: 10 }),
  P('SL1', [[268, 100], [268, 58]], { d: 9, z: 2, q: jsum(J('ARV1', (S) => (nz(tag(S, 'ARV1.out')) > 1 ? 40 : 0)), J('MSSV1')), nom: 50 }),
  P('SL2', [[268, 515], [268, 556]], { d: 9, z: 2, q: jsum(J('ARV2', (S) => (nz(tag(S, 'ARV2.out')) > 1 ? 40 : 0)), J('MSSV2')), nom: 50 }),
  P('SH', [[521, 225], [521, 420]], { d: 30, z: 4 }),
  P('SH', [[536, 300], [642, 300]], { d: 22, z: 3, q: J('GOV', gvQ), nom: 1100 }),
  P('SH', [[521, 420], [521, 470], [1082, 470]], { d: 14, z: 3, q: J('DUMP', dumpQ), nom: 500 }),
  P('TC', [[715, 300], [762, 300]], { d: 22, z: 3, q: J('HP', gvQ), nom: 1100 }),
  P('MSR', [[840, 345], [840, 390], [885, 390], [885, 180], [915, 180]], { d: 22, z: 3, q: J('HP', gvQ), nom: 1100 }),
  P('MSR', [[1065, 180], [1210, 180], [1210, 262]], { d: 26, z: 3, q: J('LP', gvQ), nom: 1100 }),
  // circulating water
  P('CWI', [[1560, 560], [1340, 560]], { d: 26, z: 3, q: cwQ, nom: 30000 }),
  P('CWO', [[1340, 500], [1560, 500]], { d: 26, z: 3, q: cwQ, nom: 30000 }),
  // condensate and feed
  P('CDH', [[1210, 642], [1210, 720], [1172, 720]], { d: 16, z: 3, q: cdQ, nom: 1000 }),
  P('CDH', [[1210, 720], [1210, 790], [1172, 790]], { d: 16, z: 3, q: J('CDP2', (S) => (open(S, 'CDP2') ? cdQ(S) / 2 : 0)), nom: 1000 }),
  P('CDH', [[1134, 720], [860, 720]], { d: 16, z: 3, q: cdQ, nom: 1000 }),
  P('CDH', [[1134, 790], [1100, 790], [1100, 720]], { d: 16, z: 3, q: J('CDP2', (S) => (open(S, 'CDP2') ? cdQ(S) / 2 : 0)), nom: 1000 }),
  P('FPS', [[860, 720], [722, 720]], { d: 18, z: 4, q: cdQ, nom: 1000 }),
  P('FPS', [[800, 720], [800, 790], [722, 790]], { d: 18, z: 3, q: J('MFP2', (S) => (open(S, 'MFP2') ? feedQ(S) / 2 : 0)), nom: 1000 }),
  P('FWH', [[684, 720], [400, 720]], { d: 18, z: 4, q: feedQ, nom: 1000 }),
  P('FWH', [[684, 790], [650, 790], [650, 720]], { d: 18, z: 3, q: J('MFP2', (S) => (open(S, 'MFP2') ? feedQ(S) / 2 : 0)), nom: 1000 }),
  P('FL1', [[400, 720], [400, 420], [242, 420]], { d: 16, z: 2, q: fwQ(1), nom: 550 }),
  P('FL2', [[400, 720], [400, 830], [242, 830]], { d: 16, z: 2, q: fwQ(2), nom: 550 }),
  P('FL1', [[375, 420], [375, 386], [315, 386], [315, 420]], { d: 6, z: 2, q: J('FBV1', (S) => (nz(tag(S, 'FBV1.out')) > 1 ? fwQ(1)(S) : 0)), nom: 100 }),
  P('FL2', [[375, 830], [375, 796], [315, 796], [315, 830]], { d: 6, z: 2, q: J('FBV2', (S) => (nz(tag(S, 'FBV2.out')) > 1 ? fwQ(2)(S) : 0)), nom: 100 }),
  // aux feed and makeup
  P('CST', [[622, 985], [462, 985]], { d: 12, z: 2, q: (S) => nz(tag(S, 'af1.flow')) + nz(tag(S, 'af2.flow')), nom: 60 }),
  P('CST', [[560, 985], [560, 930], [462, 930]], { d: 12, z: 2, q: (S) => (open(S, 'AFP1') ? 25 : 0), nom: 60 }),
  P('CST', [[560, 985], [560, 1040], [462, 1040]], { d: 12, z: 2, q: (S) => (open(S, 'AFPT') ? 25 : 0), nom: 60 }),
  P('AF1', [[424, 930], [254, 930], [254, 450], [242, 450]], { d: 10, z: 1, q: afQ(1), nom: 40 }),
  P('AF2', [[424, 985], [300, 985], [300, 860], [242, 860]], { d: 10, z: 1, q: afQ(2), nom: 40 }),
  P('AF2', [[424, 1040], [330, 1040], [330, 985]], { d: 10, z: 1, q: (S) => (open(S, 'AFPT') ? 20 : 0), nom: 40 }),
  P('CST', [[722, 960], [1300, 960], [1300, 642]], { d: 8, z: 1, q: J('HWMU', (S) => (open(S, 'HW_MU') ? 10 : 0)), nom: 20 }),
];
const SEC_VESSELS = [
  { n: 'SG1', x: 80, y: 148, w: 162, h: 322, rt: 70, rb: 28 },
  { n: 'SG2', x: 80, y: 560, w: 162, h: 322, rt: 70, rb: 28 },
  { n: 'TC', x: 640, y: 270, w: 76, h: 60, rt: 16, rb: 16 },
  { n: 'MSR', x: 915, y: 150, w: 150, h: 60, rt: 26, rb: 26 },
  { n: 'COND', x: 1080, y: 420, w: 262, h: 222, rt: 4, rb: 18 },
  { n: 'CST', x: 622, y: 912, w: 100, h: 140, rt: 24, rb: 4 },
];
function turbineShape(ctx, pts, color) {
  ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath();
  ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = C.wall; ctx.lineWidth = 3; ctx.stroke();
}
function secLabels(ctx) {
  text(ctx, 'SG 1', 161, 196, 24, '#fff', 'center'); text(ctx, 'SG 2', 161, 608, 24, '#fff', 'center');
  text(ctx, 'ATMOS', 281, 56, 14, C.dim); text(ctx, 'MSIV 1', 420, 126, 15, C.text, 'center'); text(ctx, 'MSIV 2', 420, 541, 15, C.text, 'center');
  text(ctx, 'ATMOS', 281, 556, 14, C.dim);
  text(ctx, 'STEAM', 545, 205, 15, C.text); text(ctx, 'HEADER', 545, 223, 15, C.text);
  text(ctx, 'STOP', 568, 326, 14, C.dim, 'center'); text(ctx, 'GOV', 612, 326, 14, C.dim, 'center');
  text(ctx, 'CHEST', 678, 248, 15, C.text, 'center');
  text(ctx, 'HP TURBINE', 810, 242, 16, '#fff', 'center');
  text(ctx, 'MSR / REHEAT', 990, 134, 15, C.text, 'center');
  text(ctx, 'LP TURBINE', 1288, 242, 16, '#fff', 'center');
  text(ctx, 'STEAM DUMP', 800, 448, 15, C.text, 'center');
  text(ctx, 'CONDENSER', 1210, 440, 18, '#fff', 'center');
  text(ctx, 'CIRC OUT', 1570, 500, 15, C.dim); text(ctx, 'CIRC IN', 1570, 560, 15, C.dim);
  text(ctx, 'CDP 1', 1153, 694, 15, C.text, 'center'); text(ctx, 'CDP 2', 1153, 818, 15, C.text, 'center');
  text(ctx, 'LP HEATERS', 985, 690, 15, C.text, 'center'); text(ctx, 'HP HEATERS', 545, 690, 15, C.text, 'center');
  text(ctx, 'MFP 1', 703, 694, 15, C.text, 'center'); text(ctx, 'MFP 2', 703, 818, 15, C.text, 'center');
  text(ctx, 'CST', 672, 934, 18, '#fff', 'center');
  text(ctx, 'AFP 1', 443, 908, 14, C.text, 'center'); text(ctx, 'AFP 2', 443, 964, 14, C.text, 'center'); text(ctx, 'AFP-T', 443, 1064, 14, C.text, 'center');
  text(ctx, 'HOTWELL MAKEUP', 960, 946, 14, C.dim, 'center');
  text(ctx, 'FEED 1', 385, 640, 14, C.dim, 'right'); text(ctx, 'FEED 2', 411, 806, 14, C.dim);
  text(ctx, 'FBV', 345, 373, 14, C.dim, 'center'); text(ctx, 'FBV', 345, 783, 14, C.dim, 'center');
  text(ctx, 'GRID', 1735, 300, 22, C.text);
}
function drawSecondary(ctx, S, t) {
  rect(ctx, 0, 0, 1920, 1080, C.bg);
  rect(ctx, 1376, 628, 528, 440, C.panel, C.edge, 2);
  titleBar(ctx, S, 1920, 'MAIN STEAM · TURBINE · CONDENSATE · FEEDWATER');
  for (const v of SEC_VESSELS) vessel(ctx, S, v);
  drawPipes(ctx, S, SEC_PIPES, t);
  // turbines, shaft, generator
  const rpm = tag(S, 'turb.rpm'), spinning = rpm > 5;
  const rotorC = spinning ? '#27435f' : '#151c25';
  line(ctx, [[850, 300], [1080, 300]], C.wall, 8); line(ctx, [[1340, 300], [1420, 300]], C.wall, 8);
  turbineShape(ctx, [[760, 272], [862, 254], [862, 346], [760, 328]], rotorC);
  turbineShape(ctx, [[1080, 254], [1210, 280], [1340, 254], [1340, 346], [1210, 320], [1080, 346]], rotorC);
  turbineShape(ctx, [[1120, 337], [1300, 337], [1342, 420], [1080, 420]], gasColor(tag(S, 'COND.air')));
  if (spinning) {
    const ph = (t * Math.min(rpm, 1800) / 40) % 24;
    for (let x = 778 + ph; x < 852; x += 24) line(ctx, [[x, 274], [x, 326]], '#8fb4da', 2);
    for (let x = 1092 + ph; x < 1332; x += 24) if (Math.abs(x - 1210) > 24) line(ctx, [[x, 283], [x, 317]], '#8fb4da', 2);
  }
  const live = tag(S, 'gen.bk') === 1;
  line(ctx, [[1540, 300], [1720, 300]], live ? C.red : C.grey, 6);
  ctx.beginPath(); ctx.arc(1480, 300, 60, 0, Math.PI * 2); ctx.fillStyle = tag(S, 'gen.kv') > 5 ? '#4a1c1c' : '#151c25'; ctx.fill(); ctx.strokeStyle = C.wall; ctx.lineWidth = 3; ctx.stroke();
  text(ctx, 'GEN', 1480, 300, 24, '#fff', 'center');
  rect(ctx, 1612, 280, 40, 40, live ? C.red : C.green, '#e8eef4', 2);
  text(ctx, live ? 'CLOSED' : 'OPEN', 1632, 340, 16, C.text, 'center');
  // condenser tubes
  for (const y of [500, 520, 540, 560]) line(ctx, [[1104, y], [1318, y]], 'rgba(200,215,230,0.45)', 2);
  secLabels(ctx);
  for (const [id, x, y, dir] of [['MFP1', 703, 720, 'l'], ['MFP2', 703, 790, 'l'], ['CDP1', 1153, 720, 'l'], ['CDP2', 1153, 790, 'l']]) pump(ctx, S, id, x, y, 22, dir, t);
  for (const [id, y] of [['AFP1', 930], ['AFP2', 985], ['AFPT', 1040]]) pump(ctx, S, id, 443, y, 17, 'l', t);
  valve(ctx, S, 'MSIV1', 420, 100, t, false, 15); valve(ctx, S, 'MSIV2', 420, 515, t, false, 15);
  valve(ctx, S, 'MSBV1', 345, 72, t, false, 8); valve(ctx, S, 'MSBV2', 345, 487, t, false, 8);
  valve(ctx, S, 'ARV1', 268, 78, t, true, 9); valve(ctx, S, 'ARV2', 268, 537, t, true, 9);
  const sv = first(num(S.turb?.sv), tag(S, 'turb.sv'));
  valveWhen(ctx, Number.isFinite(sv) ? sv > 0.5 : undefined, 568, 300, false, 13);
  valveWhen(ctx, Number.isFinite(tag(S, 'turb.gv')) ? tag(S, 'turb.gv') > 0.5 : undefined, 612, 300, false, 13);
  valveWhen(ctx, Number.isFinite(tag(S, 'dump.pos')) ? tag(S, 'dump.pos') > 0.5 : undefined, 800, 470, false, 14);
  for (const [k, y] of [[1, 420], [2, 830]]) {
    valve(ctx, S, 'FWIV' + k, 282, y, t); valve(ctx, S, 'FCV' + k, 345, y, t, false, 13);
    valve(ctx, S, 'FBV' + k, 345, k === 1 ? 386 : 796, t, false, 8);
    text(ctx, 'ISOL', 282, y - 20, 14, C.dim, 'center');
  }
  for (const [id, x, y] of [['AFV1', 254, 660], ['AFV2', 300, 915]]) {
    const v = first(tag(S, id + '.st'), ctl(S, id) > 1 ? 1 : ctl(S, id) <= 1 ? 0 : NaN);
    bowtie(ctx, x, y, stColor(v, t), true, 9);
  }
  valve(ctx, S, 'HW_MU', 1300, 840, t, true);
  heatx(ctx, 985, 720, 100, 34); heatx(ctx, 545, 720, 100, 34);

  // ---- numbers ----
  for (const [k, y] of [[1, 214], [2, 626]]) {
    readout(ctx, 161, y, 130, 'LEVEL NR', fmt(tag(S, `sg${k}.lvl`), 1), '%', 26);
    readout(ctx, 161, y + 58, 130, 'PRESSURE', fmt(tag(S, `sg${k}.p`), 2), 'MPa', 24);
    readout(ctx, 161, y + 114, 130, 'TEMP', fmt(tag(S, `SG${k}.t`), 0), '°C', 22);
  }
  readout(ctx, 222, 113, 76, '', fmt(tag(S, 'ms1.flow'), 0), 'kg/s', 16);
  readout(ctx, 222, 529, 76, '', fmt(tag(S, 'ms2.flow'), 0), 'kg/s', 16);
  readout(ctx, 340, 440, 90, '', fmt(tag(S, 'fw1.flow'), 0), 'kg/s', 16);
  readout(ctx, 340, 850, 76, '', fmt(tag(S, 'fw2.flow'), 0), 'kg/s', 16);
  readout(ctx, 190, 892, 112, 'AUX 1 kg/s', fmt(tag(S, 'af1.flow'), 1), '', 18);
  readout(ctx, 190, 996, 112, 'AUX 2 kg/s', fmt(tag(S, 'af2.flow'), 1), '', 18);
  readout(ctx, 590, 342, 100, 'HEADER', fmt(tag(S, 'SH.p'), 2), 'MPa');
  readout(ctx, 590, 394, 100, '', fmt(tag(S, 'SH.t'), 0), '°C');
  readout(ctx, 800, 488, 90, '', fmt(tag(S, 'dump.pos'), 0), '%', 20);
  readout(ctx, 790, 120, 130, 'TURBINE rpm', fmt(rpm, 0), '', 34);
  readout(ctx, 678, 340, 76, '', fmt(tag(S, 'TC.p'), 2), '', 18);
  text(ctx, 'MPa', 678, 382, 14, C.dim, 'center');
  readout(ctx, 990, 218, 100, '', fmt(tag(S, 'MSR.t'), 0), '°C', 18);
  readout(ctx, 965, 318, 96, 'GOV VLV', fmt(tag(S, 'turb.gv'), 0), '%', 20);
  readout(ctx, 1480, 372, 140, 'GENERATOR', fmt(tag(S, 'gen.mw'), 0), 'MW', 34);
  readout(ctx, 1640, 372, 130, 'REACTIVE', fmt(tag(S, 'gen.mvar'), 0), 'MVAr');
  readout(ctx, 1640, 426, 130, 'VOLTS', fmt(tag(S, 'gen.kv'), 1), 'kV');
  readout(ctx, 1785, 372, 130, 'FREQUENCY', fmt(tag(S, 'gen.hz'), 2), 'Hz');
  readout(ctx, 1018, 510, 110, 'VACUUM', fmt(tag(S, 'cond.p'), 1), 'kPa', 20);
  text(ctx, 'abs', 1018, 562, 14, C.dim, 'center');
  readout(ctx, 1210, 582, 116, '', fmt(tag(S, 'cond.lvl'), 0), '%', 24);
  readout(ctx, 1450, 432, 124, 'CIRC FLOW', fmt(tag(S, 'cw.flow'), 0), 'kg/s', 18);
  readout(ctx, 1450, 580, 110, 'COND ΔT', fmt(tag(S, 'cw.dt'), 1), '°C', 18);
  readout(ctx, 1060, 736, 110, '', fmt(tag(S, 'cd.flow'), 0), 'kg/s', 18);
  readout(ctx, 860, 736, 90, '', fmt(tag(S, 'FPS.t'), 0), '°C', 18);
  readout(ctx, 545, 746, 90, 'FEED', fmt(tag(S, 'fw.t'), 0), '°C', 20);
  readout(ctx, 480, 612, 110, 'HDR PRESS', fmt(tag(S, 'fwh.p'), 2), 'MPa', 18);
  readout(ctx, 672, 956, 80, '', fmt(tag(S, 'CST.lvl'), 0), '%', 22);
  // summary table
  const cols = [1672, 1822];
  text(ctx, 'STEAM GENERATORS', 1396, 646, 20, '#fff');
  text(ctx, 'SG 1', cols[0], 646, 20, C.cyan, 'center'); text(ctx, 'SG 2', cols[1], 646, 20, C.cyan, 'center');
  [['LEVEL NR %', (k) => fmt(tag(S, `sg${k}.lvl`), 1)], ['PRESSURE MPa', (k) => fmt(tag(S, `sg${k}.p`), 2)], ['STEAM kg/s', (k) => fmt(tag(S, `ms${k}.flow`), 0)], ['FEED kg/s', (k) => fmt(tag(S, `fw${k}.flow`), 0)], ['MISMATCH kg/s', (k) => fmt(tag(S, `fw${k}.flow`) - tag(S, `ms${k}.flow`), 0)], ['AUX FEED kg/s', (k) => fmt(tag(S, `af${k}.flow`), 1)]]
    .forEach(([label, f], i) => {
      const y = 692 + i * 46;
      text(ctx, label, 1396, y, 20, C.dim);
      for (const k of [1, 2]) readout(ctx, cols[k - 1], y - 19, 136, '', f(k), '', 30);
    });
  [['FEED TEMP °C', fmt(tag(S, 'fw.t'), 0)], ['COND ABS kPa', fmt(tag(S, 'cond.p'), 1)], ['HOTWELL %', fmt(tag(S, 'cond.lvl'), 0)]]
    .forEach(([label, v], i) => { const x = 1462 + i * 178; readout(ctx, x, 976, 158, label, v, '', 34); });
  legend(ctx, 740, 1040);
  if (tag(S, 'turb.trip') === 1 || S.alarms?.A_TT === 1 || S.alarms?.A_TT === 2) { rect(ctx, 760, 62, 200, 30, flash(t) ? C.red : '#6d1712'); text(ctx, 'TURBINE TRIP', 860, 78, 20, '#fff', 'center'); }
}

// ---------- COOLING WATER ----------
const CO_PIPES = [
  P(null, [[60, 230], [152, 230]], { d: 24, z: 2, q: cwQ, nom: 30000, key: 'i1', wet: () => true, temp: (S) => first(tag(S, 'CWI.t'), 18) }),
  P(null, [[100, 230], [100, 310], [152, 310]], { d: 24, z: 2, q: J('CWP2', (S) => (open(S, 'CWP2') ? cwQ(S) / 2 : 0)), nom: 30000, wet: () => true, temp: () => 18 }),
  P('CWI', [[198, 230], [430, 230]], { d: 30, z: 3, q: cwQ, nom: 30000 }),
  P('CWI', [[198, 310], [260, 310], [260, 230]], { d: 30, z: 2, q: (S) => (open(S, 'CWP2') ? cwQ(S) / 2 : 0), nom: 30000 }),
  P('CWO', [[610, 150], [990, 150]], { d: 30, z: 2, q: cwQ, nom: 30000 }),
  // service water
  P('SWD', [[60, 660], [152, 660]], { d: 16, z: 2, q: (S) => tag(S, 'sw.flow'), nom: 1000 }),
  P('SWD', [[100, 660], [100, 720], [152, 720]], { d: 16, z: 2, q: (S) => (open(S, 'SWP2') ? tag(S, 'sw.flow') / 2 : 0), nom: 1000 }),
  P('SWD', [[184, 660], [800, 660], [800, 580]], { d: 16, z: 3, q: (S) => tag(S, 'sw.flow'), nom: 1000 }),
  P('SWD', [[184, 720], [230, 720], [230, 660]], { d: 16, z: 2, q: (S) => (open(S, 'SWP2') ? tag(S, 'sw.flow') / 2 : 0), nom: 1000 }),
  P('SWD', [[800, 520], [800, 470], [990, 470]], { d: 16, z: 2, q: (S) => tag(S, 'sw.flow'), nom: 1000 }),
  // component cooling loop: surge/return -> pumps -> HX -> supply -> loads -> return
  P('CCS', [[560, 430], [120, 430], [120, 500], [172, 500]], { d: 16, z: 3, q: (S) => tag(S, 'ccw.flow'), nom: 600 }),
  P('CCS', [[140, 500], [140, 560], [172, 560]], { d: 16, z: 3, q: (S) => (open(S, 'CCP2') ? tag(S, 'ccw.flow') / 2 : 0), nom: 600 }),
  P('CCD', [[204, 500], [770, 500]], { d: 16, z: 3, q: (S) => tag(S, 'ccw.flow'), nom: 600 }),
  P('CCD', [[204, 560], [260, 560], [260, 500]], { d: 16, z: 2, q: (S) => (open(S, 'CCP2') ? tag(S, 'ccw.flow') / 2 : 0), nom: 600 }),
  P('CCD', [[830, 550], [860, 550], [860, 350], [560, 350]], { d: 16, z: 3, q: (S) => tag(S, 'ccw.flow'), nom: 600 }),
  P('CCS', [[560, 350], [560, 430]], { d: 16, z: 3, q: (S) => tag(S, 'ccw.flow'), nom: 600 }),
  P('CCS', [[330, 392], [330, 430]], { d: 10, z: 1 }),
];
const CO_VESSELS = [
  { n: 'COND', x: 430, y: 110, w: 180, h: 180, rt: 4, rb: 16 },
  { n: 'CCS', x: 296, y: 302, w: 68, h: 90, rt: 20, rb: 4, f: (S) => ({ ...fluid(S, 'CCS'), lvl: clamp(first(tag(S, 'ccw.lvl'), tag(S, 'CCS.lvl'), 0) / 100, 0, 1) }) },
];
function coolLabels(ctx) {
  text(ctx, 'CIRCULATING WATER', 20, 68, 20, '#fff'); text(ctx, 'INTAKE', 40, 200, 15, C.dim);
  text(ctx, 'CIRC PUMPS', 175, 268, 15, C.dim, 'center'); text(ctx, 'CONDENSER', 520, 92, 17, C.text, 'center');
  text(ctx, 'OUTFALL', 988, 118, 15, C.dim, 'right'); text(ctx, 'WATERBOX VENT', 345, 160, 15, C.dim, 'center');
  text(ctx, 'COMPONENT COOLING', 20, 376, 20, '#fff'); text(ctx, 'SURGE TANK', 374, 312, 15, C.text);
  text(ctx, 'CCW PUMPS', 188, 532, 15, C.dim, 'center');
  text(ctx, 'PLANT LOADS', 712, 326, 15, C.text, 'center');
  text(ctx, 'RCP SEALS/OIL · LETDOWN · RHR', 712, 374, 15, C.dim, 'center');
  text(ctx, 'SERVICE WATER', 20, 622, 20, '#fff'); text(ctx, 'SW PUMPS', 168, 752, 15, C.dim, 'center');
  text(ctx, 'RETURN', 988, 444, 15, C.dim, 'right');
}
function drawCooling(ctx, S, t) {
  rect(ctx, 0, 0, 1024, 768, C.bg);
  titleBar(ctx, S, 1024, 'COOLING WATER SYSTEMS', 22);
  for (const v of CO_VESSELS) vessel(ctx, S, v);
  drawPipes(ctx, S, CO_PIPES, t);
  for (const y of [150, 175, 200, 225]) line(ctx, [[445, y], [595, y]], 'rgba(220,232,245,0.4)', 2);
  heatx(ctx, 800, 550, 64, 60);
  coolLabels(ctx);
  text(ctx, 'CCW HEAT EXCH', 724, 582, 15, C.text, 'center');
  for (const [id, x, y] of [['CWP1', 175, 230], ['CWP2', 175, 310]]) pump(ctx, S, id, x, y, 24, 'r', t);
  for (const [id, x, y] of [['CCP1', 188, 500], ['CCP2', 188, 560], ['SWP1', 168, 660], ['SWP2', 168, 720]]) pump(ctx, S, id, x, y, 18, 'r', t);
  text(ctx, '1', 212, 206, 16, C.text, 'center'); text(ctx, '2', 212, 338, 16, C.text, 'center');
  valve(ctx, S, 'CW_VENT', 345, 190, t, true); line(ctx, [[345, 201], [345, 214]], C.wall, 3);
  valve(ctx, S, 'CCW_MU', 330, 414, t, true, 9);
  readout(ctx, 340, 66, 140, 'CIRC FLOW', fmt(tag(S, 'cw.flow'), 0), 'kg/s', 22);
  readout(ctx, 330, 254, 110, 'WATERBOX', fmt(tag(S, 'CWI.lvl'), 0), '%', 22);
  readout(ctx, 712, 176, 110, 'OUTLET', fmt(tag(S, 'CWO.t'), 1), '°C', 22);
  readout(ctx, 852, 176, 110, 'COND ΔT', fmt(tag(S, 'cw.dt'), 1), '°C', 22);
  readout(ctx, 520, 240, 130, 'COND PRESS', fmt(tag(S, 'cond.p'), 1), 'kPa', 22);
  readout(ctx, 444, 326, 110, 'LEVEL', fmt(tag(S, 'ccw.lvl'), 0), '%', 22);
  readout(ctx, 410, 516, 120, 'CCW FLOW', fmt(tag(S, 'ccw.flow'), 0), 'kg/s', 22);
  readout(ctx, 560, 516, 130, 'CCW SUPPLY', fmt(tag(S, 'ccw.t'), 1), '°C', 22);
  readout(ctx, 700, 392, 110, 'RETURN', fmt(tag(S, 'CCS.t'), 1), '°C', 22);
  readout(ctx, 410, 682, 130, 'SERVICE FLOW', fmt(tag(S, 'sw.flow'), 0), 'kg/s', 22);
  readout(ctx, 560, 682, 110, 'SW TEMP', fmt(tag(S, 'SWD.t'), 1), '°C', 22);
}

// ---------- CORE maps ----------
function coreXY(S, i) {
  const p = S.core?.asmXY?.[i];
  return p ? [p[0], p[1]] : null;
}
const FALLBACK_XY = (() => { // 121-assembly pattern on 13x13 if the model has none
  const w = [5, 7, 9, 11, 11, 13, 13, 13, 11, 11, 9, 7, 5], out = [];
  w.forEach((n, r) => { for (let c = 0; c < n; c++) out.push([(13 - n) / 2 + c, r]); });
  return out.slice(0, 121);
})();
const ramp = (v) => { // relative power 0..1.6
  const s = [[0, 25, 40, 110], [0.5, 20, 110, 170], [0.85, 30, 140, 70], [1.1, 185, 165, 20], [1.35, 225, 100, 20], [1.6, 210, 35, 30]];
  let k = 1;
  while (k < s.length - 1 && v > s[k][0]) k++;
  const a = s[k - 1], b = s[k], f = clamp((v - a[0]) / (b[0] - a[0]), 0, 1);
  return `rgb(${[1, 2, 3].map((j) => Math.round(a[j] + (b[j] - a[j]) * f)).join(',')})`;
};
const xeSeen = { t: -1e9, x: 0, word: '' };
/** Whether xenon is building or burning away, judged over five simulated minutes. */
function xeTrend(S) {
  const t = num(S.time), x = -num(S.core?.xenon); if (!Number.isFinite(t + x)) return '';
  if (t < xeSeen.t || t - xeSeen.t > 3600) Object.assign(xeSeen, { t, x, word: '' });
  else if (t - xeSeen.t >= 300) { const d = (x - xeSeen.x) / (t - xeSeen.t) * 3600; xeSeen.word = d > 15 ? 'RISING' : d < -15 ? 'FALLING' : 'STEADY'; xeSeen.t = t; xeSeen.x = x; }
  return xeSeen.word;
}
function drawCore(ctx, S, t) {
  rect(ctx, 0, 0, 1024, 768, C.bg);
  titleBar(ctx, S, 1024, 'CORE MONITOR', 22);
  const core = S.core ?? {}, x0 = 14, y0 = 82, cell = 48;
  text(ctx, 'ASSEMBLY RELATIVE POWER', x0, 62, 17, '#fff');
  for (let i = 0; i < 121; i++) {
    const [c, r] = coreXY(S, i) ?? FALLBACK_XY[i];
    const v = num(core.asm?.[i]), x = x0 + c * cell, y = y0 + r * cell;
    rect(ctx, x + 1, y + 1, cell - 2, cell - 2, Number.isFinite(v) ? ramp(v) : '#141b24');
    text(ctx, fmt(v, 2), x + cell / 2, y + cell / 2 + 1, 17, '#fff', 'center');
  }
  for (let i = 0; i <= 32; i++) rect(ctx, x0 + i * 12, 722, 12, 14, ramp((i / 32) * 1.6));
  for (const v of [0, 0.5, 1, 1.5]) text(ctx, v.toFixed(1), x0 + (v / 1.6) * 396, 750, 15, C.dim, 'center');
  // axial profile
  const ax = 672, ay = 82, aw = 150, ah = 384;
  text(ctx, 'AXIAL POWER', ax - 12, 62, 17, '#fff');
  gridBox(ctx, ax, ay, aw, ah, 4, 12);
  for (let i = 0; i < 12; i++) {
    const v = num(core.axial?.[i]);
    const y = ay + ah - (i + 1) * (ah / 12);
    if (Number.isFinite(v)) { const w = clamp(v / 2, 0, 1) * aw; rect(ctx, ax, y + 3, w, ah / 12 - 6, ramp(v)); }
  }
  line(ctx, [[ax + aw / 2, ay], [ax + aw / 2, ay + ah]], '#8593a4', 1);
  text(ctx, 'TOP', ax - 8, ay + 12, 15, C.dim, 'right'); text(ctx, 'BOT', ax - 8, ay + ah - 12, 15, C.dim, 'right');
  for (const v of [0, 1, 2]) text(ctx, String(v), ax + (v / 2) * aw, ay + ah + 14, 15, C.dim, 'center');
  const rows = [
    ['POWER', fmt(first(tag(S, 'nis.pr'), num(core.power) * 100), 1), '%'],
    ['AXIAL OFFSET', fmt(first(tag(S, 'axial.offset'), num(core.ao)), 1), '%'],
    ['QUAD TILT', fmt(num(core.tilt), 3), ''],
    ['PEAKING Fq', fmt(num(core.fq), 2), ''],
    ['MIN DNBR', fmt(first(num(core.dnbr), tag(S, 'dnbr')), 2), ''],
    ['FUEL AVG', fmt(num(core.tFuelAvg), 0), '°C'],
    ['FUEL MAX', fmt(num(core.tFuelMax), 0), '°C'],
    ['CLAD MAX', fmt(num(core.tClad), 0), '°C'],
    ['CORE EXIT', fmt(num(core.cet), 0), '°C'],
    [`XENON ${xeTrend(S)}`, fmt(-num(core.xenon) / 27.9, 0), '%'], // 100 = normal for steady full power
    ['BORON', fmt(tag(S, 'boron'), 0), 'ppm'],
    ['REACTIVITY', fmt(first(tag(S, 'reactivity'), num(core.rho) * 1e5), 0), 'pcm'],
  ];
  rows.forEach(([l, v, u], i) => {
    const y = 66 + i * 55;
    text(ctx, l, 842, y + 6, 15, C.dim);
    readout(ctx, 926, y + 17, 168, '', v, u, 24);
  });
  // quadrant powers
  text(ctx, 'EXCORE QUADRANTS %', 660, 516, 15, C.dim);
  for (let q = 0; q < 4; q++) readout(ctx, 704 + (q % 2) * 94, 532 + Math.floor(q / 2) * 42, 88, '', fmt(num(core.quad?.[q]), 1), '', 22);
  const failed = num(core.failed), melted = num(core.melted);
  text(ctx, 'FAILED', 704, 634, 15, C.dim, 'center'); readout(ctx, 704, 648, 88, '', fmt(failed * 100, 2), '%', 20, failed > 0.001 ? C.red : C.val);
  text(ctx, 'MELTED', 798, 634, 15, C.dim, 'center'); readout(ctx, 798, 648, 88, '', fmt(melted * 100, 2), '%', 20, melted > 0 ? C.red : C.val);
}

// ---------- ROD POSITIONS ----------
const BANKS = ['SA', 'SB', 'CA', 'CB', 'CC', 'CD'];
function drawRods(ctx, S, t) {
  rect(ctx, 0, 0, 1024, 768, C.bg);
  titleBar(ctx, S, 1024, 'ROD POSITION INDICATION', 22);
  const core = S.core ?? {}, x0 = 14, y0 = 62, cell = 50;
  for (let i = 0; i < 121; i++) {
    const [c, r] = coreXY(S, i) ?? FALLBACK_XY[i];
    rect(ctx, x0 + c * cell + 1, y0 + r * cell + 1, cell - 2, cell - 2, '#0f151d', '#222c37');
  }
  let nStuck = 0, nDrop = 0;
  for (let i = 0; i < 33; i++) {
    const rod = core.rods?.[i];
    if (!rod) continue;
    const [c, r] = coreXY(S, rod.asm) ?? FALLBACK_XY[rod.asm] ?? [0, 0];
    const x = x0 + c * cell, y = y0 + r * cell, pos = num(rod.pos);
    if (rod.stuck) nStuck++;
    if (rod.dropped) nDrop++;
    const bad = rod.stuck || rod.dropped;
    rect(ctx, x + 2, y + 2, cell - 4, cell - 4, '#05080b');
    const h = clamp(nz(pos) / 228, 0, 1) * (cell - 4);
    rect(ctx, x + 2, y + cell - 2 - h, cell - 4, h, '#1d4670');
    rect(ctx, x + 2, y + 2, cell - 4, cell - 4, null, bad ? (flash(t) ? C.amber : '#6a4a00') : '#6f8296', bad ? 4 : 1.5);
    text(ctx, rod.dropped ? 'DRP' : rod.stuck ? 'STK' : String(rod.bank ?? '?'), x + cell / 2, y + 14, 15, bad ? C.amber : C.dim, 'center');
    text(ctx, fmt(pos, 0), x + cell / 2, y + 33, 18, bad ? C.amber : '#fff', 'center');
  }
  if (!core.rods) text(ctx, 'NO ROD DATA', x0 + 325, y0 + 325, 24, C.dim, 'center');
  // bank bars
  const bx = 690, by = 110, bh = 500;
  text(ctx, 'BANK DEMAND  (steps)', bx, 70, 18, '#fff');
  const sel = ['SA', 'SB', 'CA', 'CB', 'CC', 'CD', 'MAN', 'AUTO'][ctl(S, 'ROD_SEL')];
  BANKS.forEach((b, i) => {
    const x = bx + i * 53, pos = first(tag(S, 'bank.' + b), num(core.banks?.[b]));
    text(ctx, b, x + 20, by - 14, 18, sel === b ? C.yellow : C.text, 'center');
    gridBox(ctx, x, by, 40, bh, 1, 8);
    if (Number.isFinite(pos)) { const h = clamp(pos / 228, 0, 1) * bh; rect(ctx, x + 6, by + bh - h, 28, h, b[0] === 'S' ? '#7a5bc2' : '#2f86c8'); }
    readout(ctx, x + 20, by + bh + 8, 50, '', fmt(pos, 0), '', 20);
  });
  text(ctx, `SELECTOR  ${sel ?? '---'}`, bx, 674, 20, C.text);
  const mv = ctl(S, 'ROD_MOVE');
  text(ctx, `MOTION  ${mv === 0 ? 'IN' : mv === 2 ? 'OUT' : 'HOLD'}`, bx, 704, 20, mv === 1 || !Number.isFinite(mv) ? C.text : C.yellow);
  text(ctx, `DROPPED ${nDrop}   STUCK ${nStuck}`, bx, 734, 20, nDrop || nStuck ? C.amber : C.dim);
  if (tag(S, 'rps.trip') === 1) { rect(ctx, 14, 720, 200, 34, flash(t, 1.5) ? C.red : '#6d1712'); text(ctx, 'REACTOR TRIP', 114, 738, 20, '#fff', 'center'); }
}

// ---------- NUCLEAR INSTRUMENTS ----------
const NIS = [
  { k: 'nis.sr', label: 'SOURCE RANGE', unit: 'cps', min: 1, max: 1e6, log: true, color: C.cyan, dec: 0 },
  { k: 'nis.ir', label: 'INTERMEDIATE', unit: 'A', min: 1e-11, max: 1e-3, log: true, color: C.yellow, dec: 2 },
  { k: 'nis.pr', label: 'POWER RANGE', unit: '%', min: 0, max: 125, log: false, color: C.green, dec: 1 },
];
function drawNis(ctx, S, t) {
  layer(ctx, 'nis0', 1024, 768, (g) => {
    rect(g, 0, 0, 1024, 768, C.bg);
    NIS.forEach((n, i) => {
      const y = 76 + i * 230;
      gridBox(g, 86, y, 500, 190, 6, n.log ? Math.round(Math.log10(n.max / n.min)) : 5);
      text(g, n.label, 86, y - 16, 18, '#fff');
      const ticks = n.log ? Array.from({ length: Math.round(Math.log10(n.max / n.min)) + 1 }, (_, j) => j) : [0, 1, 2, 3, 4, 5];
      const m = ticks.length - 1;
      ticks.forEach((j) => {
        if (n.log && m > 7 && j % 2) return;
        const v = n.log ? '1E' + Math.round(Math.log10(n.min) + j) : String((n.max / 5) * j);
        text(g, v, 80, y + 190 - (j / m) * 190, 15, C.dim, 'right');
      });
    });
    text(g, '-30 min', 86, 744, 15, C.dim); text(g, 'NOW', 586, 744, 15, C.dim, 'right');
  });
  titleBar(ctx, S, 1024, 'NUCLEAR INSTRUMENTATION', 22);
  NIS.forEach((n, i) => {
    const y = 76 + i * 230, v = tag(S, n.k);
    strip(ctx, 86, y, 500, 190, n.k, n);
    text(ctx, `${n.k === 'nis.ir' ? (Number.isFinite(v) ? v.toExponential(2) : '---') : fmt(v, n.dec)} ${n.unit}`, 586, y - 16, 22, n.color, 'right');
  });
  const sur = first(tag(S, 'nis.sur'), num(S.core?.sur)), period = first(tag(S, 'period'), num(S.core?.period));
  readout(ctx, 700, 62, 170, 'STARTUP RATE', fmt(sur, 2), 'dpm', 34, sur > 1 ? C.amber : C.val);
  readout(ctx, 900, 62, 170, 'PERIOD', Math.abs(period) >= 999 ? '∞' : fmt(period, 0), 's', 34);
  // 1/M plot
  const px = 672, py = 190, pw = 320, ph = 340;
  text(ctx, '1/M  vs  ROD WITHDRAWAL', 612, 164, 17, '#fff');
  gridBox(ctx, px, py, pw, ph, 6, 5);
  for (const v of [0, 0.2, 0.4, 0.6, 0.8, 1]) text(ctx, v.toFixed(1), px - 8, py + ph - v * ph, 15, C.dim, 'right');
  const X = (x) => px + (x / 1368) * pw, Y = (y) => py + ph - clamp(y, 0, 1.05) * ph;
  for (const v of [0, 456, 912, 1368]) text(ctx, String(v), X(v), py + ph + 14, 15, C.dim, 'center');
  text(ctx, 'total bank steps', px + pw / 2, py + ph + 34, 15, C.dim, 'center');
  const pts = oneOverM.pts;
  if (pts.length > 1) line(ctx, pts.map((p) => [X(p.x), Y(p.y)]), C.cyan, 2);
  for (const p of pts) rect(ctx, X(p.x) - 4, Y(p.y) - 4, 8, 8, C.cyan);
  let ecp = NaN;
  if (pts.length > 1) {
    const a = pts[pts.length - 2], b = pts[pts.length - 1];
    const m = (b.y - a.y) / (b.x - a.x);
    if (m < 0) ecp = b.x - b.y / m;
    if (ecp > 0 && ecp <= 1368) { ctx.setLineDash?.([6, 5]); line(ctx, [[X(b.x), Y(b.y)], [X(ecp), Y(0)]], C.amber, 2); ctx.setLineDash?.([]); }
  }
  if (!pts.length) text(ctx, 'awaiting counts', px + pw / 2, py + ph / 2, 17, C.dim, 'center');
  readout(ctx, 720, 594, 176, 'PREDICTED CRITICAL', ecp > 0 && ecp <= 1368 ? fmt(ecp, 0) : '---', 'stp', 26);
  readout(ctx, 912, 594, 150, '1/M NOW', fmt(pts.length ? oneOverM.c0 / tag(S, 'nis.sr') : NaN, 3), '', 26);
  [['P-6', 'p6'], ['P-7', 'p7'], ['P-10', 'p10'], ['TRIPPED', 'rps.trip']].forEach(([l, k], i) => {
    const x = 612 + i * 100, on = tag(S, k) === 1;
    rect(ctx, x, 678, 90, 36, on ? (k === 'rps.trip' ? C.red : '#c9d4df') : '#141b24', C.edge, 2);
    text(ctx, l, x + 45, 697, 17, on ? '#000' : C.dim, 'center');
  });
}

// ---------- PRESSURIZER P-T ----------
export const psat = (T) => 10 ** (8.14019 - 1810.94 / (244.485 + T)) * 1.33322e-4; // MPa, T in °C
export const tsat = (p) => 1810.94 / (8.14019 - Math.log10(p / 1.33322e-4)) - 244.485;
const pLimit = (T) => 2.6 + 0.55 * Math.exp(0.028 * T); // reactor vessel brittle-fracture heatup limit (approx.)
const PT = { x: 84, y: 66, w: 640, h: 630, tMax: 360, pMax: 18 };
const ptX = (T) => PT.x + (clamp(T, 0, PT.tMax) / PT.tMax) * PT.w;
const ptY = (p) => PT.y + PT.h - (clamp(p, 0, PT.pMax) / PT.pMax) * PT.h;
function pzrStatic(g) {
  rect(g, 0, 0, 1024, 768, C.bg);
  gridBox(g, PT.x, PT.y, PT.w, PT.h, 6, 6);
  for (let T = 0; T <= 360; T += 60) text(g, String(T), ptX(T), PT.y + PT.h + 18, 16, C.dim, 'center');
  for (let p = 0; p <= 18; p += 3) text(g, String(p), PT.x - 10, ptY(p), 16, C.dim, 'right');
  text(g, 'RCS TEMPERATURE °C', PT.x + PT.w / 2, 746, 16, C.dim, 'center');
  text(g, 'MPa', 16, 60, 16, C.dim);
  const curve = (f, a, b, color, lw, dash) => {
    const pts = [];
    for (let T = a; T <= b; T += 2) { const p = f(T); if (p <= PT.pMax) pts.push([ptX(T), ptY(p)]); }
    g.setLineDash?.(dash ?? []); line(g, pts, color, lw); g.setLineDash?.([]);
  };
  curve(psat, 100, 357, C.cyan, 3);
  curve((T) => psat(T + 22), 80, 340, C.yellow, 2, [8, 6]);
  curve(pLimit, 0, 140, C.red, 3);
  line(g, [[PT.x, ptY(16.4)], [PT.x + PT.w, ptY(16.4)]], '#7a2a25', 2);
  text(g, 'SATURATION', ptX(300), ptY(5.6), 16, C.cyan);
  text(g, '22 °C SUBCOOL', ptX(170), ptY(4.4), 16, C.yellow);
  text(g, 'VESSEL LIMIT', ptX(46), ptY(15), 16, C.red);
  text(g, 'HIGH PRESS TRIP', ptX(150), ptY(16.95), 16, '#d0605a');
  // normal operating box
  rect(g, ptX(285), ptY(15.7), ptX(312) - ptX(285), ptY(15.3) - ptY(15.7), 'rgba(47,196,94,0.25)', C.green, 2);
}
function drawPzr(ctx, S, t) {
  layer(ctx, 'pzr0', 1024, 768, pzrStatic);
  titleBar(ctx, S, 1024, 'PRESSURIZER · P-T OPERATING MAP', 22);
  const p = tag(S, 'pzr.p'), T = first(tag(S, 'tavg'), tag(S, 'th1'));
  const n = hist.t.length;
  ctx.strokeStyle = '#d8e2ee'; ctx.lineWidth = 2; ctx.beginPath();
  let pen = false;
  for (let i = 0; i < n; i++) {
    const a = hist.d.tavg[i], b = hist.d['pzr.p'][i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) { pen = false; continue; }
    pen ? ctx.lineTo(ptX(a), ptY(b)) : ctx.moveTo(ptX(a), ptY(b));
    pen = true;
  }
  ctx.stroke();
  if (Number.isFinite(p) && Number.isFinite(T)) {
    const x = ptX(T), y = ptY(p);
    ctx.beginPath(); ctx.arc(x, y, flash(t, 1) ? 10 : 8, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
    line(ctx, [[x - 20, y], [x + 20, y]], '#fff', 1.5); line(ctx, [[x, y - 20], [x, y + 20]], '#fff', 1.5);
  }
  const sc = first(tag(S, 'subcool'), tsat(p) - T);
  readout(ctx, 826, 58, 170, 'PRESSURE', fmt(p, 2), 'MPa', 30);
  readout(ctx, 826, 118, 170, 'T AVERAGE', fmt(T, 1), '°C', 30);
  readout(ctx, 826, 178, 170, 'SUBCOOLING', fmt(sc, 1), '°C', 30, sc < 15 ? C.red : sc < 22 ? C.amber : C.val);
  readout(ctx, 826, 238, 170, 'SAT TEMP', fmt(tsat(p), 0), '°C', 30);
  readout(ctx, 826, 298, 170, 'HEATUP RATE', fmt(tag(S, 'heatrate'), 0), '°C/h', 30, Math.abs(tag(S, 'heatrate')) > 28 ? C.amber : C.val);
  // level bar
  const lx = 940, ly = 392, lh = 300, lvl = tag(S, 'pzr.lvl');
  text(ctx, 'PZR LEVEL', lx + 30, 376, 17, '#fff', 'center');
  vessel(ctx, S, { n: 'PZR', x: lx, y: ly, w: 60, h: lh, rt: 26, rb: 26, f: () => ({ lvl: clamp(nz(lvl) / 100, 0, 1), t: first(tag(S, 'pzr.t'), tag(S, 'PZR.t')), air: tag(S, 'PZR.air') }) });
  for (const v of [0, 25, 50, 75, 100]) text(ctx, String(v), lx - 8, ly + lh - (v / 100) * lh, 15, C.dim, 'right');
  readout(ctx, lx + 30, ly + lh + 14, 84, '', fmt(lvl, 1), '%', 22);
  const htr = tag(S, 'PZR_HTR.out'), spr = tag(S, 'PZR_SPR.out');
  readout(ctx, 800, 400, 120, 'PROP HTRS', fmt(htr, 0), '%', 22);
  text(ctx, 'BACKUP HTRS', 800, 468, 15, C.dim, 'center');
  const bu = state(S, 'PZR_BU');
  rect(ctx, 740, 480, 120, 30, bu === 1 ? C.red : '#141b24', C.edge, 2); text(ctx, bu === 1 ? 'ON' : bu === 0 ? 'OFF' : '---', 800, 496, 18, '#fff', 'center');
  readout(ctx, 800, 522, 120, 'SPRAY', fmt(spr, 0), '%', 22);
  readout(ctx, 800, 576, 120, 'SURGE', fmt(tag(S, 'surge.flow'), 1), 'kg/s', 22);
  readout(ctx, 800, 630, 120, 'PZR LIQUID', fmt(first(tag(S, 'pzr.t'), tag(S, 'PZR.t')), 0), '°C', 22);
}

// ---------- CRITICAL SAFETY FUNCTIONS ----------
const SEV = { G: C.green, Y: C.yellow, O: C.orange, R: C.red };
// each function: list of [question, failed(S), severity, reason]; first failing question wins
const lt = (a, b) => Number.isFinite(a) && a < b;
const gt = (a, b) => Number.isFinite(a) && a > b;
const bothSG = (S) => [tag(S, 'sg1.lvl'), tag(S, 'sg2.lvl')];
export const CSF = [
  ['SUBCRITICALITY', ['nis.pr'], [
    ['PWR < 5% AFTER TRIP', (S) => tag(S, 'rps.trip') === 1 && gt(tag(S, 'nis.pr'), 5), 'R', 'TRIPPED BUT STILL AT POWER'],
    ['IR SUR ≤ 0 AFTER TRIP', (S) => tag(S, 'rps.trip') === 1 && gt(tag(S, 'nis.sur'), 0.05), 'O', 'FLUX RISING AFTER TRIP'],
    ['SUR < 1 dpm', (S) => gt(tag(S, 'nis.sur'), 1), 'Y', 'HIGH STARTUP RATE'],
  ]],
  ['CORE COOLING', ['subcool'], [
    ['CORE EXIT < 650 °C', (S) => gt(num(S.core?.cet), 650), 'R', 'INADEQUATE CORE COOLING'],
    ['CORE EXIT < 370 °C', (S) => gt(num(S.core?.cet), 370), 'O', 'DEGRADED CORE COOLING'],
    ['SUBCOOLING > 15 °C', (S) => lt(tag(S, 'subcool'), 15) && (gt(tag(S, 'tavg'), 100) || lt(tag(S, 'subcool'), 0)), 'Y', 'LOW SUBCOOLING'],
  ]],
  ['HEAT SINK', ['sg1.lvl', 'sg2.lvl'], [
    ['SG LVL OR AFW OK', (S) => gt(tag(S, 'tavg'), 177) && bothSG(S).every((v) => lt(v, 10)) && nz(tag(S, 'af1.flow')) + nz(tag(S, 'af2.flow')) < 25, 'R', 'NO SECONDARY HEAT SINK'],
    ['SG PRESS < 8.2 MPa', (S) => gt(tag(S, 'sg1.p'), 8.2) || gt(tag(S, 'sg2.p'), 8.2), 'Y', 'SG OVERPRESSURE'],
    ['BOTH SG LVL > 20%', (S) => gt(tag(S, 'tavg'), 177) && bothSG(S).some((v) => lt(v, 20)), 'Y', 'LOW SG LEVEL'],
  ]],
  ['RCS INTEGRITY', ['pzr.p'], [
    ['BELOW VESSEL LIMIT', (S) => gt(tag(S, 'pzr.p'), pLimit(tag(S, 'tc1'))) && lt(tag(S, 'tc1'), 150), 'R', 'PRESSURIZED THERMAL SHOCK'],
    ['COOLDOWN < 55 °C/h', (S) => lt(tag(S, 'heatrate'), -55), 'O', 'EXCESSIVE COOLDOWN'],
    ['PRESSURE < 16.4 MPa', (S) => gt(tag(S, 'pzr.p'), 16.4), 'Y', 'HIGH RCS PRESSURE'],
  ]],
  ['CONTAINMENT', ['ctmt.p'], [
    ['PRESS < 400 kPa g', (S) => gt(tag(S, 'ctmt.p'), 400) || gt(tag(S, 'ctmt.h2'), 4), 'R', 'CONTAINMENT CHALLENGED'],
    ['PRESS < 30 kPa g', (S) => gt(tag(S, 'ctmt.p'), 30), 'O', 'CONTAINMENT PRESSURIZED'],
    ['RAD AND SUMP NORMAL', (S) => gt(tag(S, 'ctmt.rad'), 10) || gt(tag(S, 'ctmt.sump'), 1), 'Y', 'RADIATION OR SUMP HIGH'],
  ]],
  ['INVENTORY', ['pzr.lvl', 'rv.lvl'], [
    ['VESSEL LVL > 60%', (S) => lt(tag(S, 'rv.lvl'), 60), 'O', 'VOID IN REACTOR VESSEL'],
    ['PZR LVL > 17%', (S) => lt(tag(S, 'pzr.lvl'), 17), 'Y', 'LOW PRESSURIZER LEVEL'],
    ['PZR LVL < 92%', (S) => gt(tag(S, 'pzr.lvl'), 92), 'Y', 'PRESSURIZER NEARLY SOLID'],
  ]],
];
export function csfStatus(S, fn) {
  const [, need, tests] = fn;
  for (let i = 0; i < tests.length; i++) if (tests[i][1](S)) return { sev: tests[i][2], reason: tests[i][3], at: i };
  if (!need.some((k) => Number.isFinite(tag(S, k)))) return { sev: null, reason: 'NO DATA', at: -1 };
  return { sev: 'G', reason: 'SATISFIED', at: tests.length };
}
function drawSafety(ctx, S, t) {
  rect(ctx, 0, 0, 1024, 768, C.bg);
  titleBar(ctx, S, 1024, 'CRITICAL SAFETY FUNCTIONS', 22);
  CSF.forEach((fn, row) => {
    const y = 50 + row * 119, st = csfStatus(S, fn), col = st.sev ? SEV[st.sev] : C.grey;
    const alarmOn = st.sev === 'R' || st.sev === 'O';
    rect(ctx, 8, y, 1008, 113, C.panel, C.edge, 2);
    rect(ctx, 8, y, 12, 113, col);
    text(ctx, fn[0], 30, y + 30, 18, '#fff');
    text(ctx, st.sev ? { G: 'GREEN', Y: 'YELLOW', O: 'ORANGE', R: 'RED' }[st.sev] : '---', 30, y + 62, 24, col);
    fn[2].forEach((q, i) => {
      const x = 196 + i * 208, on = st.at > i, here = st.at === i;
      line(ctx, [[x - 14, y + 33], [x, y + 33]], on || here ? col : C.edge, 4);
      rect(ctx, x, y + 14, 194, 38, here ? '#2a1d10' : '#05080b', here ? SEV[q[2]] : on ? col : C.edge, 2);
      text(ctx, q[0], x + 97, y + 34, 15, here || on ? '#fff' : C.dim, 'center');
      line(ctx, [[x + 97, y + 52], [x + 97, y + 68]], here ? SEV[q[2]] : C.edge, here ? 5 : 2);
      rect(ctx, x + 56, y + 68, 82, 12, here ? (alarmOn && !flash(t) ? '#4a1410' : SEV[q[2]]) : '#05080b', SEV[q[2]], 1);
      text(ctx, 'NO', x + 104, y + 60, 15, here ? '#fff' : C.dim);
      if (on) text(ctx, 'YES', x + 194, y + 66, 15, C.dim, 'right');
    });
    line(ctx, [[806, y + 33], [830, y + 33]], st.at >= fn[2].length ? col : C.edge, 4);
    rect(ctx, 830, y + 14, 176, 38, st.sev === 'G' ? C.green : '#05080b', C.green, 2);
    text(ctx, 'SATISFIED', 918, y + 34, 18, st.sev === 'G' ? '#000' : C.dim, 'center');
    text(ctx, st.reason, 1004, y + 96, 18, col, 'right');
  });
}

// ---------- TURBINE SUPERVISORY ----------
const vibTrail = [];
function dial(ctx, x, y, r, v, min, max, label, unit, dec = 0) {
  const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
  ctx.beginPath(); ctx.arc(x, y, r, a0, a1); ctx.strokeStyle = C.wall; ctx.lineWidth = 3; ctx.stroke();
  for (let i = 0; i <= 10; i++) { const a = a0 + ((a1 - a0) * i) / 10; line(ctx, [[x + Math.cos(a) * (r - 9), y + Math.sin(a) * (r - 9)], [x + Math.cos(a) * r, y + Math.sin(a) * r]], C.wall, 2); }
  if (Number.isFinite(v)) {
    const a = a0 + (a1 - a0) * clamp((v - min) / (max - min), 0, 1);
    line(ctx, [[x, y], [x + Math.cos(a) * (r - 12), y + Math.sin(a) * (r - 12)]], '#fff', 4);
  }
  text(ctx, label, x, y + r * 0.24, 15, C.text, 'center');
  readout(ctx, x, y + r * 0.44, r * 1.5, '', fmt(v, dec), unit, 24);
}
function drawTurbine(ctx, S, t) {
  rect(ctx, 0, 0, 1024, 768, C.bg);
  titleBar(ctx, S, 1024, 'TURBINE SUPERVISORY', 22);
  const rpm = tag(S, 'turb.rpm'), vib = tag(S, 'turb.vib');
  dial(ctx, 160, 210, 140, rpm, 0, 2200, 'SPEED', 'rpm');
  // vibration vs speed
  const gx = 374, gy = 82, gw = 336, gh = 270;
  text(ctx, 'VIBRATION µm vs SPEED', 330, 62, 17, '#fff');
  gridBox(ctx, gx, gy, gw, gh, 4, 5);
  const X = (r) => gx + clamp(r / 2000, 0, 1) * gw, Y = (v) => gy + gh - clamp(v / 250, 0, 1) * gh;
  for (const v of [0, 500, 1000, 1500, 2000]) text(ctx, String(v), X(v), gy + gh + 14, 15, C.dim, 'center');
  for (const v of [0, 50, 100, 150, 200, 250]) text(ctx, String(v), gx - 7, Y(v), 15, C.dim, 'right');
  line(ctx, [[gx, Y(125)], [gx + gw, Y(125)]], '#8a6a10', 2);
  line(ctx, [[gx, Y(200)], [gx + gw, Y(200)]], '#8a2a22', 2);
  if (Number.isFinite(rpm) && Number.isFinite(vib)) {
    const last = vibTrail[vibTrail.length - 1];
    if (!last || Math.abs(last[0] - rpm) > 8 || Math.abs(last[1] - vib) > 4) { vibTrail.push([rpm, vib]); if (vibTrail.length > 300) vibTrail.shift(); }
  }
  if (vibTrail.length > 1) line(ctx, vibTrail.map(([r, v]) => [X(r), Y(v)]), C.cyan, 2);
  if (Number.isFinite(rpm) && Number.isFinite(vib)) rect(ctx, X(rpm) - 6, Y(vib) - 6, 12, 12, '#fff');
  // synchroscope
  const sx = 868, sy = 208, sr = 112;
  const ang = first(tag(S, 'gen.sync'), num(S.turb?.angle)), on = state(S, 'SYNC') === 1 || ctl(S, 'SYNC') === 1;
  text(ctx, 'SYNCHROSCOPE', sx, 62, 17, '#fff', 'center');
  ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fillStyle = '#05080b'; ctx.fill(); ctx.strokeStyle = C.wall; ctx.lineWidth = 3; ctx.stroke();
  ctx.beginPath(); ctx.arc(sx, sy, sr - 8, -Math.PI / 2 - 0.18, -Math.PI / 2 + 0.18); ctx.strokeStyle = C.green; ctx.lineWidth = 12; ctx.stroke();
  text(ctx, 'SLOW', sx - 66, sy + 40, 15, C.dim, 'center'); text(ctx, 'FAST', sx + 66, sy + 40, 15, C.dim, 'center');
  if (on && Number.isFinite(ang)) {
    const a = (ang * Math.PI) / 180 - Math.PI / 2;
    line(ctx, [[sx, sy], [sx + Math.cos(a) * (sr - 20), sy + Math.sin(a) * (sr - 20)]], '#fff', 5);
  } else text(ctx, 'OFF', sx, sy - 30, 22, C.dim, 'center');
  const bk = tag(S, 'gen.bk');
  rect(ctx, sx - 100, 334, 200, 34, bk === 1 ? C.red : C.green, '#e8eef4', 2);
  text(ctx, bk === 1 ? 'GEN BKR CLOSED' : 'GEN BKR OPEN', sx, 352, 18, '#000', 'center');
  // row of dials
  dial(ctx, 100, 480, 82, tag(S, 'cond.p'), 0, 110, 'VACUUM', 'kPa', 1);
  dial(ctx, 306, 480, 82, tag(S, 'gen.mw'), 0, 800, 'LOAD', 'MW');
  dial(ctx, 512, 480, 82, tag(S, 'turb.gv'), 0, 100, 'GOVERNOR', '%');
  dial(ctx, 718, 480, 82, tag(S, 'gen.hz'), 55, 65, 'FREQUENCY', 'Hz', 2);
  dial(ctx, 924, 480, 82, tag(S, 'gen.kv'), 0, 26, 'GEN VOLTS', 'kV', 1);
  const cells = [
    ['VIBRATION', vib, 0, 'µm', vib > 125], ['BEARING', tag(S, 'turb.brgt'), 0, '°C', tag(S, 'turb.brgt') > 95], ['LUBE OIL', tag(S, 'turb.oilp'), 2, 'bar', tag(S, 'turb.oilp') < 1 && rpm > 60],
    ['ECCENTRICITY', tag(S, 'turb.ecc'), 0, 'µm', tag(S, 'turb.ecc') > 50], ['ROTOR-CASE ΔT', tag(S, 'turb.diffx'), 0, '°C', tag(S, 'turb.diffx') > 70 || tag(S, 'turb.diffx') < -50], ['STATOR', tag(S, 'gen.temp'), 0, '°C', tag(S, 'gen.temp') > 100],
  ];
  cells.forEach(([l, v, d, u, bad], i) => readout(ctx, 90 + i * 169, 590, 154, l, fmt(v, d), u, 30, bad ? C.amber : C.val));
  ['TLOP', 'TLOE', 'EHC', 'TGR'].forEach((id, i) => {
    pump(ctx, S, id, 60 + i * 170, 704, 20, 'r', t);
    text(ctx, ['LUBE OIL PUMP', 'EMERG OIL', 'EHC PUMP', 'TURNING GEAR'][i], 88 + i * 170, 704, 15, C.text);
  });
  const trip = S.turb?.tripCause;
  text(ctx, trip ? `TRIP: ${String(trip).toUpperCase().slice(0, 28)}` : S.turb?.latched ? 'LATCHED' : '', 1012, 738, 18, trip ? C.amber : C.green, 'right');
}

// ---------- ELECTRICAL one-line ----------
function drawElec(ctx, S, t) {
  rect(ctx, 0, 0, 1024, 768, C.bg);
  titleBar(ctx, S, 1024, 'ELECTRICAL ONE-LINE', 22);
  const gridLive = tag(S, 'grid.kv') > 100, b1 = tag(S, 'bus1.kv') > 3, b2 = tag(S, 'bus2.kv') > 3;
  const ea = tag(S, 'esa.kv') > 2, eb = tag(S, 'esb.kv') > 2, genLive = tag(S, 'gen.kv') > 5;
  const hv = '#d94fd0', mv = C.red, lv = C.orange, dc = C.yellow, dead = '#4a5360';
  const wire = (pts, on, color) => line(ctx, pts, on ? color : dead, 5);
  const bus = (x, y, w, on, color) => rect(ctx, x, y - 6, w, 12, on ? color : dead);
  const brk = (x, y, id, label, lx = 22) => {
    const st = state(S, id);
    rect(ctx, x - 13, y - 13, 26, 26, stColor(st, t), '#e8eef4', 2);
    text(ctx, st === 1 ? '|' : st === 3 ? 'X' : '—', x, y + 1, 18, '#000', 'center');
    if (label) text(ctx, label, x + lx, y, 15, C.dim, lx < 0 ? 'right' : 'left');
  };
  const xfmr = (x, y) => { for (const dy of [-10, 10]) { ctx.beginPath(); ctx.arc(x, y + dy, 16, 0, Math.PI * 2); ctx.fillStyle = C.bg; ctx.fill(); ctx.strokeStyle = C.text; ctx.lineWidth = 2; ctx.stroke(); } };
  // switchyard
  bus(80, 92, 864, gridLive, hv);
  text(ctx, 'SWITCHYARD', 80, 66, 18, '#fff'); text(ctx, `${fmt(tag(S, 'grid.kv'), 0)} kV`, 944, 66, 22, C.val, 'right');
  // generator and unit aux transformer
  const genBk = tag(S, 'gen.bk') === 1;
  wire([[512, 92], [512, 150]], gridLive, hv); wire([[512, 150], [512, 190]], genBk ? gridLive || genLive : genLive, mv);
  rect(ctx, 499, 137, 26, 26, genBk ? C.red : C.green, '#e8eef4', 2); text(ctx, 'GEN BKR', 534, 150, 15, C.dim);
  ctx.beginPath(); ctx.arc(512, 222, 32, 0, Math.PI * 2); ctx.fillStyle = genLive ? mv : '#141b24'; ctx.fill(); ctx.strokeStyle = C.text; ctx.lineWidth = 2; ctx.stroke();
  text(ctx, 'G', 512, 223, 26, '#fff', 'center');
  text(ctx, `${fmt(tag(S, 'gen.mw'), 0)} MW`, 556, 214, 22, C.val); text(ctx, `${fmt(tag(S, 'gen.kv'), 1)} kV`, 556, 240, 18, C.val);
  const feed = genBk ? gridLive || genLive : genLive;
  wire([[512, 176], [340, 176], [340, 210]], feed, mv);
  wire([[512, 176], [720, 176], [720, 210]], feed, mv);
  // startup transformers from switchyard, unit aux from generator
  for (const [x, on] of [[130, gridLive], [894, gridLive]]) wire([[x, 92], [x, 232]], on, hv);
  xfmr(130, 236); xfmr(894, 236); xfmr(340, 236); xfmr(720, 236);
  text(ctx, 'SUT 1', 154, 236, 15, C.dim); text(ctx, 'SUT 2', 870, 236, 15, C.dim, 'right');
  text(ctx, 'UAT 1', 364, 236, 15, C.dim); text(ctx, 'UAT 2', 696, 236, 15, C.dim, 'right');
  wire([[130, 262], [130, 340]], gridLive, mv); wire([[340, 262], [340, 340]], feed, mv);
  wire([[720, 262], [720, 340]], feed, mv); wire([[894, 262], [894, 340]], gridLive, mv);
  brk(130, 298, 'BK_SUT1', ''); brk(340, 298, 'BK_UAT1', ''); brk(720, 298, 'BK_UAT2', ''); brk(894, 298, 'BK_SUT2', '');
  bus(80, 346, 320, b1, mv); bus(624, 346, 320, b2, mv);
  text(ctx, `BUS 1   ${fmt(tag(S, 'bus1.kv'), 2)} kV`, 150, 370, 20, b1 ? C.val : C.dim);
  text(ctx, `BUS 2   ${fmt(tag(S, 'bus2.kv'), 2)} kV`, 874, 370, 20, b2 ? C.val : C.dim, 'right');
  // ESF buses
  for (const [x, src, srcOn, id, bkid, onBus, name, k, dg, dgbk, lx] of [
    [100, 100, b1, 'BK_ESA', 'BK_ESA', ea, 'ESF BUS A', 'esa.kv', 'DGA', 'BK_DGA', 1],
    [924, 924, b2, 'BK_ESB', 'BK_ESB', eb, 'ESF BUS B', 'esb.kv', 'DGB', 'BK_DGB', -1]]) {
    wire([[x, 346], [src, 476]], srcOn, mv); brk(x, 415, bkid, 'OFFSITE', 22 * lx);
    const bx = lx > 0 ? 60 : 664;
    bus(bx, 482, 300, onBus, lv);
    text(ctx, `${name}  ${fmt(tag(S, k), 2)} kV`, bx + 150, 458, 20, onBus ? C.val : C.dim, 'center');
    const gx = lx > 0 ? 270 : 754, rpm = tag(S, dg.toLowerCase() + '.rpm');
    wire([[gx, 482], [gx, 560]], onBus || state(S, dgbk) === 1, lv); brk(gx, 524, dgbk, 'DG BKR', 22 * lx);
    ctx.beginPath(); ctx.arc(gx, 592, 32, 0, Math.PI * 2); ctx.fillStyle = rpm > 50 ? '#7a3c08' : '#141b24'; ctx.fill(); ctx.strokeStyle = stColor(state(S, dg), t); ctx.lineWidth = 5; ctx.stroke();
    text(ctx, 'DG', gx, 593, 20, '#fff', 'center');
    text(ctx, `DIESEL ${dg.slice(-1)}`, gx + 44 * lx, 576, 17, C.text, lx > 0 ? 'left' : 'right');
    text(ctx, `${fmt(rpm, 0)} rpm`, gx + 44 * lx, 599, 18, C.val, lx > 0 ? 'left' : 'right');
    text(ctx, `${fmt(tag(S, dg.toLowerCase() + '.mw'), 1)} MW`, gx + 44 * lx, 621, 18, C.val, lx > 0 ? 'left' : 'right');
    // charger, DC bus, battery
    const cx = lx > 0 ? 100 : 924, dcv = tag(S, lx > 0 ? 'dca.v' : 'dcb.v'), chg = ctl(S, lx > 0 ? 'CHGR_A' : 'CHGR_B');
    wire([[cx, 482], [cx, 672]], onBus, lv);
    rect(ctx, cx - 28, 632, 56, 28, chg === 1 && onBus ? '#6a5a00' : '#141b24', C.text, 2); text(ctx, 'CHGR', cx, 647, 15, '#fff', 'center');
    wire([[cx, 660], [cx, 690]], chg === 1 && onBus, dc);
    const dx = lx > 0 ? 60 : 664;
    bus(dx, 696, 300, dcv > 100, dc);
    text(ctx, `DC BUS ${lx > 0 ? 'A' : 'B'}  ${fmt(dcv, 0)} V`, dx + 150, 674, 18, dcv > 100 ? C.val : C.dim, 'center');
    const bax = lx > 0 ? 300 : 724;
    wire([[bax, 696], [bax, 722]], dcv > 20, dc);
    for (let i = 0; i < 4; i++) line(ctx, [[bax - (i % 2 ? 9 : 20), 724 + i * 8], [bax + (i % 2 ? 9 : 20), 724 + i * 8]], C.text, 3);
    text(ctx, 'BATTERY', bax - 30, 736, 15, C.dim, 'right');
  }
  readout(ctx, 512, 420, 140, 'INSTRUMENT AIR', fmt(tag(S, 'ia.p'), 1), 'bar', 26);
  for (const [i, id] of [[0, 'IAC1'], [1, 'IAC2'], [2, 'IAC3']]) { pump(ctx, S, id, 456 + i * 56, 500, 18, 'r', t); }
}

// ---------- TRENDS ----------
export const TREND_GROUPS = [
  { title: 'REACTOR COOLANT', traces: [['tavg', 'T AVERAGE', '°C', 0, 350, 1], ['pzr.p', 'PZR PRESSURE', 'MPa', 0, 18, 2], ['pzr.lvl', 'PZR LEVEL', '%', 0, 100, 1], ['subcool', 'SUBCOOLING', '°C', 0, 200, 1]] },
  { title: 'REACTOR', traces: [['nis.pr', 'POWER RANGE', '%', 0, 120, 1], ['pwr.th', 'THERMAL POWER', 'MW', 0, 2400, 0], ['boron', 'RCS BORON', 'ppm', 0, 3000, 0], ['reactivity', 'REACTIVITY', 'pcm', -500, 500, 0]] },
  { title: 'SECONDARY', traces: [['sg1.lvl', 'SG 1 LEVEL', '%', 0, 100, 1], ['sg2.lvl', 'SG 2 LEVEL', '%', 0, 100, 1], ['SH.p', 'STEAM HEADER', 'MPa', 0, 9, 2], ['cond.p', 'COND PRESSURE', 'kPa', 0, 110, 1]] },
  { title: 'TURBINE GENERATOR', traces: [['turb.rpm', 'SPEED', 'rpm', 0, 2000, 0], ['gen.mw', 'LOAD', 'MW', 0, 800, 0], ['turb.vib', 'VIBRATION', 'µm', 0, 250, 0], ['fw.t', 'FEED TEMP', '°C', 0, 250, 0]] },
];
export const trendState = { group: 0, cycleTrend() { this.group = (this.group + 1) % TREND_GROUPS.length; return this.group; } };
const TRACE_C = [C.cyan, C.yellow, C.green, '#ff7ad0'];
function drawTrends(ctx, S) {
  const g = TREND_GROUPS[((trendState.group % TREND_GROUPS.length) + TREND_GROUPS.length) % TREND_GROUPS.length];
  rect(ctx, 0, 0, 1024, 768, C.bg);
  titleBar(ctx, S, 1024, 'TRENDS · ' + g.title, 22);
  g.traces.forEach(([k, label, unit, min, max, dec], i) => {
    const y = 52 + i * 172;
    text(ctx, label, 14, y + 22, 18, TRACE_C[i]);
    readout(ctx, 99, y + 46, 170, '', fmt(tag(S, k), dec), unit, 30, TRACE_C[i]);
    text(ctx, `range ${min} – ${max}`, 14, y + 108, 15, C.dim);
    gridBox(ctx, 250, y + 6, 760, 158, 6, 4);
    text(ctx, String(max), 244, y + 16, 15, C.dim, 'right'); text(ctx, String(min), 244, y + 154, 15, C.dim, 'right');
    strip(ctx, 250, y + 6, 760, 158, k, { min, max, color: TRACE_C[i] });
  });
  text(ctx, '-30 min', 250, 750, 15, C.dim); text(ctx, '-20', 503, 750, 15, C.dim, 'center'); text(ctx, '-10', 757, 750, 15, C.dim, 'center'); text(ctx, 'NOW', 1010, 750, 15, C.dim, 'right');
}

// ---------- EVENT LOG ----------
function drawLog(ctx, S) {
  rect(ctx, 0, 0, 1024, 768, C.bg);
  titleBar(ctx, S, 1024, 'EVENT LOG', 22);
  const log = Array.isArray(S.log) ? S.log : [], rows = 28, items = log.slice(-rows);
  items.forEach((e, i) => {
    const y = 66 + (rows - items.length + i) * 25;
    const col = e?.pri === 1 ? '#ff5a4e' : e?.pri === 2 ? C.amber : C.text;
    text(ctx, hms(num(e?.t)), 14, y, 18, C.dim);
    text(ctx, String(e?.msg ?? '').slice(0, 80), 122, y, 18, col);
  });
  if (!items.length) text(ctx, 'NO EVENTS RECORDED', 512, 400, 22, C.dim, 'center');
}

let gridCache = {};
function drawGrid(ctx, S) {
  rect(ctx, 0, 0, 1024, 768, C.bg); titleBar(ctx, S, 1024, 'GRID DISPATCH', 22);
  const g = S.s?.grid; if (!g) { text(ctx, 'NO LINK TO DISPATCH', 512, 400, 22, C.dim, 'center'); return; }
  const t = num(S.time), mw = Math.max(0, num(S.tags?.['gen.mw']) || 0), off = !g.on, bad = Math.abs(g.dev || 0) > BAND, ok = '#4fd46a', big = (x, l, v, u, c) => { text(ctx, l, x, 72, 18, C.text); text(ctx, v, x, 112, 44, c); text(ctx, u, x, 146, 17, C.dim); };
  big(30, 'SCHEDULE NOW', off ? 'OFF LINE' : g.ref.toFixed(0), off ? 'not synchronised' : 'MW', off ? C.dim : '#ffffff'); big(300, 'YOUR OUTPUT', mw.toFixed(0), 'MW', off ? C.dim : bad ? C.amber : ok); big(500, 'DIFFERENCE', off ? '---' : (Math.round(g.dev) > 0 ? '+' : '') + (Math.round(g.dev || 0) || 0), `band +/-${BAND} MW`, off ? C.dim : bad ? C.amber : ok); big(740, 'GRID FREQUENCY', num(g.hz).toFixed(2), 'Hz', Math.abs(g.hz - 60) > 0.05 ? C.amber : ok);
  text(ctx, g.start ? `START-UP   COME UP TO ${g.target} MW AT YOUR OWN PACE` : g.next ? `NEXT ORDER   ${g.next.mw} MW FROM ${clock(g.next.at)}` : `ORDER   HOLD ${g.target} MW`, 30, 190, 24, g.next ? C.amber : '#ffffff');
  if (g.ev) text(ctx, g.ev.msg.toUpperCase(), 30, 222, 18, C.amber);
  // 24 h plan for this unit, with a bright line at now
  const X = 70, Y = 262, W = 920, Hh = 300, t0 = t - 4 * 3600, px = (s) => X + (s - t0) / 86400 * W, py = (m) => Y + Hh - m / 700 * Hh;
  rect(ctx, X, Y, W, Hh, '#020406', C.edge);
  for (let m = 0; m <= 600; m += 200) { rect(ctx, X, py(m), W, 1, '#22303c'); text(ctx, String(m), X - 8, py(m), 16, C.dim, 'right'); }
  for (let h = Math.ceil((t0 + 28800) / 10800) * 10800 - 28800; h < t0 + 86400; h += 10800) { rect(ctx, px(h), Y, 1, Hh, '#1a2630'); text(ctx, clock(h), px(h), Y + Hh + 16, 16, C.dim, 'center'); }
  // forecasts are costly to recompute every frame: refresh once per simulated ten minutes
  const key = Math.floor(t / 600) + '|' + g.wx?.seed + '|' + g.wx?.doy; if (!g.wx) return;
  if (gridCache.key !== key) { gridCache = { key, p: [], d: [], n: [], x: [] }; const k0 = Math.floor(t / 600) * 600 - 4 * 3600; gridCache.t0 = k0; for (let i = 0; i <= 98; i++) { const q = k0 + i * 900; gridCache.p.push(plan(g, q)); gridCache.d.push(demand(g, q)); gridCache.n.push(netDemand(g, q)); } for (let i = 0; i < 6; i++) gridCache.x.push(weatherAt(g.wx, k0 + (4 + i * 4) * 3600)); }
  const at = (a, s) => { const u = Math.max(0, Math.min(97.999, (s - gridCache.t0) / 900)), i = u | 0; return a[i] + (a[i + 1] - a[i]) * (u - i); }, py2 = (m) => Y + Hh - m / 13000 * Hh;
  const line = (f, col, w) => { ctx.beginPath(); for (let i = 0; i <= 96; i++) { const s = t0 + i * 900; i ? ctx.lineTo(px(s), f(s)) : ctx.moveTo(px(s), f(s)); } ctx.strokeStyle = col; ctx.lineWidth = w; ctx.stroke(); };
  ctx.save(); ctx.beginPath(); ctx.rect(X, Y, W, Hh); ctx.clip();
  ctx.beginPath(); for (let i = 0; i <= 96; i++) ctx.lineTo(px(t0 + i * 900), py2(at(gridCache.d, t0 + i * 900))); for (let i = 96; i >= 0; i--) ctx.lineTo(px(t0 + i * 900), py2(at(gridCache.n, t0 + i * 900))); ctx.fillStyle = '#1f5a45'; ctx.fill();
  line((s) => py2(at(gridCache.d, s)), '#6fa0d0', 2); line((s) => py(at(gridCache.p, s)), '#f0f4f8', 3); ctx.restore();
  rect(ctx, px(t) - 1, Y, 2, Hh, C.amber); rect(ctx, px(t) - 6, py(mw) - 6, 12, 12, off ? C.dim : bad ? C.amber : ok);
  text(ctx, 'WHITE: PLAN FOR UNIT 1', X, 604, 16, '#f0f4f8'); text(ctx, 'BLUE: REGIONAL DEMAND', 310, 604, 16, '#7fb0e0'); text(ctx, 'GREEN: WIND + SOLAR', 550, 604, 16, '#4fc08d'); text(ctx, 'SQUARE: YOU, NOW', 990, 604, 16, C.text, 'right');
  const low = (x, l, v, c = '#ffffff') => { text(ctx, l, x, 634, 16, C.text); text(ctx, v, x, 662, 25, c); };
  const w = g.now; if (w) {
    rect(ctx, 0, 686, 1024, 82, '#0b141c'); text(ctx, `${season(g.wx, t).toUpperCase()}   ${w.sky.toUpperCase()}`, 30, 708, 20, w.storm ? C.amber : '#ffffff'); text(ctx, `${w.temp.toFixed(0)}°C   WIND ${(w.wind * 3.6).toFixed(0)} KM/H   SEA ${w.sea.toFixed(0)}°C`, 30, 742, 18, C.text);
    text(ctx, `WIND FARMS ${num(g.wind).toFixed(0)} MW`, 470, 708, 18, '#4fc08d'); text(ctx, `SOLAR ${num(g.solar).toFixed(0)} MW`, 470, 742, 18, '#4fc08d');
    gridCache.x.slice(1, 5).forEach((f, i) => { const q = 742 + i * 76; text(ctx, clock(gridCache.t0 + (8 + i * 4) * 3600).slice(0, 2) + 'h', q, 702, 15, C.dim, 'center'); text(ctx, f.temp.toFixed(0) + '°', q, 724, 20, '#ffffff', 'center'); text(ctx, f.sky.split(' ').pop().slice(0, 9), q, 748, 15, f.storm ? C.amber : C.text, 'center'); });
  }
  low(30, 'REGIONAL DEMAND', num(g.demand).toFixed(0) + ' MW'); low(290, 'PRICE', '$' + num(g.price).toFixed(0) + '/MWh'); low(490, 'ENERGY SOLD', num(g.sold).toFixed(0) + ' MWh'); low(700, 'ACCOUNT', (g.cash < 0 ? '-$' : '$') + Math.abs(g.cash).toLocaleString('en-US', { maximumFractionDigits: 0 }), g.cash < 0 ? '#ff5a4e' : ok); low(900, 'ON TIME', g.tOn > 0 ? (100 * g.tOk / g.tOn).toFixed(0) + '%' : '---');
}
const EMPTY = {};
const screen = (title, w, h, fn) => ({
  title, w, h,
  draw(ctx, sim, t) {
    const S = sim ?? EMPTY;
    sample(S);
    ctx.save();
    fn(ctx, S, Number.isFinite(t) ? t : 0);
    ctx.restore();
  },
});
export const SCREENS = {
  primary: screen('Reactor Coolant & Safeguards', 1920, 1080, drawPrimary),
  secondary: screen('Steam & Feedwater', 1920, 1080, drawSecondary),
  cooling: screen('Cooling Water', 1024, 768, drawCooling),
  core: screen('Core Monitor', 1024, 768, drawCore),
  rodpos: screen('Rod Position', 1024, 768, drawRods),
  nis: screen('Nuclear Instruments', 1024, 768, drawNis),
  pzr: screen('Pressurizer', 1024, 768, drawPzr),
  safety: screen('Safety Functions', 1024, 768, drawSafety),
  turbine: screen('Turbine Supervisory', 1024, 768, drawTurbine),
  grid: screen('Grid Dispatch', 1024, 768, drawGrid),
  elec: screen('Electrical', 1024, 768, drawElec),
  trends: screen('Trends', 1024, 768, drawTrends),
  log: screen('Event Log', 1024, 768, drawLog),
};
