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
export const fmt = (v, dec = 0) => (Number.isFinite(v) ? (Math.abs(v) >= 1e5 ? v.toExponential(1) : v.toFixed(dec).replace(/^-(?=[0.]+$)/, '')) : '---');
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
const HIST_KEYS = ['tavg', 'pzr.p', 'pzr.lvl', 'subcool', 'nis.pr', 'pwr.th', 'boron', 'reactivity', 'sg1.lvl', 'sg2.lvl', 'sg3.lvl', 'sg4.lvl', 'SH.p', 'cond.p', 'turb.rpm', 'gen.mw', 'turb.vib', 'fw.t', 'nis.sr', 'nis.ir', 'th1'];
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
const LOOPS = [1, 2, 3, 4];
const open = (S, id) => state(S, id) === 1;
const jq = (...names) => jsum(...names.map((n) => J(n)));
const porvQ = (k) => J('PORV' + k, (S) => (open(S, 'PORV' + k) && open(S, 'PBLK' + k) ? 40 : 0));
const csQ = jq('CSP1', 'CSP2');
const siQ = jq(...LOOPS.map((k) => 'SIP' + k));
const rhrQ = jq(...LOOPS.map((k) => 'RHR' + k));
// loops 1 and 3 on the left of the vessel, 2 and 4 mirrored on the right
const LOOP = LOOPS.map((k) => {
  const right = k % 2 === 0, low = k > 2;
  return { k, X: (x) => (right ? 1400 - x : x), top: low ? 430 : 90, sgh: low ? 220 : 250, yH: low ? 610 : 300, yV: low ? 390 : 300, yX: low ? 678 : 385, yC: low ? 435 : 345, xC: low ? 510 : 420, riser: low ? 545 : 440, rows: low ? 440 : 90 };
});
const PUMP_Y = { CSP: [110, 160], SIP: [250, 300, 350, 400], RHR: [480, 530, 580, 630], CHP: [700, 750] };

const loopPipes = ({ k, X, top, yH, yV, yX, yC, xC, riser }) => {
  const o = { d: 16, z: 4, nom: 5850 }, q = (j) => ({ ...o, q: J(j + k, `loop${k}.flow`) });
  const hl = yV === yH ? [[X(622), yH], [X(150), yH]] : [[X(622), yV], [X(470), yV], [X(470), yH], [X(150), yH]];
  return [
    P('HL' + k, hl, q('HLN')),
    P('SGA' + k, [[X(150), yH], [X(150), top + 60], [X(120), top + 60]], { ...q('SGI'), d: 12 }),
    P('SGB' + k, [[X(120), top + 60], [X(90), top + 60], [X(90), yH]], { ...q('UBEND'), d: 12 }),
    P('XL' + k, [[X(90), yH], [X(90), yX], [X(285), yX]], q('SGO')),
    P('CL' + k, [[X(315), yX], [X(xC), yX], [X(xC), yC], [X(596), yC]], q('CLN')),
    // one injection riser per cold leg: safety injection, residual heat removal, accumulator (and charging on loop 1)
    P('SID', [[X(riser), 818], [X(riser), yC]], { d: 8, z: 2, q: jq('SII' + k, 'RHI' + k, 'ACI' + k, ...(k === 1 ? ['CHG'] : [])), nom: 150 }),
    P('RHD', [[X(riser), 834], [X(riser), 818]], { d: 8, z: 1, q: J('RHI' + k), nom: 150 }),
    P('ACC' + k, k > 2 ? [[X(250), 760], [X(riser), 760]] : [[X(100), 714], [X(100), 707], [X(riser), 707]], { d: 8, z: 3, q: J('ACI' + k), nom: 300 }),
  ];
};
const PRI_PIPES = [
  ...LOOP.flatMap(loopPipes),
  // pressurizer
  P('PZR', [[540, 300], [540, 226]], { d: 12, z: 5, q: J('SURGE', 'surge.flow'), nom: 60 }),
  P('CL1', [[480, 345], [480, 90], [508, 90]], { d: 8, z: 3, q: J('SPRAY'), nom: 30 }),
  P('PZR', [[572, 90], [784, 90]], { d: 8, z: 2, q: porvQ(1), nom: 100 }),
  P('PZR', [[572, 122], [784, 122]], { d: 8, z: 2, q: porvQ(2), nom: 100 }),
  P('UH', [[800, 250], [800, 136]], { d: 6, z: 2, q: J('RVV'), nom: 5 }),
  // safety injection, residual heat removal and charging headers
  P('SID', [[1385, 250], [1385, 818], [440, 818]], { d: 8, z: 2, q: siQ, nom: 150 }),
  P('RHD', [[1405, 480], [1405, 834], [440, 834]], { d: 8, z: 1, q: rhrQ, nom: 400 }),
  P('CHD', [[1482, 700], [1425, 700], [1425, 848], [440, 848], [440, 818]], { d: 8, z: 0, q: J('CHG', 'chg.flow'), nom: 20 }),
  ...PUMP_Y.SIP.map((y, i) => P('SID', [[1482, y], [1385, y]], { d: 8, z: 2, q: J('SIP' + (i + 1)), nom: 45 })),
  ...PUMP_Y.RHR.map((y, i) => P('RHD', [[1482, y], [1405, y]], { d: 8, z: 1, q: J('RHR' + (i + 1)), nom: 140 })),
  P('CHD', [[1482, 750], [1425, 750]], { d: 8, z: 0, q: J('CHP2'), nom: 20 }),
  // water storage tank inside the containment and the pump suctions
  P('CTMT', [[1000, 870], [1000, 886]], { d: 14, z: 1, q: J('SUMP'), nom: 100 }),
  P('RWST', [[1068, 910], [1585, 910], [1585, 110], [1518, 110]], { d: 10, z: 2, q: jsum(csQ, siQ), nom: 200 }),
  ...[...PUMP_Y.CSP.slice(1).map((y) => [y, 'CSP2', 120]), ...PUMP_Y.SIP.map((y, i) => [y, 'SIP' + (i + 1), 45])]
    .map(([y, id, nom]) => P('RWST', [[1585, y], [1518, y]], { d: 8, z: 2, q: J(id), nom })),
  P('RHS', [[1560, 910], [1560, 788]], { d: 10, z: 3, q: J('RHSW'), nom: 400 }),
  P('RHS', [[575, 300], [575, 788], [1560, 788]], { d: 10, z: 3, q: J('RHSH'), nom: 400 }),
  P('RHS', [[1560, 788], [1560, 480], [1518, 480]], { d: 10, z: 3, q: jq('RHSW', 'RHSH'), nom: 400 }),
  ...PUMP_Y.RHR.slice(1).map((y, i) => P('RHS', [[1560, y], [1518, y]], { d: 8, z: 3, q: J('RHR' + (i + 2)), nom: 140 })),
  // containment spray
  P('CSD', [[1482, 110], [1440, 110], [1440, 60], [250, 60]], { d: 8, z: 2, q: csQ, nom: 120 }),
  P('CSD', [[1482, 160], [1440, 160], [1440, 110]], { d: 8, z: 2, q: J('CSP2'), nom: 120 }),
  // chemical and volume control
  P('LDL', [[90, 385], [45, 385], [45, 862], [1830, 862], [1830, 798]], { d: 8, z: 0, q: J('LTDN', 'ltdn.flow'), nom: 25 }),
  P('CHS', [[1782, 750], [1518, 750]], { d: 10, z: 2, q: jq('CHP1', 'CHP2'), nom: 20 }),
  P('CHS', [[1640, 750], [1640, 700], [1518, 700]], { d: 10, z: 2, q: J('CHP1'), nom: 20 }),
  P('BAT', [[1845, 646], [1845, 694]], { d: 10, z: 2, q: J('MUB', 'mu.flow'), nom: 15 }),
];
const PRI_VESSELS = [
  ...LOOP.map(({ k, X, top, sgh }) => ({ n: 'SG' + k, x: Math.min(X(60), X(180)), y: top, w: 120, h: sgh, rt: 50, rb: 24 })),
  { n: 'UH', x: 590, y: 236, w: 220, h: 48, rt: 70, rb: 0 },
  { n: 'DC', x: 590, y: 284, w: 220, h: 416, rt: 0, rb: 80 },
  { n: 'UP', x: 620, y: 290, w: 160, h: 122, rt: 4, rb: 0, wall: 2 },
  { n: 'C3', x: 620, y: 420, w: 160, h: 68, rt: 0, rb: 0, wall: 2 },
  { n: 'C2', x: 620, y: 492, w: 160, h: 68, rt: 0, rb: 0, wall: 2 },
  { n: 'C1', x: 620, y: 564, w: 160, h: 68, rt: 0, rb: 0, wall: 2 },
  { n: 'PZR', x: 505, y: 70, w: 70, h: 160, rt: 30, rb: 30 },
  { n: 'PRT', x: 784, y: 72, w: 130, h: 66, rt: 30, rb: 30 },
  ...LOOPS.map((k) => ({ n: 'ACC' + k, x: [60, 1260, 170, 1150][k - 1], y: 714, w: 80, h: 68, rt: 18, rb: 14 })),
  { n: 'RWST', x: 330, y: 884, w: 740, h: 52, rt: 6, rb: 14 },
  { n: 'VCT', x: 1780, y: 692, w: 100, h: 108, rt: 24, rb: 24 },
  { n: 'BAT', x: 1800, y: 540, w: 90, h: 108, rt: 16, rb: 16 },
];

function priStatic(ctx) {
  // containment building
  ctx.strokeStyle = '#4d5866'; ctx.lineWidth = 7; ctx.beginPath();
  ctx.moveTo(30, 942); ctx.lineTo(30, 130); ctx.quadraticCurveTo(35, 50, 260, 48); ctx.lineTo(1130, 48);
  ctx.quadraticCurveTo(1355, 50, 1360, 130); ctx.lineTo(1360, 942); ctx.closePath(); ctx.stroke();
}
function priLabels(ctx) {
  text(ctx, 'CONTAINMENT', 48, 66, 15, C.dim);
  for (const { k, X, top, yX } of LOOP) {
    text(ctx, `SG ${k}`, X(120), top + 28, 20, '#fff', 'center');
    text(ctx, `RCP ${k}`, X(355), yX + 16, 15, C.text, 'center');
  }
  text(ctx, 'REACTOR', 700, 264, 17, '#fff', 'center');
  text(ctx, 'PZR', 540, 92, 17, '#fff', 'center');
  text(ctx, 'RELIEF TANK', 849, 86, 14, C.text, 'center');
  text(ctx, 'BLOCK', 622, 74, 14, C.dim, 'center'); text(ctx, 'PORV 1', 694, 74, 14, C.dim, 'center');
  text(ctx, 'PORV 2', 694, 138, 14, C.dim, 'center');
  text(ctx, 'SPRAY', 470, 140, 14, C.dim, 'right');
  for (const k of LOOPS) text(ctx, `ACC ${k}`, [100, 1300, 210, 1190][k - 1], 723, 14, '#fff', 'center');
  text(ctx, 'LETDOWN', 60, 876, 14, C.dim); text(ctx, 'RHR SUCTION', 1010, 775, 14, C.dim);
  text(ctx, 'SUMP RECIRC', 1014, 877, 14, C.dim);
  text(ctx, 'CTMT SPRAY', 1150, 76, 14, C.dim);
  text(ctx, 'WATER TANK', 350, 910, 18, '#fff');
  text(ctx, 'SPRAY PUMPS', 1500, 83, 14, C.dim, 'center');
  text(ctx, 'SI PUMPS', 1500, 222, 14, C.dim, 'center');
  text(ctx, 'RHR PUMPS', 1500, 450, 14, C.dim, 'center');
  text(ctx, 'CHARGING', 1510, 672, 14, C.dim, 'center');
  text(ctx, 'RHR HX', 1442, 662, 14, C.dim, 'center');
  text(ctx, 'LTDN HX', 1470, 884, 14, C.dim, 'center'); text(ctx, 'ORIFICE', 1190, 884, 14, C.dim, 'center'); text(ctx, 'ISOL', 1272, 884, 14, C.dim, 'center');
  text(ctx, 'VCT', 1830, 712, 18, '#fff', 'center');
  text(ctx, 'BORIC ACID', 1845, 526, 14, C.text, 'center');
  // banner
  rect(ctx, 14, 948, 1892, 122, C.panel, C.edge, 2);
}
const PRI_BANNER = [
  ['REACTOR POWER', 'nis.pr', 1, '%'], ['THERMAL', 'pwr.th', 0, 'MW'], ['T AVERAGE', 'tavg', 1, '°C'], ['SUBCOOLING', 'subcool', 1, '°C'], ['RCS PRESSURE', 'pzr.p', 2, 'MPa'], ['BORON', 'boron', 0, 'ppm'], ['HEATUP RATE', 'heatrate', 0, '°C/h'],
];
function drawPrimary(ctx, S, t) {
  rect(ctx, 0, 0, 1920, 1080, C.bg);
  priStatic(ctx);
  titleBar(ctx, S, 1920, 'REACTOR COOLANT · CVCS · SAFEGUARDS');
  // water on the containment floor, on its way back to the tank
  const sump = first(tag(S, 'CTMT.lvl'), tag(S, 'ctmt.sump') / 0.58);
  const sh = clamp(nz(sump) * 3, 0, 12);
  rect(ctx, 36, 870, 1318, 12, '#10161d');
  if (sh > 0.2) rect(ctx, 36, 882 - Math.max(2, sh), 1318, Math.max(2, sh), tempColor(tag(S, 'CTMT.t')));
  for (const v of PRI_VESSELS) vessel(ctx, S, v);
  drawPipes(ctx, S, PRI_PIPES, t);
  priLabels(ctx);
  // containment spray droplets
  if (nz(csQ(S)) > 1 && fluid(S, 'CSD').lvl > 0.5) {
    ctx.fillStyle = tempColor(tag(S, 'CSD.t'));
    for (let x = 260; x < 440; x += 20) for (let k = 0; k < 2; k++) ctx.fillRect(x + ((x * 7) % 9), 68 + ((k * 9 + t * 40 + x) % 17), 2, 4);
  }
  // pumps
  for (const { k, X, yX } of LOOP) pump(ctx, S, 'RCP' + k, X(300), yX, 21, k % 2 ? 'r' : 'l', t);
  for (const [pre, ys] of Object.entries(PUMP_Y)) ys.forEach((y, i) => {
    pump(ctx, S, pre + (i + 1), 1500, y, 18, 'l', t);
    text(ctx, String(i + 1), 1530, y - 15, 15, C.text, 'center');
  });
  // valves
  valve(ctx, S, 'PBLK1', 622, 90, t, false, 10); valve(ctx, S, 'PBLK2', 622, 122, t, false, 10);
  valve(ctx, S, 'PORV1', 694, 90, t, false, 10); valve(ctx, S, 'PORV2', 694, 122, t, false, 10);
  valve(ctx, S, 'RV_VENT', 800, 196, t, true, 9);
  valve(ctx, S, 'PZR_SPR', 480, 166, t, true, 10);
  for (const { k, X, riser } of LOOP) valve(ctx, S, 'ACC_ISO', X(k > 2 ? 320 : 290), k > 2 ? 760 : 707, t, false, 9);
  valve(ctx, S, 'LTDN_ORF', 1190, 862, t, false, 10); valve(ctx, S, 'LTDN_ISO', 1272, 862, t, false, 10);
  valve(ctx, S, 'CHG_FCV', 1330, 848, t, false, 9);
  const src = ctl(S, 'RHR_SRC');
  valveWhen(ctx, Number.isFinite(src) ? src === 0 : undefined, 1560, 885, true, 10);
  valveWhen(ctx, Number.isFinite(src) ? src === 1 : undefined, 1320, 788, false, 10);
  heatx(ctx, 1405, 662, 26, 30); heatx(ctx, 1470, 862, 56, 20);
  // pressurizer heaters and spray
  const htr = nz(tag(S, 'PZR_HTR.out')) > 1 || state(S, 'PZR_BU') === 1;
  line(ctx, [[514, 214], [522, 200], [530, 214], [538, 200], [546, 214], [554, 200], [562, 214], [566, 206]], htr ? C.red : C.grey, 3);
  if (nz(J('SPRAY')(S)) > 0.3) for (let i = -2; i <= 2; i++) line(ctx, [[510, 92], [526 + Math.abs(i) * -2 + i * 7, 114]], 'rgba(230,245,255,0.8)', 1.5);

  // ---- numbers ----
  for (const { k, X, rows } of LOOP) {
    const a = X(252), b = X(372), L = Math.min(a, b), R = Math.max(a, b);
    readout(ctx, L, rows, 104, `SG${k} LEVEL`, fmt(tag(S, `sg${k}.lvl`), 1), '%', 18);
    readout(ctx, R, rows, 104, `SG${k} PRESS`, fmt(tag(S, `sg${k}.p`), 2), 'MPa', 18);
    readout(ctx, L, rows + 50, 104, `T HOT ${k}`, fmt(tag(S, 'th' + k), 1), '°C', 18);
    readout(ctx, R, rows + 50, 104, `T COLD ${k}`, fmt(tag(S, 'tc' + k), 1), '°C', 18);
    readout(ctx, L, rows + 100, 104, `FLOW ${k}`, fmt(tag(S, `loop${k}.flow`), 0), 'kg/s', 18);
    readout(ctx, R, rows + 100, 104, `RCP ${k} VIB`, fmt(tag(S, `RCP${k}.vib`), 0), 'µm', 18);
    readout(ctx, X(k > 2 ? 210 : 100), 731, 66, '', fmt(tag(S, `ACC${k}.lvl`), 0), '%', 16);
    readout(ctx, X(k > 2 ? 210 : 100), 756, 66, '', fmt(tag(S, `ACC${k}.p`), 1), 'MPa', 16);
  }
  readout(ctx, 640, 146, 96, 'PZR PRESS', fmt(tag(S, 'pzr.p'), 2), '', 18);
  readout(ctx, 745, 146, 92, 'PZR LEVEL', fmt(tag(S, 'pzr.lvl'), 1), '%', 18);
  readout(ctx, 640, 188, 96, 'PZR TEMP', fmt(first(tag(S, 'pzr.t'), tag(S, 'PZR.t')), 0), '°C', 16);
  readout(ctx, 745, 188, 92, 'SURGE', fmt(tag(S, 'surge.flow'), 1), '', 16);
  readout(ctx, 858, 146, 90, 'PRT kPa', fmt(tag(S, 'PRT.p'), 0), '', 18);
  readout(ctx, 858, 188, 90, 'PRT LVL', fmt(tag(S, 'PRT.lvl'), 0), '%', 16);
  text(ctx, `HEAD ${fmt(tag(S, 'UH.t'), 0)} °C`, 700, 668, 15, '#fff', 'center');
  readout(ctx, 645, 712, 90, 'VESSEL LVL', fmt(tag(S, 'rv.lvl'), 0), '%', 18);
  readout(ctx, 741, 712, 82, 'CORE EXIT', fmt(first(num(S.core?.cet), tag(S, 'UP.t')), 0), '°C', 18);
  readout(ctx, 818, 712, 66, 'POWER', fmt(tag(S, 'nis.pr'), 0), '%', 18);
  readout(ctx, 650, 896, 100, '', fmt(tag(S, 'RWST.lvl'), 1), '%', 18); text(ctx, 'LEVEL', 592, 910, 15, C.text, 'right');
  readout(ctx, 850, 896, 100, '', fmt(tag(S, 'RWST.t'), 0), '°C', 18); text(ctx, 'TEMP', 792, 910, 15, C.text, 'right');
  // right-hand column
  readout(ctx, 1672, 106, 120, 'SPRAY FLOW', fmt(tag(S, 'cs.flow'), 0), 'kg/s', 18);
  readout(ctx, 1672, 300, 120, 'SI FLOW', fmt(tag(S, 'si.flow'), 1), 'kg/s', 18);
  readout(ctx, 1672, 470, 120, 'RHR FLOW', fmt(tag(S, 'rhr.flow'), 0), 'kg/s', 18);
  readout(ctx, 1672, 524, 120, 'RHR OUT', fmt(tag(S, 'rhr.tout'), 0), '°C', 18);
  readout(ctx, 1672, 588, 120, 'MAKEUP', fmt(tag(S, 'mu.flow'), 1), 'kg/s', 18);
  readout(ctx, 1672, 646, 120, 'CHARGING', fmt(tag(S, 'chg.flow'), 1), 'kg/s', 18);
  readout(ctx, 1672, 772, 120, 'SEAL INJ', fmt(tag(S, 'seal.flow'), 1), 'kg/s', 18);
  readout(ctx, 1672, 874, 120, 'LETDOWN', fmt(tag(S, 'ltdn.flow'), 1), 'kg/s', 18);
  readout(ctx, 1810, 874, 110, 'LTDN TEMP', fmt(tag(S, 'ltdn.t'), 0), '°C', 18);
  readout(ctx, 1830, 724, 74, '', fmt(tag(S, 'VCT.lvl'), 0), '%', 18);
  readout(ctx, 1845, 568, 74, '', fmt(tag(S, 'BAT.lvl'), 0), '%', 18);
  // containment atmosphere
  text(ctx, 'CONTAINMENT', 1830, 66, 17, '#fff', 'center');
  readout(ctx, 1830, 82, 120, 'PRESSURE', fmt(tag(S, 'ctmt.p'), 0), 'kPa', 18);
  readout(ctx, 1830, 134, 120, 'TEMP', fmt(tag(S, 'ctmt.t'), 0), '°C', 18);
  readout(ctx, 1830, 186, 120, 'SUMP', fmt(tag(S, 'ctmt.sump'), 2), 'm', 18);
  readout(ctx, 1830, 238, 120, 'RAD mSv/h', fmt(tag(S, 'ctmt.rad'), 2), '', 18);
  // banner
  PRI_BANNER.forEach(([label, k, dec, unit], i) => readout(ctx, 150 + i * 270, 962, 220, label, fmt(tag(S, k), dec), unit, 34));
  legend(ctx, 30, 1034);
  const trip = tag(S, 'rps.trip') === 1, si = tag(S, 'si.on') === 1;
  if (trip && flash(t, 1.5)) rect(ctx, 720, 1030, 220, 34, C.red);
  text(ctx, trip ? 'REACTOR TRIP' : 'TRIP BKRS ' + (tag(S, 'rtb') === 1 ? 'CLOSED' : 'OPEN'), 830, 1048, 22, trip ? '#fff' : C.dim, 'center');
  if (si) { rect(ctx, 990, 1030, 250, 34, flash(t) ? C.red : '#6d1712'); text(ctx, 'SAFETY INJECTION', 1115, 1048, 22, '#fff', 'center'); }
}

// ---------- SECONDARY mimic ----------
const msT = (S) => LOOPS.reduce((a, k) => a + nz(tag(S, `ms${k}.flow`)), 0);
const gvQ = (S) => (nz(tag(S, 'turb.gv')) > 0.5 && nz(tag(S, 'turb.rpm')) > 5 ? Math.max(1, msT(S) * (1 - nz(tag(S, 'dump.pos')) / 100)) : 0);
const dumpQ = (S) => (nz(tag(S, 'dump.pos')) > 0.5 ? Math.max(20, (tag(S, 'dump.pos') / 100) * 1500) : 0);
const cdQ = J('CDX', 'cd.flow');
const feedQ = (S) => LOOPS.reduce((a, k) => a + nz(tag(S, `fw${k}.flow`)), 0);
const cwQ = J('CWT', 'cw.flow');
const SGY = LOOPS.map((k) => 52 + (k - 1) * 232); // top of each steam generator row
const CDPY = [690, 750, 810], MFPY = [690, 740, 790, 840];

const sgPipes = (k) => {
  const y = SGY[k - 1];
  return [
    P('SL' + k, [[148, y + 50], [500, y + 50]], { d: 18, z: 4, q: J('SGS' + k, `ms${k}.flow`), nom: 650 }),
    P('SL' + k, [[365, y + 50], [365, y + 24], [435, y + 24], [435, y + 50]], { d: 6, z: 4, q: J('MSBV' + k), nom: 30 }),
    P('SL' + k, [[232, y + 50], [232, y + 12]], { d: 9, z: 2, q: jq('ARV' + k, 'MSSV' + k), nom: 150 }),
    P('FL' + k, [[460, y + 160], [148, y + 160]], { d: 14, z: 2, q: J('FWIV' + k, `fw${k}.flow`), nom: 650 }),
    P('FL' + k, [[372, y + 160], [372, y + 132], [290, y + 132], [290, y + 160]], { d: 6, z: 2, q: J('FBV' + k), nom: 100 }),
    P('CST', [[425, y + 206], [308, y + 206]], { d: 9, z: 1, q: J('AFM' + k), nom: 30 }),
    P('AF' + k, [[274, y + 206], [186, y + 206], [186, y + 190], [148, y + 190]], { d: 9, z: 1, q: J('AFI' + k, `af${k}.flow`), nom: 30 }),
  ];
};
const SEC_PIPES = [
  ...LOOPS.flatMap(sgPipes),
  P('SH', [[500, SGY[0] + 50], [500, 300]], { d: 24, z: 5, q: jq('MSIV1', 'MSIV2'), nom: 1300 }),
  P('SH', [[500, SGY[3] + 50], [500, 300]], { d: 24, z: 5, q: jq('MSIV3', 'MSIV4'), nom: 1300 }),
  P('SH', [[500, 300], [620, 300]], { d: 22, z: 6, q: J('GOV', gvQ), nom: 2600 }),
  P('SH', [[500, 440], [1084, 440]], { d: 14, z: 3, q: J('DUMP', dumpQ), nom: 1500 }),
  P('TC', [[678, 300], [724, 300]], { d: 22, z: 3, q: J('HP', gvQ), nom: 2100 }),
  P('MSR', [[800, 336], [800, 385], [852, 385], [852, 155], [884, 155]], { d: 18, z: 3, q: J('HP', gvQ), nom: 2100 }),
  P('MSR', [[945, 183], [945, 264]], { d: 22, z: 3, q: J('LP', gvQ), nom: 1650 }),
  P('LPX', [[978, 270], [978, 232], [1078, 232], [1078, 183]], { d: 22, z: 3, q: J('LP', gvQ), nom: 1650 }),
  P('LPX', [[1118, 155], [1235, 155], [1235, 278]], { d: 24, z: 3, q: J('LP2', gvQ), nom: 1250 }),
  // circulating water
  P('CWI', [[1560, 560], [1338, 560]], { d: 26, z: 3, q: cwQ, nom: 55000 }),
  P('CWO', [[1338, 500], [1560, 500]], { d: 26, z: 3, q: cwQ, nom: 55000 }),
  // condensate
  P('CDH', [[1210, 620], [1210, CDPY[0]], [1152, CDPY[0]]], { d: 14, z: 3, q: cdQ, nom: 1900 }),
  P('CDH', [[1210, CDPY[0]], [1210, CDPY[2]], [1152, CDPY[2]]], { d: 14, z: 3, q: J('CDP3'), nom: 900 }),
  P('CDH', [[1210, CDPY[1]], [1152, CDPY[1]]], { d: 14, z: 3, q: J('CDP2'), nom: 900 }),
  P('CDH', [[1134, CDPY[0]], [860, CDPY[0]]], { d: 16, z: 4, q: cdQ, nom: 1900 }),
  P('CDH', [[1134, CDPY[2]], [1100, CDPY[2]], [1100, CDPY[0]]], { d: 14, z: 3, q: J('CDP3'), nom: 900 }),
  P('CDH', [[1134, CDPY[1]], [1100, CDPY[1]]], { d: 14, z: 3, q: J('CDP2'), nom: 900 }),
  P('FPS', [[860, 690], [736, 690]], { d: 18, z: 4, q: cdQ, nom: 1900 }),
  // feed pumps between their suction and discharge headers
  P('FPS', [[800, MFPY[0]], [800, MFPY[3]]], { d: 16, z: 3, q: jq('MFP2', 'MFP3', 'MFP4'), nom: 2600 }),
  ...MFPY.slice(1).map((y, i) => P('FPS', [[800, y], [736, y]], { d: 12, z: 3, q: J('MFP' + (i + 2)), nom: 870 })),
  ...MFPY.slice(1).map((y, i) => P('FWH', [[704, y], [650, y]], { d: 12, z: 3, q: J('MFP' + (i + 2)), nom: 870 })),
  P('FWH', [[650, MFPY[3]], [650, MFPY[0]]], { d: 16, z: 3, q: jq('MFP2', 'MFP3', 'MFP4'), nom: 2600 }),
  P('FWH', [[704, 690], [460, 690]], { d: 18, z: 4, q: feedQ, nom: 2600 }),
  P('FWH', [[460, 690], [460, SGY[0] + 160]], { d: 16, z: 2, q: jq('FCV1', 'FBV1', 'FCV2', 'FBV2', 'FCV3', 'FBV3'), nom: 1900 }),
  P('FWH', [[460, 690], [460, SGY[3] + 160]], { d: 16, z: 2, q: jq('FCV4', 'FBV4'), nom: 650 }),
  // aux feed suction and hotwell makeup
  P('CST', [[562, 1000], [425, 1000], [425, SGY[0] + 206]], { d: 9, z: 1, q: jq('AFM1', 'AFM2', 'AFM3', 'AFM4'), nom: 90 }),
  P('CST', [[658, 980], [1300, 980], [1300, 620]], { d: 8, z: 1, q: J('HWMU'), nom: 40 }),
];
const SEC_VESSELS = [
  ...LOOPS.map((k) => ({ n: 'SG' + k, x: 40, y: SGY[k - 1] + 14, w: 110, h: 200, rt: 46, rb: 24 })),
  { n: 'TC', x: 620, y: 270, w: 60, h: 60, rt: 16, rb: 16 },
  { n: 'MSR', x: 884, y: 126, w: 126, h: 58, rt: 26, rb: 26 },
  { n: 'LPX', x: 1038, y: 126, w: 82, h: 58, rt: 20, rb: 20 },
  { n: 'COND', x: 1080, y: 420, w: 262, h: 202, rt: 4, rb: 18 },
  { n: 'CST', x: 560, y: 932, w: 100, h: 122, rt: 24, rb: 4 },
];
function turbineShape(ctx, pts, color) {
  ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath();
  ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = C.wall; ctx.lineWidth = 3; ctx.stroke();
}
function secLabels(ctx) {
  LOOPS.forEach((k) => {
    const y = SGY[k - 1];
    text(ctx, `SG ${k}`, 95, y + 33, 20, '#fff', 'center');
    text(ctx, 'ATMOS', 242, y + 12, 14, C.dim);
    text(ctx, `MSIV ${k}`, 400, y + 70, 14, C.text, 'center');
    text(ctx, 'ISOL', 196, y + 141, 14, C.dim, 'center');
    text(ctx, `AFP ${k}`, 314, y + 191, 14, C.text);
  });
  text(ctx, 'STEAM', 516, 244, 14, C.text); text(ctx, 'HEADER', 516, 262, 14, C.text);
  text(ctx, 'STOP', 542, 326, 14, C.dim, 'center'); text(ctx, 'GOV', 586, 326, 14, C.dim, 'center');
  text(ctx, 'CHEST', 650, 254, 14, C.text, 'center');
  text(ctx, 'HP', 772, 244, 16, '#fff', 'center');
  text(ctx, 'LP 1', 906, 244, 16, '#fff', 'center');
  text(ctx, 'LP 2', 1180, 244, 16, '#fff', 'center');
  text(ctx, 'MSR', 947, 155, 16, '#fff', 'center'); text(ctx, 'LPX', 1079, 155, 16, '#fff', 'center');
  text(ctx, 'STEAM DUMP', 800, 422, 15, C.text, 'center');
  text(ctx, 'CONDENSER', 1210, 440, 18, '#fff', 'center');
  text(ctx, 'CIRC OUT', 1570, 500, 15, C.dim); text(ctx, 'CIRC IN', 1570, 560, 15, C.dim);
  CDPY.forEach((y, i) => text(ctx, String(i + 1), 1172, y - 18, 14, C.text, 'center'));
  text(ctx, 'CONDENSATE PUMPS', 1150, 844, 14, C.dim, 'center');
  MFPY.forEach((y, i) => text(ctx, String(i + 1), 746, y - 19, 14, C.text, 'center'));
  text(ctx, 'FEED PUMPS', 724, 876, 14, C.dim, 'center');
  text(ctx, 'LP HEATERS', 985, 660, 15, C.text, 'center'); text(ctx, 'HP HEATERS', 560, 660, 15, C.text, 'center');
  text(ctx, 'CST', 610, 954, 18, '#fff', 'center');
  text(ctx, 'HOTWELL MAKEUP', 960, 966, 14, C.dim, 'center');
  text(ctx, 'GRID', 1735, 300, 22, C.text);
}
function drawSecondary(ctx, S, t) {
  rect(ctx, 0, 0, 1920, 1080, C.bg);
  rect(ctx, 1376, 636, 528, 432, C.panel, C.edge, 2);
  titleBar(ctx, S, 1920, 'MAIN STEAM · TURBINE · CONDENSATE · FEEDWATER');
  for (const v of SEC_VESSELS) vessel(ctx, S, v);
  drawPipes(ctx, S, SEC_PIPES, t);
  // turbines, shaft, generator
  const rpm = tag(S, 'turb.rpm'), spinning = rpm > 5;
  const rotorC = spinning ? '#27435f' : '#151c25';
  line(ctx, [[820, 300], [900, 300]], C.wall, 8); line(ctx, [[990, 300], [1140, 300]], C.wall, 8); line(ctx, [[1330, 300], [1390, 300]], C.wall, 8);
  turbineShape(ctx, [[724, 276], [820, 260], [820, 340], [724, 324]], rotorC);
  turbineShape(ctx, [[900, 276], [990, 262], [990, 338], [900, 324]], rotorC);
  turbineShape(ctx, [[1140, 262], [1235, 280], [1330, 262], [1330, 338], [1235, 320], [1140, 338]], rotorC);
  turbineShape(ctx, [[1170, 334], [1300, 334], [1340, 420], [1100, 420]], gasColor(tag(S, 'COND.air')));
  if (spinning) {
    const ph = (t * Math.min(rpm, 1500) / 40) % 24;
    for (const [a, b] of [[732, 816], [908, 984], [1150, 1322]]) for (let x = a + ph; x < b; x += 24) if (Math.abs(x - 1235) > 20) line(ctx, [[x, 282], [x, 318]], '#8fb4da', 2);
  }
  const live = tag(S, 'gen.bk') === 1;
  line(ctx, [[1500, 300], [1720, 300]], live ? C.red : C.grey, 6);
  ctx.beginPath(); ctx.arc(1445, 300, 55, 0, Math.PI * 2); ctx.fillStyle = tag(S, 'gen.kv') > 5 ? '#4a1c1c' : '#151c25'; ctx.fill(); ctx.strokeStyle = C.wall; ctx.lineWidth = 3; ctx.stroke();
  text(ctx, 'GEN', 1445, 300, 24, '#fff', 'center');
  rect(ctx, 1590, 280, 40, 40, live ? C.red : C.green, '#e8eef4', 2);
  text(ctx, live ? 'CLOSED' : 'OPEN', 1610, 340, 16, C.text, 'center');
  // condenser tubes
  for (const y of [500, 520, 540, 560]) line(ctx, [[1104, y], [1318, y]], 'rgba(200,215,230,0.45)', 2);
  secLabels(ctx);
  MFPY.forEach((y, i) => pump(ctx, S, 'MFP' + (i + 1), 720, y, 17, 'l', t));
  CDPY.forEach((y, i) => pump(ctx, S, 'CDP' + (i + 1), 1150, y, 19, 'l', t));
  for (const k of LOOPS) {
    const y = SGY[k - 1];
    pump(ctx, S, 'AFP' + k, 290, y + 206, 15, 'l', t);
    valve(ctx, S, 'MSIV' + k, 400, y + 50, t, false, 14);
    valve(ctx, S, 'MSBV' + k, 400, y + 24, t, false, 8);
    valve(ctx, S, 'ARV' + k, 232, y + 29, t, true, 9);
    valve(ctx, S, 'FWIV' + k, 196, y + 160, t, false, 10); valve(ctx, S, 'FCV' + k, 332, y + 160, t, false, 12);
    valve(ctx, S, 'FBV' + k, 332, y + 132, t, false, 8);
    valve(ctx, S, 'AFV' + k, 230, y + 206, t, false, 8);
  }
  const sv = first(num(S.turb?.sv), tag(S, 'turb.sv'));
  valveWhen(ctx, Number.isFinite(sv) ? sv > 0.5 : undefined, 542, 300, false, 13);
  valveWhen(ctx, Number.isFinite(tag(S, 'turb.gv')) ? tag(S, 'turb.gv') > 0.5 : undefined, 586, 300, false, 13);
  valveWhen(ctx, Number.isFinite(tag(S, 'dump.pos')) ? tag(S, 'dump.pos') > 0.5 : undefined, 800, 440, false, 14);
  valve(ctx, S, 'HW_MU', 1300, 860, t, true);
  heatx(ctx, 985, 690, 100, 34); heatx(ctx, 560, 690, 100, 34);

  // ---- numbers ----
  for (const k of LOOPS) {
    const y = SGY[k - 1];
    readout(ctx, 95, y + 50, 100, 'LEVEL NR', fmt(tag(S, `sg${k}.lvl`), 1), '%', 20);
    readout(ctx, 95, y + 97, 100, 'PRESSURE', fmt(tag(S, `sg${k}.p`), 2), 'MPa', 18);
    readout(ctx, 95, y + 144, 100, 'TEMP', fmt(tag(S, `SG${k}.t`), 0), '°C', 18);
    readout(ctx, 296, y + 64, 92, '', fmt(tag(S, `ms${k}.flow`), 0), 'kg/s', 16);
    readout(ctx, 252, y + 100, 92, '', fmt(tag(S, `fw${k}.flow`), 0), 'kg/s', 16);
  }
  readout(ctx, 566, 344, 96, 'HEADER', fmt(tag(S, 'SH.p'), 2), 'MPa', 18);
  readout(ctx, 566, 388, 96, '', fmt(tag(S, 'SH.t'), 0), '°C', 18);
  readout(ctx, 800, 456, 90, '', fmt(tag(S, 'dump.pos'), 0), '%', 20);
  readout(ctx, 724, 90, 140, 'TURBINE rpm', fmt(rpm, 0), '', 34);
  readout(ctx, 652, 338, 66, '', fmt(tag(S, 'TC.p'), 2), '', 18);
  text(ctx, 'MPa', 652, 376, 14, C.dim, 'center');
  readout(ctx, 947, 66, 110, 'MSR TEMP', fmt(tag(S, 'MSR.t'), 0), '°C', 18);
  readout(ctx, 1080, 66, 100, 'LPX MPa', fmt(tag(S, 'LPX.p'), 2), '', 18);
  readout(ctx, 737, 342, 96, 'GOV VLV', fmt(tag(S, 'turb.gv'), 0), '%', 18);
  readout(ctx, 1445, 372, 140, 'GENERATOR', fmt(tag(S, 'gen.mw'), 0), 'MW', 34);
  readout(ctx, 1610, 372, 130, 'REACTIVE', fmt(tag(S, 'gen.mvar'), 0), 'MVAr');
  readout(ctx, 1610, 426, 130, 'VOLTS', fmt(tag(S, 'gen.kv'), 1), 'kV');
  readout(ctx, 1760, 372, 130, 'FREQUENCY', fmt(tag(S, 'gen.hz'), 2), 'Hz');
  readout(ctx, 1018, 500, 110, 'VACUUM', fmt(tag(S, 'cond.p'), 1), 'kPa', 20);
  text(ctx, 'abs', 1018, 552, 14, C.dim, 'center');
  readout(ctx, 1210, 576, 116, '', fmt(tag(S, 'cond.lvl'), 0), '%', 24);
  readout(ctx, 1450, 439, 130, 'CIRC FLOW', fmt(tag(S, 'cw.flow'), 0), 'kg/s', 18);
  readout(ctx, 1450, 580, 110, 'COND ΔT', fmt(tag(S, 'cw.dt'), 1), '°C', 18);
  readout(ctx, 985, 712, 110, '', fmt(tag(S, 'cd.flow'), 0), 'kg/s', 18);
  readout(ctx, 850, 712, 80, '', fmt(tag(S, 'FPS.t'), 0), '°C', 18);
  readout(ctx, 560, 712, 90, 'FEED', fmt(tag(S, 'fw.t'), 0), '°C', 20);
  readout(ctx, 565, 594, 120, 'HDR PRESS', fmt(tag(S, 'fwh.p'), 2), 'MPa', 18);
  readout(ctx, 610, 976, 80, '', fmt(tag(S, 'CST.lvl'), 0), '%', 22);
  // summary table
  const cols = [1612, 1690, 1768, 1846];
  text(ctx, 'STEAM GENERATORS', 1392, 660, 18, '#fff');
  for (const k of LOOPS) text(ctx, `SG ${k}`, cols[k - 1], 660, 18, C.cyan, 'center');
  [['LEVEL NR %', (k) => fmt(tag(S, `sg${k}.lvl`), 1)], ['PRESS MPa', (k) => fmt(tag(S, `sg${k}.p`), 2)], ['STEAM kg/s', (k) => fmt(tag(S, `ms${k}.flow`), 0)], ['FEED kg/s', (k) => fmt(tag(S, `fw${k}.flow`), 0)], ['MISMATCH kg/s', (k) => fmt(tag(S, `fw${k}.flow`) - tag(S, `ms${k}.flow`), 0)], ['AUX FEED kg/s', (k) => fmt(tag(S, `af${k}.flow`), 1)]]
    .forEach(([label, f], i) => {
      const y = 704 + i * 46;
      text(ctx, label, 1392, y, 18, C.dim);
      for (const k of LOOPS) readout(ctx, cols[k - 1], y - 17, 72, '', f(k), '', 24);
    });
  [['FEED TEMP °C', fmt(tag(S, 'fw.t'), 0)], ['COND ABS kPa', fmt(tag(S, 'cond.p'), 1)], ['HOTWELL %', fmt(tag(S, 'cond.lvl'), 0)]]
    .forEach(([label, v], i) => { const x = 1462 + i * 178; readout(ctx, x, 982, 158, label, v, '', 34); });
  legend(ctx, 760, 1040);
  if (tag(S, 'turb.trip') === 1 || S.alarms?.A_TT === 1 || S.alarms?.A_TT === 2) { rect(ctx, 1340, 62, 200, 30, flash(t) ? C.red : '#6d1712'); text(ctx, 'TURBINE TRIP', 1440, 78, 20, '#fff', 'center'); }
}

// ---------- COOLING WATER ----------
const CWPY = [96, 148, 200, 252], CCPY = [424, 462, 500, 538], SWPY = [628, 664, 700, 736];
const swQ = J('SWO', 'sw.flow'), ccwQ = J('CCR', 'ccw.flow');
const ccs = { wet: (S) => fluid(S, 'CCS').lvl > 0.05, temp: (S) => tag(S, 'CCS.t') };
const CO_PIPES = [
  P(null, [[76, CWPY[0]], [76, CWPY[3]]], { d: 20, z: 1, q: cwQ, nom: 55000, wet: () => true, temp: (S) => first(tag(S, 'sea.t'), 18) }),
  ...CWPY.map((y, i) => P(null, [[76, y], [138, y]], { d: 14, z: 2, q: J('CWP' + (i + 1)), nom: 14000, wet: () => true, temp: (S) => first(tag(S, 'sea.t'), 18) })),
  ...CWPY.map((y, i) => P('CWI', [[172, y], [240, y]], { d: 14, z: 2, q: J('CWP' + (i + 1)), nom: 14000 })),
  P('CWI', [[240, CWPY[0]], [240, CWPY[3]]], { d: 22, z: 2, q: cwQ, nom: 55000 }),
  P('CWI', [[240, 174], [432, 174]], { d: 30, z: 3, q: cwQ, nom: 55000 }),
  P('CWO', [[608, 130], [990, 130]], { d: 30, z: 2, q: cwQ, nom: 55000 }),
  // service water
  P('SWD', [[76, SWPY[0]], [76, SWPY[3]]], { d: 14, z: 1, q: swQ, nom: 2400 }),
  ...SWPY.map((y, i) => P('SWD', [[76, y], [136, y]], { d: 10, z: 2, q: J('SWP' + (i + 1)), nom: 1100 })),
  ...SWPY.map((y, i) => P('SWD', [[164, y], [224, y]], { d: 10, z: 2, q: J('SWP' + (i + 1)), nom: 1100 })),
  P('SWD', [[224, SWPY[0]], [224, SWPY[3]]], { d: 14, z: 2, q: swQ, nom: 2400 }),
  P('SWD', [[224, 682], [800, 682], [800, 550]], { d: 16, z: 3, q: swQ, nom: 2400 }),
  P('SWD', [[800, 490], [800, 450], [990, 450]], { d: 16, z: 2, q: swQ, nom: 2400 }),
  // component cooling loop: surge/return -> pumps -> HX -> supply -> loads -> return
  P(null, [[560, 396], [96, 396], [96, CCPY[3]]], { d: 14, z: 3, q: ccwQ, nom: 1050, ...ccs }),
  ...CCPY.map((y, i) => P(null, [[96, y], [146, y]], { d: 10, z: 3, q: J('CCP' + (i + 1)), nom: 520, ...ccs })),
  ...CCPY.map((y, i) => P('CCD', [[174, y], [224, y]], { d: 10, z: 3, q: J('CCP' + (i + 1)), nom: 520 })),
  P('CCD', [[224, CCPY[3]], [224, CCPY[0]]], { d: 14, z: 3, q: ccwQ, nom: 1050 }),
  P('CCD', [[224, 480], [770, 480]], { d: 16, z: 4, q: ccwQ, nom: 1050 }),
  P('CCD', [[832, 520], [880, 520], [880, 348], [560, 348]], { d: 16, z: 3, q: ccwQ, nom: 1050 }),
  P(null, [[560, 348], [560, 396]], { d: 16, z: 3, q: ccwQ, nom: 1050, ...ccs }),
  P(null, [[312, 376], [312, 396]], { d: 10, z: 1, ...ccs }),
];
const CO_VESSELS = [
  { n: 'COND', x: 432, y: 86, w: 176, h: 180, rt: 4, rb: 16 },
  { n: 'CCS', x: 278, y: 296, w: 68, h: 82, rt: 20, rb: 4, f: (S) => ({ ...fluid(S, 'CCS'), lvl: clamp(first(tag(S, 'ccw.lvl'), tag(S, 'CCS.lvl'), 0) / 100, 0, 1) }) },
];
function coolLabels(ctx) {
  text(ctx, 'CIRCULATING WATER', 20, 60, 18, '#fff'); text(ctx, 'INTAKE', 58, 174, 14, C.dim, 'right');
  CWPY.forEach((y, i) => text(ctx, String(i + 1), 182, y - 16, 14, C.text, 'center'));
  text(ctx, 'CIRC PUMPS', 155, 282, 14, C.dim, 'center'); text(ctx, 'CONDENSER', 520, 70, 17, C.text, 'center');
  text(ctx, 'OUTFALL', 988, 100, 15, C.dim, 'right'); text(ctx, 'WATERBOX VENT', 346, 116, 14, C.dim, 'center');
  text(ctx, 'COMPONENT COOLING', 20, 324, 18, '#fff'); text(ctx, 'SURGE TANK', 354, 306, 14, C.text);
  text(ctx, 'CCW PUMPS', 160, 564, 14, C.dim, 'center');
  text(ctx, 'PLANT LOADS', 712, 324, 15, C.text, 'center');
  text(ctx, 'RCP SEALS/OIL · LETDOWN · RHR', 712, 372, 14, C.dim, 'center');
  text(ctx, 'SERVICE WATER', 20, 596, 18, '#fff'); text(ctx, 'SW PUMPS', 150, 758, 14, C.dim, 'center');
  text(ctx, 'RETURN', 988, 424, 15, C.dim, 'right');
  text(ctx, 'CCW HEAT EXCH', 696, 540, 15, C.text, 'center');
}
function drawCooling(ctx, S, t) {
  rect(ctx, 0, 0, 1024, 768, C.bg);
  titleBar(ctx, S, 1024, 'COOLING WATER SYSTEMS', 22);
  for (const v of CO_VESSELS) vessel(ctx, S, v);
  drawPipes(ctx, S, CO_PIPES, t);
  for (const y of [132, 156, 196, 220]) line(ctx, [[446, y], [594, y]], 'rgba(220,232,245,0.4)', 2);
  heatx(ctx, 800, 520, 64, 60);
  coolLabels(ctx);
  CWPY.forEach((y, i) => pump(ctx, S, 'CWP' + (i + 1), 155, y, 19, 'r', t));
  CCPY.forEach((y, i) => { pump(ctx, S, 'CCP' + (i + 1), 160, y, 15, 'r', t); text(ctx, String(i + 1), 185, y - 13, 14, C.text, 'center'); });
  SWPY.forEach((y, i) => { pump(ctx, S, 'SWP' + (i + 1), 150, y, 15, 'r', t); text(ctx, String(i + 1), 175, y - 13, 14, C.text, 'center'); });
  valve(ctx, S, 'CW_VENT', 346, 140, t, true); line(ctx, [[346, 151], [346, 160]], C.wall, 3);
  valve(ctx, S, 'CCW_MU', 312, 388, t, true, 8);
  readout(ctx, 346, 56, 140, 'CIRC FLOW', fmt(tag(S, 'cw.flow'), 0), 'kg/s', 22);
  readout(ctx, 330, 208, 110, 'WATERBOX', fmt(tag(S, 'CWI.lvl'), 0), '%', 22);
  readout(ctx, 712, 156, 110, 'OUTLET', fmt(tag(S, 'CWO.t'), 1), '°C', 22);
  readout(ctx, 852, 156, 110, 'COND ΔT', fmt(tag(S, 'cw.dt'), 1), '°C', 22);
  readout(ctx, 520, 232, 130, 'COND PRESS', fmt(tag(S, 'cond.p'), 1), 'kPa', 22);
  readout(ctx, 712, 210, 110, 'SEA TEMP', fmt(tag(S, 'sea.t'), 1), '°C', 22);
  readout(ctx, 430, 322, 110, 'LEVEL', fmt(tag(S, 'ccw.lvl'), 0), '%', 22);
  readout(ctx, 410, 502, 130, 'CCW FLOW', fmt(tag(S, 'ccw.flow'), 0), 'kg/s', 22);
  readout(ctx, 560, 502, 130, 'CCW SUPPLY', fmt(tag(S, 'ccw.t'), 1), '°C', 22);
  readout(ctx, 712, 398, 110, 'RETURN', fmt(tag(S, 'CCS.t'), 1), '°C', 22);
  readout(ctx, 410, 700, 130, 'SERVICE FLOW', fmt(tag(S, 'sw.flow'), 0), 'kg/s', 22);
  readout(ctx, 560, 700, 110, 'SW TEMP', fmt(tag(S, 'SWD.t'), 1), '°C', 22);
}

// ---------- CORE maps ----------
function coreXY(S, i) {
  const p = S.core?.asmXY?.[i];
  return p ? [p[0], p[1]] : null;
}
const NASM = 241, NROD = 89;
const FALLBACK_XY = (() => { // 241-assembly pattern on 17x17 if the model has none
  const w = [7, 11, 13, 15, 15, 17, 17, 17, 17, 17, 17, 17, 15, 15, 13, 11, 7], out = [];
  w.forEach((n, r) => { for (let c = 0; c < n; c++) out.push([(17 - n) / 2 + c, r]); });
  return out;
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
  const core = S.core ?? {}, x0 = 14, y0 = 76, cell = 37;
  text(ctx, 'ASSEMBLY RELATIVE POWER', x0, 62, 17, '#fff');
  for (let i = 0; i < NASM; i++) {
    const [c, r] = coreXY(S, i) ?? FALLBACK_XY[i];
    const v = num(core.asm?.[i]), x = x0 + c * cell, y = y0 + r * cell;
    rect(ctx, x + 1, y + 1, cell - 2, cell - 2, Number.isFinite(v) ? ramp(v) : '#141b24');
    text(ctx, fmt(v, 2), x + cell / 2, y + cell / 2 + 1, 14, '#fff', 'center');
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
  for (let q = 0; q < 4; q++) readout(ctx, 700 + (q % 2) * 90, 532 + Math.floor(q / 2) * 42, 84, '', fmt(num(core.quad?.[q]), 1), '', 22);
  const failed = num(core.failed), melted = num(core.melted);
  text(ctx, 'FAILED', 700, 634, 15, C.dim, 'center'); readout(ctx, 700, 648, 84, '', fmt(failed * 100, 2), '%', 20, failed > 0.001 ? C.red : C.val);
  text(ctx, 'MELTED', 790, 634, 15, C.dim, 'center'); readout(ctx, 790, 648, 84, '', fmt(melted * 100, 2), '%', 20, melted > 0 ? C.red : C.val);
}

// ---------- ROD POSITIONS ----------
const BANKS = ['SA', 'SB', 'CA', 'CB', 'CC', 'CD'];
function drawRods(ctx, S, t) {
  rect(ctx, 0, 0, 1024, 768, C.bg);
  titleBar(ctx, S, 1024, 'ROD POSITION INDICATION', 22);
  const core = S.core ?? {}, x0 = 14, y0 = 56, cell = 39;
  for (let i = 0; i < NASM; i++) {
    const [c, r] = coreXY(S, i) ?? FALLBACK_XY[i];
    rect(ctx, x0 + c * cell + 1, y0 + r * cell + 1, cell - 2, cell - 2, '#0f151d', '#222c37');
  }
  let nStuck = 0, nDrop = 0;
  for (let i = 0; i < NROD; i++) {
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
    text(ctx, rod.dropped ? 'DRP' : rod.stuck ? 'STK' : String(rod.bank ?? '?'), x + cell / 2, y + 12, 14, bad ? C.amber : C.dim, 'center');
    text(ctx, fmt(pos, 0), x + cell / 2, y + 28, 16, bad ? C.amber : '#fff', 'center');
  }
  if (!core.rods) text(ctx, 'NO ROD DATA', x0 + 331, y0 + 331, 24, C.dim, 'center');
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
  if (tag(S, 'rps.trip') === 1) { rect(ctx, 14, 728, 200, 34, flash(t, 1.5) ? C.red : '#6d1712'); text(ctx, 'REACTOR TRIP', 114, 746, 20, '#fff', 'center'); }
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
  line(g, [[PT.x, ptY(16.55)], [PT.x + PT.w, ptY(16.55)]], '#7a2a25', 2);
  text(g, 'SATURATION', ptX(300), ptY(5.6), 16, C.cyan);
  text(g, '22 °C SUBCOOL', ptX(170), ptY(4.4), 16, C.yellow);
  text(g, 'VESSEL LIMIT', ptX(46), ptY(15), 16, C.red);
  text(g, 'HIGH PRESS TRIP', ptX(150), ptY(16.95), 16, '#d0605a');
  // normal operating box
  rect(g, ptX(303), ptY(15.7), ptX(314) - ptX(303), ptY(15.3) - ptY(15.7), 'rgba(47,196,94,0.25)', C.green, 2);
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
  readout(ctx, 826, 178, 170, 'SUBCOOLING', fmt(sc, 1), '°C', 30, sc < 9 ? C.red : sc < 12 ? C.amber : C.val);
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
const sgs = (S, k) => [1, 2, 3, 4].map((i) => tag(S, `sg${i}.${k}`));
const afTotal = (S) => sgs(S, 'lvl').reduce((a, _, i) => a + nz(tag(S, `af${i + 1}.flow`)), 0);
export const CSF = [
  ['SUBCRITICALITY', ['nis.pr'], [
    ['PWR < 5% AFTER TRIP', (S) => tag(S, 'rps.trip') === 1 && gt(tag(S, 'nis.pr'), 5), 'R', 'TRIPPED BUT STILL AT POWER'],
    ['IR SUR ≤ 0 AFTER TRIP', (S) => tag(S, 'rps.trip') === 1 && gt(tag(S, 'nis.sur'), 0.05), 'O', 'FLUX RISING AFTER TRIP'],
    ['SUR < 1 dpm', (S) => gt(tag(S, 'nis.sur'), 1), 'Y', 'HIGH STARTUP RATE'],
  ]],
  ['CORE COOLING', ['subcool'], [
    ['CORE EXIT < 650 °C', (S) => gt(num(S.core?.cet), 650), 'R', 'INADEQUATE CORE COOLING'],
    ['CORE EXIT < 370 °C', (S) => gt(num(S.core?.cet), 370), 'O', 'DEGRADED CORE COOLING'],
    ['SUBCOOLING > 9 °C', (S) => lt(tag(S, 'subcool'), 9) && (gt(tag(S, 'tavg'), 100) || lt(tag(S, 'subcool'), 0)), 'Y', 'LOW SUBCOOLING'],
  ]],
  ['HEAT SINK', ['sg1.lvl', 'sg2.lvl', 'sg3.lvl', 'sg4.lvl'], [
    ['SG LVL OR AFW OK', (S) => gt(tag(S, 'tavg'), 177) && sgs(S, 'lvl').every((v) => lt(v, 10)) && afTotal(S) < 50, 'R', 'NO SECONDARY HEAT SINK'],
    ['SG PRESS < 9.9 MPa', (S) => sgs(S, 'p').some((v) => gt(v, 9.9)), 'Y', 'SG OVERPRESSURE'],
    ['ALL SG LVL > 20%', (S) => gt(tag(S, 'tavg'), 177) && sgs(S, 'lvl').some((v) => lt(v, 20)), 'Y', 'LOW SG LEVEL'],
  ]],
  ['RCS INTEGRITY', ['pzr.p'], [
    ['BELOW VESSEL LIMIT', (S) => [1, 2, 3, 4].map((k) => tag(S, 'tc' + k)).some((T) => gt(tag(S, 'pzr.p'), pLimit(T)) && lt(T, 150)), 'R', 'PRESSURIZED THERMAL SHOCK'],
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
  dial(ctx, 160, 210, 140, rpm, 0, 1800, 'SPEED', 'rpm');
  // vibration vs speed
  const gx = 374, gy = 82, gw = 336, gh = 270;
  text(ctx, 'VIBRATION µm vs SPEED', 330, 62, 17, '#fff');
  gridBox(ctx, gx, gy, gw, gh, 4, 5);
  const X = (r) => gx + clamp(r / 1800, 0, 1) * gw, Y = (v) => gy + gh - clamp(v / 250, 0, 1) * gh;
  for (const v of [0, 450, 900, 1350, 1800]) text(ctx, String(v), X(v), gy + gh + 14, 15, C.dim, 'center');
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
  dial(ctx, 306, 480, 82, tag(S, 'gen.mw'), 0, 2000, 'LOAD', 'MW');
  dial(ctx, 512, 480, 82, tag(S, 'turb.gv'), 0, 100, 'GOVERNOR', '%');
  dial(ctx, 718, 480, 82, tag(S, 'gen.hz'), 45, 55, 'FREQUENCY', 'Hz', 2);
  dial(ctx, 924, 480, 82, tag(S, 'gen.kv'), 0, 30, 'GEN VOLTS', 'kV', 1);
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
// four columns, one per main bus and the safeguards train fed from it; blackout diesels on trains A and D
function drawElec(ctx, S, t) {
  rect(ctx, 0, 0, 1024, 768, C.bg);
  titleBar(ctx, S, 1024, 'ELECTRICAL ONE-LINE', 22);
  const gridLive = tag(S, 'grid.kv') > 100, genLive = tag(S, 'gen.kv') > 5, genBk = tag(S, 'gen.bk') === 1;
  const unit = genBk ? gridLive || genLive : genLive;
  const hv = '#d94fd0', mv = C.red, lv = C.orange, dc = C.yellow, dead = '#4a5360';
  const wire = (pts, on, color) => line(ctx, pts, on ? color : dead, 4);
  const bus = (x, y, w, on, color) => rect(ctx, x, y - 5, w, 10, on ? color : dead);
  const brk = (x, y, id) => {
    const st = state(S, id);
    rect(ctx, x - 11, y - 11, 22, 22, stColor(st, t), '#e8eef4', 2);
    text(ctx, st === 1 ? '|' : st === 3 ? 'X' : '—', x, y + 1, 16, '#000', 'center');
  };
  const xfmr = (x, y) => { for (const dy of [-7, 7]) { ctx.beginPath(); ctx.arc(x, y + dy, 12, 0, Math.PI * 2); ctx.fillStyle = C.bg; ctx.fill(); ctx.strokeStyle = C.text; ctx.lineWidth = 2; ctx.stroke(); } };
  const diesel = (x, y, id, key) => {
    const rpm = tag(S, key + '.rpm');
    ctx.beginPath(); ctx.arc(x, y, 24, 0, Math.PI * 2); ctx.fillStyle = rpm > 50 ? '#7a3c08' : '#141b24'; ctx.fill(); ctx.strokeStyle = stColor(state(S, id), t); ctx.lineWidth = 5; ctx.stroke();
    text(ctx, id.slice(-1), x, y + 1, 20, '#fff', 'center');
  };
  // switchyard and generator
  bus(20, 88, 984, gridLive, hv);
  text(ctx, 'SWITCHYARD', 20, 62, 17, '#fff'); text(ctx, `${fmt(tag(S, 'grid.kv'), 0)} kV`, 1004, 62, 20, C.val, 'right');
  wire([[454, 88], [454, 112]], gridLive, hv); wire([[454, 112], [454, 130]], genBk ? gridLive || genLive : genLive, mv);
  bus(196, 196, 772, unit, mv); wire([[454, 170], [454, 196]], unit, mv);
  brk(454, 112, 'GEN_BK'); text(ctx, 'GEN BKR', 438, 112, 14, C.dim, 'right');
  ctx.beginPath(); ctx.arc(454, 150, 22, 0, Math.PI * 2); ctx.fillStyle = genLive ? mv : '#141b24'; ctx.fill(); ctx.strokeStyle = C.text; ctx.lineWidth = 2; ctx.stroke();
  text(ctx, 'G', 454, 151, 22, '#fff', 'center');
  text(ctx, `${fmt(tag(S, 'gen.mw'), 0)} MW`, 484, 140, 17, C.val); text(ctx, `${fmt(tag(S, 'gen.kv'), 1)} kV`, 484, 164, 17, C.val);
  [1, 2, 3, 4].forEach((k) => {
    const x0 = (k - 1) * 256, x = ['A', 'B', 'C', 'D'][k - 1], lx = x.toLowerCase();
    const sx = x0 + 60, ux = x0 + 198, on = tag(S, `bus${k}.kv`) > 3, es = tag(S, `es${lx}.kv`) > 2;
    // startup transformer from the switchyard, unit transformer from the generator
    wire([[sx, 88], [sx, 212]], gridLive, hv); wire([[ux, 196], [ux, 212]], unit, mv);
    xfmr(sx, 224); xfmr(ux, 224);
    text(ctx, `SUT ${k}`, sx + 18, 225, 14, C.dim); text(ctx, `UAT ${k}`, ux - 18, 225, 14, C.dim, 'right');
    wire([[sx, 243], [sx, 300]], gridLive, mv); wire([[ux, 243], [ux, 300]], unit, mv);
    brk(sx, 268, 'BK_SUT' + k); brk(ux, 268, 'BK_UAT' + k);
    bus(x0 + 16, 300, 224, on, mv);
    text(ctx, `BUS ${k}  ${fmt(tag(S, `bus${k}.kv`), 2)} kV`, x0 + 128, 322, 17, on ? C.val : C.dim, 'center');
    // safeguards bus
    wire([[x0 + 40, 300], [x0 + 40, 396]], on, mv); brk(x0 + 40, 358, 'BK_ES' + x);
    text(ctx, 'OFFSITE', x0 + 56, 358, 14, C.dim);
    bus(x0 + 16, 398, 224, es, lv);
    text(ctx, `ESF ${x}  ${fmt(tag(S, `es${lx}.kv`), 2)} kV`, x0 + 240, 383, 17, es ? C.val : C.dim, 'right');
    // diesel
    wire([[x0 + 176, 398], [x0 + 176, 492]], es || state(S, 'BK_DG' + x) === 1, lv); brk(x0 + 176, 454, 'BK_DG' + x);
    diesel(x0 + 176, 510, 'DG' + x, 'dg' + lx);
    text(ctx, `${fmt(tag(S, `dg${lx}.rpm`), 0)} rpm`, x0 + 176, 550, 16, C.val, 'center');
    text(ctx, `${fmt(tag(S, `dg${lx}.mw`), 1)} MW`, x0 + 176, 570, 16, C.val, 'center');
    // charger, DC bus and battery
    const dcv = tag(S, `dc${lx}.v`), chg = first(tag(S, `CHGR_${x}.st`), ctl(S, 'CHGR_' + x)) === 1;
    wire([[x0 + 60, 398], [x0 + 60, 470]], es, lv);
    rect(ctx, x0 + 34, 468, 52, 26, chg ? '#6a5a00' : '#141b24', C.text, 2); text(ctx, 'CHGR', x0 + 60, 482, 14, '#fff', 'center');
    wire([[x0 + 60, 494], [x0 + 60, 530]], chg, dc);
    bus(x0 + 16, 532, 96, dcv > 100, dc);
    text(ctx, `DC ${x} ${fmt(dcv, 0)} V`, x0 + 40, 554, 15, dcv > 100 ? C.val : C.dim);
    wire([[x0 + 32, 537], [x0 + 32, 572]], dcv > 20, dc);
    for (let i = 0; i < 4; i++) line(ctx, [[x0 + 32 - (i % 2 ? 8 : 17), 574 + i * 8], [x0 + 32 + (i % 2 ? 8 : 17), 574 + i * 8]], C.text, 3);
    text(ctx, 'BATT', x0 + 56, 586, 14, C.dim);
  });
  // blackout diesels, air cooled, started by hand
  for (const [id, key, x0, name] of [['DGE', 'dge', 0, 'BLACKOUT DG 1'], ['DGF', 'dgf', 768, 'BLACKOUT DG 2']]) {
    const es = tag(S, id === 'DGE' ? 'esa.kv' : 'esd.kv') > 2;
    wire([[x0 + 232, 398], [x0 + 232, 624], [x0 + 176, 624], [x0 + 176, 650]], es || state(S, 'BK_' + id) === 1, lv);
    brk(x0 + 204, 624, 'BK_' + id);
    diesel(x0 + 176, 668, id, key);
    text(ctx, name, x0 + 128, 708, 16, C.text, 'center');
    text(ctx, `${fmt(tag(S, key + '.rpm'), 0)} rpm  ${fmt(tag(S, key + '.mw'), 1)} MW`, x0 + 128, 732, 16, C.val, 'center');
  }
  readout(ctx, 512, 624, 180, 'INSTRUMENT AIR', fmt(tag(S, 'ia.p'), 1), 'bar', 26);
  ['IAC1', 'IAC2', 'IAC3'].forEach((id, i) => { pump(ctx, S, id, 444 + i * 68, 712, 18, 'r', t); text(ctx, String(i + 1), 470 + i * 68, 696, 14, C.text, 'center'); });
  text(ctx, 'AIR COMPRESSORS', 512, 748, 14, C.dim, 'center');
}

// ---------- TRENDS ----------
export const TREND_GROUPS = [
  { title: 'REACTOR COOLANT', traces: [['tavg', 'T AVERAGE', '°C', 0, 350, 1], ['pzr.p', 'PZR PRESSURE', 'MPa', 0, 18, 2], ['pzr.lvl', 'PZR LEVEL', '%', 0, 100, 1], ['subcool', 'SUBCOOLING', '°C', 0, 200, 1]] },
  { title: 'REACTOR', traces: [['nis.pr', 'POWER RANGE', '%', 0, 120, 1], ['pwr.th', 'THERMAL POWER', 'MW', 0, 5500, 0], ['boron', 'RCS BORON', 'ppm', 0, 3000, 0], ['reactivity', 'REACTIVITY', 'pcm', -500, 500, 0]] },
  { title: 'STEAM GENERATORS', traces: [['sg1.lvl', 'SG 1 LEVEL', '%', 0, 100, 1], ['sg2.lvl', 'SG 2 LEVEL', '%', 0, 100, 1], ['sg3.lvl', 'SG 3 LEVEL', '%', 0, 100, 1], ['sg4.lvl', 'SG 4 LEVEL', '%', 0, 100, 1]] },
  { title: 'TURBINE GENERATOR', traces: [['turb.rpm', 'SPEED', 'rpm', 0, 1800, 0], ['gen.mw', 'LOAD', 'MW', 0, 2000, 0], ['turb.vib', 'VIBRATION', 'µm', 0, 250, 0], ['fw.t', 'FEED TEMP', '°C', 0, 250, 0]] },
  { title: 'STEAM & CONDENSER', traces: [['SH.p', 'STEAM HEADER', 'MPa', 0, 11, 2], ['cond.p', 'COND PRESSURE', 'kPa', 0, 110, 1]] },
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
  big(30, 'SCHEDULE NOW', off ? 'OFF LINE' : g.ref.toFixed(0), off ? 'not synchronised' : 'MW', off ? C.dim : '#ffffff'); big(300, 'YOUR OUTPUT', mw.toFixed(0), 'MW', off ? C.dim : bad ? C.amber : ok); big(500, 'DIFFERENCE', off ? '---' : (Math.round(g.dev) > 0 ? '+' : '') + (Math.round(g.dev || 0) || 0), `band +/-${BAND} MW`, off ? C.dim : bad ? C.amber : ok); big(740, 'GRID FREQUENCY', num(g.hz).toFixed(2), 'Hz', Math.abs(g.hz - 50) > 0.05 ? C.amber : ok);
  text(ctx, g.start ? `START-UP   COME UP TO ${g.target} MW AT YOUR OWN PACE` : g.next ? `NEXT ORDER   ${g.next.mw} MW FROM ${clock(g.next.at)}` : `ORDER   HOLD ${g.target} MW`, 30, 190, 24, g.next ? C.amber : '#ffffff');
  if (g.ev) text(ctx, g.ev.msg.toUpperCase(), 30, 222, 18, C.amber);
  // 24 h plan for this unit, with a bright line at now
  const X = 70, Y = 262, W = 920, Hh = 300, t0 = t - 4 * 3600, px = (s) => X + (s - t0) / 86400 * W, py = (m) => Y + Hh - m / 2000 * Hh;
  rect(ctx, X, Y, W, Hh, '#020406', C.edge);
  for (let m = 0; m <= 2000; m += 500) { rect(ctx, X, py(m), W, 1, '#22303c'); text(ctx, String(m), X - 8, py(m), 16, C.dim, 'right'); }
  for (let h = Math.ceil((t0 + 28800) / 10800) * 10800 - 28800; h < t0 + 86400; h += 10800) { rect(ctx, px(h), Y, 1, Hh, '#1a2630'); text(ctx, clock(h), px(h), Y + Hh + 16, 16, C.dim, 'center'); }
  // forecasts are costly to recompute every frame: refresh once per simulated ten minutes
  const key = Math.floor(t / 600) + '|' + g.wx?.seed + '|' + g.wx?.doy; if (!g.wx) return;
  if (gridCache.key !== key) { gridCache = { key, p: [], d: [], n: [], x: [] }; const k0 = Math.floor(t / 600) * 600 - 4 * 3600; gridCache.t0 = k0; for (let i = 0; i <= 98; i++) { const q = k0 + i * 900; gridCache.p.push(plan(g, q)); gridCache.d.push(demand(g, q)); gridCache.n.push(netDemand(g, q)); } for (let i = 0; i < 6; i++) gridCache.x.push(weatherAt(g.wx, k0 + (4 + i * 4) * 3600)); }
  const at = (a, s) => { const u = Math.max(0, Math.min(97.999, (s - gridCache.t0) / 900)), i = u | 0; return a[i] + (a[i + 1] - a[i]) * (u - i); }, py2 = (m) => Y + Hh - m / 38000 * Hh;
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
