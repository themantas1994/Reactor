// 3D control room. Everything is laid out from PANELS/ALARMS in the catalog.
// Surfaces use metres: u across (centre 0), v up the surface, +z out of the surface.
import { helpFor } from './help.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { PANELS, ALARMS, CONTROLS, METERS } from '../sim/catalog.js';

const V3 = THREE.Vector3, M4 = THREE.Matrix4, Col = THREE.Color;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const FONT = "'Arial Narrow','Roboto Condensed','Liberation Sans Narrow',Arial,sans-serif";

// Cross-section of a console, [z (toward operator), y (up)].
const PROFILE = [[0.55, 0], [0.55, 0.1], [0.68, 0.12], [0.74, 0.82], [0.74, 0.86], [0, 1.18], [0, 2.41], [0.13, 2.97], [-0.12, 2.99], [-0.12, 0]];
const SURF = { bench: [4, 5], vert: [5, 6], top: [6, 7] };
const surfLen = k => { const [a, b] = SURF[k].map(i => PROFILE[i]); return Math.hypot(b[0] - a[0], b[1] - a[1]); };
const BENCH_H = surfLen('bench'), VERT_H = surfLen('vert'), TOP_H = surfLen('top');
const IN_Z = 0.74; // bench lip: sections touch each other here

const CTL_CELL = { sw: [0.165, 0.235], spring: [0.165, 0.235], pb: [0.135, 0.165], bigpb: [0.18, 0.235], knob: [0.155, 0.235], ma: [0.17, 0.375] };
const METER_CELL = { v: [0.125, 0.355], h: [0.33, 0.14], dial: [0.215, 0.235], led: [0.255, 0.145], lamp: [0.135, 0.115] };
const BIG_PB = new Set(['RX_TRIP', 'T_TRIP', 'SI_ACT']);
const SCREEN_PLAN = { // panel -> [left columns, right columns]
  ELEC: [[], [['elec', 'log']]], AUX: [[], [['cooling']]], ECCS: [[], [['safety', 'log']]], RCS: [[['primary', 'pzr']], []],
  RX: [[['core', 'rodpos']], [['nis', 'trends']]], SG: [[], [['secondary', 'trends']]], TURB: [[], [['turbine', 'grid']]],
};
const SW_ANGLES = { 2: [-42, 42], 3: [-52, 0, 52], 4: [-66, -24, 24, 66], 8: [-140, -100, -60, -20, 20, 60, 100, 140] };
const MIMICS = [['primary', -1], ['secondary', 1]];

// ---------------------------------------------------------------- layout -----
// Shelf-pack items in order into the narrowest block whose height fits H.
function pack(items, H, gap = 0.008) {
  if (!items.length) return { w: 0, h: 0, rows: [] };
  for (let W = Math.max(...items.map(i => i.w)); ; W += 0.005) {
    const rows = [];
    let row = null;
    for (const it of items) {
      if (!row || row.w + gap + it.w > W + 1e-6) rows.push(row = { w: -gap, h: 0, items: [] });
      row.items.push(it); row.w += gap + it.w; row.h = Math.max(row.h, it.h);
    }
    const h = rows.reduce((s, r) => s + r.h + gap, -gap);
    if (h <= H) return { w: Math.max(...rows.map(r => r.w)), h, rows, gap };
  }
}
// Place a packed block with its top at vTop and centre at uc.
function place(block, uc, vTop) {
  let v = vTop;
  for (const r of block.rows) {
    let u = uc - r.w / 2;
    for (const it of r.items) { it.u = u + it.w / 2; it.v = v - it.h / 2; u += it.w + block.gap; }
    v -= r.h + block.gap;
  }
}

function layoutSection(p, screens) {
  const TITLE = 0.05, M = 0.045;
  const bench = p.groups.filter(g => g.controls.length).map(g => {
    const items = g.controls.map(c => {
      const id = c[0], type = c[1], kind = BIG_PB.has(id) ? 'bigpb' : type;
      return { id, type, kind, w: CTL_CELL[kind][0], h: CTL_CELL[kind][1] };
    });
    const b = pack(items, BENCH_H - TITLE - 0.03);
    return { title: g.title, block: b, w: Math.max(b.w, 0.3) + 0.03 };
  });
  const vert = p.groups.map(g => {
    const items = g.meters.map(m => ({ tag: m[0], style: m[1], w: METER_CELL[m[1]][0], h: METER_CELL[m[1]][1] }));
    const b = pack(items, VERT_H - TITLE - 0.035, 0.004);
    return { title: g.title, block: b, w: Math.max(b.w, 0.3) + 0.03 };
  });
  const cols = SCREEN_PLAN[p.id].map(side => side.map(ids => {
    const items = ids.filter(id => screens[id]).map(id => {
      const s = screens[id], a = s.w / s.h;
      const h = Math.min(0.5, 0.68 / a);
      return { id, w: h * a, h };
    });
    return { items, w: items.length ? Math.max(...items.map(i => i.w)) + 0.09 : 0 };
  }).filter(c => c.items.length));
  const al = ALARMS[p.id] || [], nRow = al.length > 8 ? 3 : 2, nCol = Math.ceil(al.length / nRow);
  const sum = (a, gap) => a.reduce((s, x) => s + x.w + gap, -gap);
  const scr = [...cols[0], ...cols[1]];
  const W = Math.max(sum(bench, 0.04), sum([...vert, ...scr], 0.02), nCol * 0.225 + 0.1, 1.5) + 2 * M;

  const distribute = (list, minGap) => {
    const extra = W - 2 * M - list.reduce((s, x) => s + x.w, 0);
    const gap = Math.max(minGap, Math.min(0.14, extra / Math.max(1, list.length - 1)));
    let u = -(list.reduce((s, x) => s + x.w, 0) + gap * (list.length - 1)) / 2;
    for (const x of list) { x.uc = u + x.w / 2; u += x.w + gap; }
  };
  distribute(bench, 0.04);
  distribute([...cols[0], ...vert, ...cols[1]], 0.02);
  for (const g of bench) place(g.block, g.uc, BENCH_H - TITLE - 0.012);
  for (const g of vert) place(g.block, g.uc, VERT_H - TITLE - 0.02);
  for (const c of scr) {
    const th = c.items.reduce((s, i) => s + i.h + 0.07, -0.07);
    let v = VERT_H / 2 + th / 2;
    for (const i of c.items) { i.u = c.uc; i.v = v - i.h / 2; v -= i.h + 0.07; }
  }
  const tiles = al.map(([id, legend, pri], i) => ({
    id, legend, pri, w: 0.215, h: 0.112, u: (i % nCol - (nCol - 1) / 2) * 0.225, v: TOP_H - 0.125 - 0.056 - Math.floor(i / nCol) * 0.118,
  }));
  return {
    id: p.id, title: p.title, W, bench, vert, tiles,
    controls: bench.flatMap(g => g.block.rows.flatMap(r => r.items)),
    meters: vert.flatMap(g => g.block.rows.flatMap(r => r.items)),
    screens: scr.flatMap(c => c.items),
  };
}

export function validateLayout(sections) {
  const bad = [];
  for (const s of sections) {
    for (const [name, list, H] of [['bench', s.controls, BENCH_H], ['vert', [...s.meters, ...s.screens], VERT_H], ['top', s.tiles, TOP_H]]) {
      list.forEach((a, i) => {
        const id = a.id || a.tag;
        if (Math.abs(a.u) + a.w / 2 > s.W / 2 + 1e-6 || a.v + a.h / 2 > H + 1e-6 || a.v - a.h / 2 < -1e-6) bad.push(`${s.id}/${name}: ${id} outside`);
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          if (Math.abs(a.u - b.u) < (a.w + b.w) / 2 - 1e-6 && Math.abs(a.v - b.v) < (a.h + b.h) / 2 - 1e-6) bad.push(`${s.id}/${name}: ${id} overlaps ${b.id || b.tag}`);
        }
      });
    }
  }
  return bad;
}

// ---------------------------------------------------------------- canvas -----
function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(2, Math.round(w)); c.height = Math.max(2, Math.round(h)); return c; }
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

function wear(ctx, w, h, amount = 1) {
  ctx.save();
  for (let i = 0; i < w * h / 900 * amount; i++) {
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(70,55,30,0.05)' : 'rgba(255,250,230,0.06)';
    ctx.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 3, 1 + rnd() * 3);
  }
  ctx.strokeStyle = 'rgba(80,65,40,0.09)';
  for (let i = 0; i < w / 90 * amount; i++) {
    const x = rnd() * w, y = rnd() * h;
    ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + rnd() * 40 - 20, y + rnd() * 8 - 4); ctx.stroke();
  }
  ctx.restore();
}

// Canvas covering one surface, with drawing helpers in surface metres.
class Sheet {
  constructor(W, H, base = '#cbbf9b') {
    this.W = W; this.H = H; this.S = Math.min(1150, 4096 / W);
    this.canvas = makeCanvas(W * this.S, H * this.S);
    const c = this.ctx = this.canvas.getContext('2d');
    const g = c.createLinearGradient(0, 0, 0, this.canvas.height);
    g.addColorStop(0, base); g.addColorStop(1, shade(base, -10));
    c.fillStyle = g; c.fillRect(0, 0, this.canvas.width, this.canvas.height);
    wear(c, this.canvas.width, this.canvas.height);
    // baked occlusion where the surface meets its neighbours
    const e = 0.07 * this.S, ch = this.canvas.height;
    for (const [y0, y1] of [[0, e], [ch, ch - e]]) {
      const ao = c.createLinearGradient(0, y0, 0, y1);
      ao.addColorStop(0, 'rgba(40,28,8,0.28)'); ao.addColorStop(1, 'rgba(40,28,8,0)');
      c.fillStyle = ao; c.fillRect(0, Math.min(y0, y1), this.canvas.width, e);
    }
  }
  x(u) { return (u + this.W / 2) * this.S; }
  y(v) { return (this.H - v) * this.S; }
  rect(u, v, w, h, fill, r = 0.004, stroke, lw = 0.0015) {
    const c = this.ctx, S = this.S;
    c.beginPath(); c.roundRect(this.x(u - w / 2), this.y(v + h / 2), w * S, h * S, r * S);
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw * S; c.stroke(); }
  }
  shadow(u, v, w, h, blur = 0.014, a = 0.4, r = 0.008) {
    const c = this.ctx, S = this.S;
    c.save(); c.shadowColor = `rgba(30,20,5,${a})`; c.shadowBlur = blur * S; c.shadowOffsetY = 0.006 * S;
    this.rect(u, v, w, h, 'rgba(60,45,20,0.35)', r); c.restore();
  }
  circle(u, v, r, fill, stroke, lw = 0.0015) {
    const c = this.ctx;
    c.beginPath(); c.arc(this.x(u), this.y(v), r * this.S, 0, 7);
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw * this.S; c.stroke(); }
  }
  line(u0, v0, u1, v1, color, lw = 0.0012) {
    const c = this.ctx;
    c.strokeStyle = color; c.lineWidth = lw * this.S;
    c.beginPath(); c.moveTo(this.x(u0), this.y(v0)); c.lineTo(this.x(u1), this.y(v1)); c.stroke();
  }
  text(str, u, v, size, color = '#17130c', { align = 'center', max, weight = 'bold' } = {}) {
    const c = this.ctx;
    c.font = `${weight} ${size * this.S}px ${FONT}`; c.fillStyle = color; c.textAlign = align; c.textBaseline = 'middle';
    c.fillText(str, this.x(u), this.y(v), max ? max * this.S : undefined);
  }
  // Word-wrapped, centred on v.
  label(str, u, v, size, maxW, color, maxLines = 2) {
    const c = this.ctx;
    c.font = `bold ${size * this.S}px ${FONT}`;
    const words = str.split(' '), lines = [''];
    for (const w of words) {
      const t = (lines[lines.length - 1] + ' ' + w).trim();
      if (c.measureText(t).width <= maxW * this.S || !lines[lines.length - 1]) lines[lines.length - 1] = t;
      else if (lines.length < maxLines) lines.push(w);
      else lines[lines.length - 1] = t;
    }
    lines.forEach((l, i) => this.text(l, u, v + ((lines.length - 1) / 2 - i) * size * 1.08, size, color, { max: maxW }));
  }
}
function shade(hex, d) {
  const n = parseInt(hex.slice(1), 16);
  const f = s => clamp(((n >> s) & 255) + d, 0, 255);
  return `rgb(${f(16)},${f(8)},${f(0)})`;
}

// ---------------------------------------------------------------- scales -----
const fmtNum = x => {
  const a = Math.abs(x);
  if (a >= 1e5 || (a > 0 && a < 1e-2)) return x.toExponential(0).replace('+', '');
  if (a >= 10000) return (x / 1000).toFixed(0) + 'k';
  return String(+x.toFixed(a < 10 ? 1 : 0));
};
const frac = (m, x) => {
  if (!Number.isFinite(x)) x = x > 0 ? m.max : m.min;
  if (m.log) return clamp(Math.log(Math.max(x, m.min) / m.min) / Math.log(m.max / m.min), -0.02, 1.02);
  return clamp((x - m.min) / (m.max - m.min), -0.02, 1.02);
};
function niceTicks(m, target) {
  if (m.log) {
    const a = Math.round(Math.log10(m.min)), b = Math.round(Math.log10(m.max));
    const step = Math.max(1, Math.ceil((b - a) / target));
    const major = []; for (let e = a; e <= b; e += step) major.push(10 ** e);
    const minor = []; for (let e = a; e <= b; e++) minor.push(10 ** e);
    return { major, minor, fmt: x => '1e' + Math.round(Math.log10(x)) };
  }
  const span = m.max - m.min, p = 10 ** Math.floor(Math.log10(span / target));
  const step = [1, 2, 2.5, 5, 10].map(k => k * p).find(s => span / s <= target + 0.01) || 10 * p;
  const major = [], minor = [];
  for (let x = Math.ceil(m.min / step - 1e-6) * step; x <= m.max + step * 1e-6; x += step) major.push(x);
  for (let x = Math.ceil(m.min / step * 5 - 1e-6) * step / 5; x <= m.max + step * 1e-6; x += step / 5) minor.push(x);
  return { major, minor, fmt: fmtNum };
}
const bandOf = m => (m.lo === undefined && m.hi === undefined) ? null : [frac(m, m.lo ?? m.min), frac(m, m.hi ?? m.max)];
const DIAL_A = f => (-130 + 260 * f) * Math.PI / 180; // clockwise from 12 o'clock

// ---------------------------------------------------------------- geometry ---
function roundedRectPath(p, w, h, r) {
  const x = -w / 2, y = -h / 2;
  p.moveTo(x + r, y); p.lineTo(x + w - r, y); p.quadraticCurveTo(x + w, y, x + w, y + r);
  p.lineTo(x + w, y + h - r); p.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  p.lineTo(x + r, y + h); p.quadraticCurveTo(x, y + h, x, y + h - r);
  p.lineTo(x, y + r); p.quadraticCurveTo(x, y, x + r, y);
  return p;
}
function frameGeo(w, h, border, depth, r = 0.008, bevel = 0.0025) {
  const s = roundedRectPath(new THREE.Shape(), w + 2 * border - 2 * bevel, h + 2 * border - 2 * bevel, r);
  s.holes.push(roundedRectPath(new THREE.Path(), w + 2 * bevel, h + 2 * bevel, r * 0.6));
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 3 });
}
// Lathe around +z from [r,z] pairs.
const lathe = (pts, seg = 20) => new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), seg).rotateX(Math.PI / 2);
function tint(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo, c = new Col(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

// ---------------------------------------------------------------- segments ---
const SEG = { '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcfgd', '-': 'g', ' ': '', 'I': 'ef', 'n': 'ceg', 'F': 'aefg', 'E': 'adefg' };
const SEG_POS = { a: [0, 1, 1, 0], b: [0.5, 0.5, 0, 1], c: [0.5, -0.5, 0, 1], d: [0, -1, 1, 0], e: [-0.5, -0.5, 0, 1], f: [-0.5, 0.5, 0, 1], g: [0, 0, 1, 0] };
const SEG_ON = new Col(1.0, 0.09, 0.035), SEG_OFF = new Col(0.035, 0.003, 0.002);

export class Room {
  constructor(canvas, sim, { screens = {}, audio = null } = {}) {
    this.canvas = canvas; this.sim = sim; this.screenDefs = screens; this.audio = audio;
    this.onHover = null;
    this.time = 0;
    this.picks = []; this.anchors = {}; this.buckets = {};
    this.needles = []; this.lamps = []; this.halos = []; this.digits = []; this.bars = [];
    this.handles = []; this.knobs = []; this.caps = []; this.tiles = []; this.readouts = []; this.screenViews = [];
    this.legendQuads = [];

    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.maxPR = Math.min(window.devicePixelRatio || 1, 1.5);
    r.setPixelRatio(this.maxPR);
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.shadowMap.autoUpdate = false;
    this.aniso = Math.min(8, r.capabilities.getMaxAnisotropy());
    this.scene = new THREE.Scene(); this.scene.background = new Col(0x0b0a08);
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.05, 60);
    this.camera.rotation.order = 'YXZ';

    this._layout();
    this._materials();
    this._buildSections();
    this._buildRoom();
    this._buildMimics();
    this._finishStatic();
    this._buildDynamic();
    this._buildLights();

    this.seat = { pos: new V3(0, 1.62, 0.45), yaw: 0, pitch: 0.09, fov: 66 };
    this.camera.position.copy(this.seat.pos);
    this.yaw = this.seat.yaw; this.pitch = this.seat.pitch; this.fov = this.seat.fov;
    this.glide = null; this.keys = new Set(); this.pointers = new Map(); this.held = null;
    this.hover = null; this.hl = null;
    this.outline = this._makeOutline(0xffd23a); this.hlOutline = this._makeOutline(0x36e0ff);
    this._bindInput();
    this.resize();
  }

  // ----------------------------------------------------------- layout -------
  _layout() {
    const secs = this.sections = PANELS.map(p => layoutSection(p, this.screenDefs));
    this.layoutErrors = validateLayout(secs);
    if (this.layoutErrors.length) console.error('layout:', this.layoutErrors);
    const GAP = 0.012, angle = R => secs.reduce((s, x) => s + 2 * Math.atan(x.W / 2 / R) + GAP, -GAP);
    let Rin = 3.3;
    while (angle(Rin) > 4.75) Rin += 0.05;
    this.Rin = Rin; this.D = Rin + IN_Z;
    let a = 0;
    for (const s of secs) { s.half = Math.atan(s.W / 2 / Rin); s.theta = a + s.half; a += 2 * s.half + GAP; }
    const off = secs.find(s => s.id === 'RX').theta;
    for (const s of secs) {
      s.theta -= off;
      s.matrix = new M4().makeRotationY(-s.theta).setPosition(Math.sin(s.theta) * this.D, 0, -Math.cos(s.theta) * this.D);
      this.anchors[s.id] = { sec: s, panel: true };
    }
    this.a0 = secs[0].theta - secs[0].half; this.a1 = secs.at(-1).theta + secs.at(-1).half;
    this.halfRoom = this.D + 0.9; this.ceil = 4.7;
  }

  // Matrix taking surface coordinates (u,v,out) of a section to world.
  _surf(sec, kind, u = 0, v = 0, z = 0) {
    const [a, b] = SURF[kind].map(i => PROFILE[i]), len = surfLen(kind);
    const ey = new V3(0, (b[1] - a[1]) / len, (b[0] - a[0]) / len), ex = new V3(1, 0, 0), ez = new V3().crossVectors(ex, ey);
    const o = new V3(0, a[1], a[0]).addScaledVector(ey, v).addScaledVector(ex, u).addScaledVector(ez, z);
    return new M4().makeBasis(ex, ey, ez).setPosition(o).premultiply(sec.matrix);
  }

  _materials() {
    const std = (color, roughness = 0.6, metalness = 0, extra) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
    this.mats = {
      paint: std(0xc4b792, 0.55, 0.05, { side: THREE.DoubleSide }),
      paintDark: std(0x8d8264, 0.6, 0.05), brown: std(0x3a2316, 0.38, 0.15), black: std(0x121114, 0.42, 0.1),
      chrome: std(0xb9bcc0, 0.28, 0.9), redp: std(0x9c130c, 0.35, 0.1), yellow: std(0xd9a514, 0.45, 0.1),
      wood: std(0x6b4a2a, 0.5), fabric: std(0x2c3a48, 0.95), pipeG: std(0x56705a, 0.45, 0.4), pipeR: std(0x8a3a2c, 0.45, 0.4),
      steel: std(0x6f7276, 0.5, 0.7), wall: std(0xbdb294, 0.9), trim: std(0x5a5140, 0.7), paper: std(0xe8e2cf, 0.8),
      ceil: std(0x8f8b7d, 0.95, 0, { emissive: 0x3a372e }),
    };
  }

  add(mat, geo, matrix) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (matrix) g.applyMatrix4(matrix);
    (this.buckets[mat] ||= []).push(g);
  }
  box(mat, w, h, d, matrix, r = 0) { this.add(mat, r ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d), matrix); }
  at(base, x, y, z, rz = 0) { return new M4().makeRotationZ(rz).setPosition(x, y, z).premultiply(base); }

  _texture(canvas) {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = this.aniso;
    return t;
  }

  _sheetMesh(sec, kind, sheet) {
    const t = this._texture(sheet.canvas);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(sheet.W, sheet.H),
      new THREE.MeshStandardMaterial({ map: t, roughness: 0.62, metalness: 0.02, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.05 }));
    m.applyMatrix4(this._surf(sec, kind, 0, sheet.H / 2));
    m.receiveShadow = true;
    this.scene.add(m);
    (this.panelMats ||= []).push(m.material);
  }

  _pick(matrix, w, h, d, data) {
    const m = new THREE.Mesh(this._unitBox ||= new THREE.BoxGeometry(1, 1, 1));
    m.matrixAutoUpdate = false;
    m.matrix.copy(matrix).scale(new V3(w, h, d));
    m.matrixWorld.copy(m.matrix);
    m.userData = data; data.frame = matrix.clone();
    this.picks.push(m);
    return m;
  }

  // ----------------------------------------------------------- consoles -----
  _buildSections() {
    for (const s of this.sections) {
      const bench = new Sheet(s.W, BENCH_H), vert = new Sheet(s.W, VERT_H, '#d2c7a4'), top = new Sheet(s.W, TOP_H, '#c6ba97');
      for (const g of s.bench) this._groupFrame(bench, g, BENCH_H);
      for (const g of s.vert) this._groupFrame(vert, g, VERT_H);
      for (const c of s.controls) this._control(s, bench, c);
      for (const m of s.meters) this._meter(s, vert, m);
      for (const sc of s.screens) this._screen(s, vert, sc);
      this._annunciators(s, top);
      this._sheetMesh(s, 'bench', bench); this._sheetMesh(s, 'vert', vert); this._sheetMesh(s, 'top', top);
      this._shell(s);
    }
    // wedges between neighbouring sections and end caps
    const pt = (s, x, i) => new V3(x, PROFILE[i][1], PROFILE[i][0]).applyMatrix4(s.matrix);
    const quads = [];
    for (let k = 0; k < this.sections.length - 1; k++) {
      const a = this.sections[k], b = this.sections[k + 1];
      for (let i = 0; i < PROFILE.length - 1; i++) quads.push([pt(a, a.W / 2, i), pt(b, -b.W / 2, i), pt(b, -b.W / 2, i + 1), pt(a, a.W / 2, i + 1)]);
    }
    this.add('paint', quadsGeo(quads));
    for (const [s, x, dir] of [[this.sections[0], -this.sections[0].W / 2, -1], [this.sections.at(-1), this.sections.at(-1).W / 2, 1]]) {
      const shape = new THREE.Shape(PROFILE.map(([z, y]) => new THREE.Vector2(z, y)));
      // end cheek: a slab in the z-y plane
      const g = new THREE.ExtrudeGeometry(shape, { depth: 0.04, bevelEnabled: false });
      g.applyMatrix4(new M4().set(0, 0, 1, x + (dir < 0 ? -0.04 : 0), 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1).premultiply(s.matrix));
      this.add('paintDark', g);
    }
  }

  _shell(s) {
    const quads = [];
    const pt = (x, i) => new V3(x, PROFILE[i][1], PROFILE[i][0]).applyMatrix4(s.matrix);
    const skip = new Set(Object.values(SURF).map(x => x[0]));
    for (let i = 0; i < PROFILE.length - 1; i++) if (!skip.has(i)) quads.push([pt(-s.W / 2, i), pt(s.W / 2, i), pt(s.W / 2, i + 1), pt(-s.W / 2, i + 1)]);
    this.add('paint', quadsGeo(quads));
    const m = (x, y, z) => new M4().makeTranslation(x, y, z).premultiply(s.matrix);
    this.box('black', s.W, 0.09, 0.02, m(0, 0.05, 0.56));              // kick plate
    this.box('brown', s.W, 0.035, 0.05, m(0, 0.845, 0.745), 0.012);    // padded bench lip
    this.box('brown', s.W, 0.022, 0.03, m(0, 2.415, 0.012), 0.006);    // trim under annunciators
    this.box('brown', s.W, 0.035, 0.05, m(0, 2.985, 0.12), 0.008);
    for (let x = -s.W / 2 + 0.35; x < s.W / 2 - 0.3; x += 0.7) {       // access doors
      this.box('paintDark', 0.56, 0.6, 0.012, new M4().makeRotationX(Math.atan2(0.06, 0.7)).setPosition(x, 0.46, 0.712).premultiply(s.matrix), 0.004);
      this.box('chrome', 0.014, 0.07, 0.016, m(x + 0.22, 0.52, 0.735), 0.005);
    }
  }

  _groupFrame(sh, g, H) {
    const w = g.w, h = H - 0.02, v = H / 2;
    sh.rect(g.uc, v, w, h, 'rgba(120,100,60,0.09)', 0.012, '#4a3626', 0.004);
    sh.rect(g.uc, H - 0.033, Math.min(w - 0.03, Math.max(0.34, g.title.length * 0.0145)), 0.035, '#1c1a17', 0.004, '#8a7f60', 0.0015);
    sh.text(g.title, g.uc, H - 0.033, 0.021, '#ece6d2', { max: w - 0.05 });
    for (const du of [-1, 1]) for (const vv of [H - 0.022, 0.022]) screwDot(sh, g.uc + du * (w / 2 - 0.012), vv);
  }

  _control(s, sh, c) {
    const def = CONTROLS[c.id], M = this._surf(s, 'bench', c.u, c.v), id = c.id;
    const lbl = def.label;
    const data = { kind: 'ctl', id, type: c.type, sec: s, w: c.w, h: c.h, surf: 'bench' };
    this.anchors[id] = data;
    this._pick(this.at(M, 0, 0, 0.025), c.w - 0.006, c.h - 0.006, 0.05, data);
    data.frame = M;

    if (c.type === 'sw' || c.type === 'spring') {
      const cy = -0.003, hy = -0.022;
      sh.shadow(c.u, c.v + cy, 0.142, 0.142);
      sh.rect(c.u, c.v + cy, 0.142, 0.142, '#18171a', 0.008, '#55504a', 0.002);
      this.add('chrome', frameGeo(0.138, 0.138, 0.004, 0.003, 0.008, 0.0012), this.at(M, 0, cy, 0));
      const pos = def.range, angles = SW_ANGLES[pos.length];
      pos.forEach((p, i) => {
        const a = angles[i] * Math.PI / 180, many = pos.length > 4;
        const R = many ? 0.056 : 0.062;
        let tu = Math.sin(a) * R, tv = hy + Math.cos(a) * R;
        sh.line(c.u + Math.sin(a) * 0.034, c.v + hy + Math.cos(a) * 0.034, c.u + Math.sin(a) * 0.045, c.v + hy + Math.cos(a) * 0.045, '#d8d3c4');
        tu = clamp(tu, -0.047, 0.047);
        sh.text(p, c.u + tu, c.v + tv, many ? 0.0115 : 0.0142, '#f1ecdc', { max: many ? 0.038 : pos.length > 3 ? 0.036 : 0.052 });
      });
      for (const [du, color] of [[-0.031, 'g'], [0.031, 'r']]) {
        sh.circle(c.u + du, c.v + 0.092, 0.0165, '#242226', '#6a655c');
        this.add('chrome', lathe([[0.0125, 0], [0.0155, 0.001], [0.0148, 0.006], [0.0122, 0.007]], 14), this.at(M, du, 0.092, 0));
        this.lamps.push({ m: this.at(M, du, 0.092, 0.005), r: 0.012, type: color, id, dark: color === 'r' });
      }
      sh.label(lbl, c.u, c.v - 0.096, 0.0158, c.w - 0.008);
      this.handles.push({ m: this.at(M, 0, hy, 0.004), id, angles, a: angles[this.sim.ctl[id] ?? def.def] * Math.PI / 180, data });
    } else if (c.type === 'pb') {
      const big = c.kind === 'bigpb', r = big ? 0.048 : 0.027, vy = big ? 0.015 : 0.016;
      if (big) {
        sh.shadow(c.u, c.v + vy, 0.15, 0.15);
        const x = sh.x(c.u - 0.075), y = sh.y(c.v + vy + 0.075), S = sh.S, k = sh.ctx;
        k.save(); k.beginPath(); k.roundRect(x, y, 0.15 * S, 0.15 * S, 0.01 * S); k.clip(); k.fillStyle = '#e2ab10'; k.fill();
        k.strokeStyle = '#15130f'; k.lineWidth = 0.012 * S;
        for (let i = -0.15; i < 0.3; i += 0.034) { k.beginPath(); k.moveTo(x + i * S, y); k.lineTo(x + (i - 0.15) * S, y + 0.15 * S); k.stroke(); }
        k.restore();
        sh.circle(c.u, c.v + vy, 0.064, '#1b1a1d');
        // guard: open collar with two posts
        this.add('yellow', new THREE.TorusGeometry(0.06, 0.006, 8, 28, Math.PI * 1.5).rotateZ(-Math.PI * 0.25), this.at(M, 0, vy, 0.028));
        for (const a of [-0.25, 1.25, 0.5]) this.add('yellow', new THREE.CylinderGeometry(0.005, 0.006, 0.03, 8).rotateX(Math.PI / 2), this.at(M, Math.cos(a * Math.PI) * 0.06, vy + Math.sin(a * Math.PI) * 0.06, 0.014));
      } else {
        sh.shadow(c.u, c.v + vy, 0.08, 0.08, 0.012, 0.35, 0.04);
        sh.circle(c.u, c.v + vy, 0.042, '#1b1a1d', '#6a655c');
      }
      this.add('black', lathe([[r * 1.03, 0], [r * 1.3, 0.002], [r * 1.24, 0.012], [r * 1.08, 0.014], [r * 1.03, 0.008]], 24), this.at(M, 0, vy, 0));
      const color = BIG_PB.has(id) || id === 'CS_ACT' ? 0xc4160e : /RESET/.test(id) ? 0x23262c : /BLOCK/.test(id) ? 0x2a5d9c : /ACK|SIL/.test(id) ? 0xd8d2bd : /LATCH/.test(id) ? 0x2e7d3a : 0x3a3a3e;
      this.caps.push({ m: this.at(M, 0, vy, 0.004), r, id, base: new Col(color), down: 0 });
      sh.label(lbl, c.u, c.v - (big ? 0.088 : 0.052), big ? 0.0175 : 0.0155, c.w - 0.006);
    } else if (c.type === 'knob') {
      const [min, max, unit] = def.range, ky = 0.024;
      sh.circle(c.u, c.v + ky, 0.068, '#dcd3b6', '#4a3626', 0.002);
      for (let i = 0; i <= 20; i++) {
        const a = (-135 + i * 13.5) * Math.PI / 180, r0 = i % 5 ? 0.05 : 0.046;
        sh.line(c.u + Math.sin(a) * r0, c.v + ky + Math.cos(a) * r0, c.u + Math.sin(a) * 0.056, c.v + ky + Math.cos(a) * 0.056, '#221c12', i % 5 ? 0.001 : 0.002);
      }
      sh.text(fmtNum(min), c.u - 0.05, c.v + ky - 0.055, 0.0125);
      sh.text(fmtNum(max), c.u + 0.05, c.v + ky - 0.055, 0.0125);
      sh.rect(c.u, c.v - 0.058, 0.082, 0.032, '#160807', 0.003, '#5a4a3a', 0.002);
      const dec = max - min <= 20 ? 2 : 0;
      this.readouts.push({ id, kind: 'ctl', dec, d: this._digits(this.at(M, 0, -0.058, 0.002), 4, 0.022) });
      sh.label(`${lbl}  ${unit}`, c.u, c.v - 0.096, 0.0145, c.w - 0.006);
      this.knobs.push({ m: this.at(M, 0, ky, 0.002), id, min, max });
    } else if (c.type === 'ma') {
      sh.shadow(c.u, c.v, c.w - 0.02, c.h - 0.02);
      sh.rect(c.u, c.v, c.w - 0.016, c.h - 0.016, '#24232a', 0.01, '#6a655c', 0.002);
      this.add('chrome', frameGeo(c.w - 0.022, c.h - 0.022, 0.004, 0.004, 0.01, 0.0012), this.at(M, 0, 0, 0));
      sh.rect(c.u, c.v + 0.146, c.w - 0.032, 0.05, '#e6dfc8', 0.003);
      sh.label(lbl, c.u, c.v + 0.146, 0.0155, c.w - 0.038);
      // output bar
      const bx = -0.043;
      sh.rect(c.u + bx, c.v - 0.022, 0.026, 0.232, '#0a0a0c', 0.002, '#77726a');
      for (let i = 0; i <= 10; i++) {
        const y = -0.132 + i * 0.022;
        sh.line(c.u + bx + 0.015, c.v + y, c.u + bx + (i % 5 ? 0.02 : 0.025), c.v + y, '#d8d3c4');
        if (i % 5 === 0) sh.text(String(i * 10), c.u + bx + 0.036, c.v + y, 0.0105, '#e9e4d2');
      }
      sh.text('OUT %', c.u + bx, c.v - 0.155, 0.012, '#e9e4d2');
      this.bars.push({ base: this.at(M, bx, -0.132, 0.002), id, len: 0.22, w: 0.016 });
      // demand readout and buttons
      const rx = 0.038;
      sh.text('DEMAND', c.u + rx, c.v + 0.103, 0.0115, '#e9e4d2');
      sh.rect(c.u + rx, c.v + 0.075, 0.07, 0.033, '#160807', 0.003, '#77726a');
      this.readouts.push({ id, kind: 'ma', dec: 0, d: this._digits(this.at(M, rx, 0.075, 0.002), 3, 0.023) });
      data.zones = [{ z: 'auto', x: rx, y: 0.022 }, { z: 'up', x: rx, y: -0.05 }, { z: 'down', x: rx, y: -0.115 }];
      for (const zn of data.zones) {
        this.add('black', frameGeo(0.05, 0.04, 0.006, 0.008, 0.004, 0.0015), this.at(M, zn.x, zn.y, 0));
        if (zn.z === 'auto') {
          this.lamps.push({ m: this.at(M, zn.x, zn.y, 0.004), r: 0.019, type: 'auto', id, square: true });
          sh.text('AUTO/MAN', c.u + zn.x, c.v + zn.y - 0.033, 0.011, '#e9e4d2');
        } else {
          this.box('paper', 0.048, 0.038, 0.01, this.at(M, zn.x, zn.y, 0.005), 0.003);
          const tri = new THREE.Shape([new THREE.Vector2(-0.012, -0.008), new THREE.Vector2(0.012, -0.008), new THREE.Vector2(0, 0.01)]);
          this.add('black', new THREE.ShapeGeometry(tri), this.at(M, zn.x, zn.y, 0.0106, zn.z === 'up' ? 0 : Math.PI));
        }
      }
      sh.text('AUTO LAMP = AUTOMATIC', c.u, c.v - 0.171, 0.0085, '#a9a492');
    }
  }

  _digits(M, n, h) {
    const d = { m: M, n, h, start: this.digits.length, text: null };
    for (let i = 0; i < n; i++) this.digits.push({ d, i });
    return d;
  }

  _meter(s, sh, it) {
    const m = METERS[it.tag], M = this._surf(s, 'vert', it.u, it.v), u = it.u, v = it.v;
    const data = { kind: 'meter', id: it.tag, type: m.style, sec: s, w: it.w, h: it.h, surf: 'vert' };
    this.anchors[it.tag] = data;
    this._pick(this.at(M, 0, 0, 0.012), it.w - 0.006, it.h - 0.006, 0.024, data);
    data.frame = M;
    const face = '#f4f1e6', ink = '#15120c', band = bandOf(m);
    const needle = o => this.needles.push({ tag: it.tag, m, style: m.style, x: null, vel: 0, ...o });

    if (m.style === 'v') {
      const fw = 0.088, fh = 0.256, cy = -0.028;
      sh.label(m.label, u, v + 0.141, 0.0168, it.w - 0.004);
      sh.shadow(u, v + cy, fw + 0.022, fh + 0.022, 0.016, 0.45);
      sh.rect(u, v + cy, fw, fh, face, 0.002);
      this.add('brown', frameGeo(fw, fh, 0.011, 0.012), this.at(M, 0, cy, 0));
      const L = 0.212, y0 = cy - L / 2 + 0.011, ax = u + 0.006;
      if (band) sh.rect(ax + 0.011, v + y0 + (band[0] + band[1]) / 2 * L, 0.012, (band[1] - band[0]) * L, '#3aa655', 0.0005);
      const t = niceTicks(m, 5);
      sh.line(ax, v + y0, ax, v + y0 + L, ink, 0.0015);
      for (const x of t.minor) { const y = v + y0 + frac(m, x) * L; sh.line(ax, y, ax + 0.008, y, ink, 0.0008); }
      for (const x of t.major) {
        const y = v + y0 + frac(m, x) * L;
        sh.line(ax, y, ax + 0.017, y, ink, 0.0018);
        sh.text(t.fmt(x), ax - 0.004, y, 0.0148, ink, { align: 'right', max: fw / 2 });
      }
      sh.text(m.unit, u, v + cy - fh / 2 + 0.011, 0.0128, ink);
      needle({ frame: this.at(M, 0.006, y0, 0.006), L });
    } else if (m.style === 'h') {
      const fw = 0.29, fh = 0.074, cy = 0.02;
      sh.shadow(u, v + cy, fw + 0.022, fh + 0.022, 0.016, 0.45);
      sh.rect(u, v + cy, fw, fh, face, 0.002);
      this.add('brown', frameGeo(fw, fh, 0.011, 0.012), this.at(M, 0, cy, 0));
      const L = 0.252, x0 = -L / 2, ay = v + cy - 0.006;
      if (band) sh.rect(u + x0 + (band[0] + band[1]) / 2 * L, ay - 0.009, (band[1] - band[0]) * L, 0.011, '#3aa655', 0.0005);
      const t = niceTicks(m, 5);
      sh.line(u + x0, ay, u + x0 + L, ay, ink, 0.0015);
      for (const x of t.minor) { const a = u + x0 + frac(m, x) * L; sh.line(a, ay, a, ay + 0.007, ink, 0.0008); }
      for (const x of t.major) {
        const a = u + x0 + frac(m, x) * L;
        sh.line(a, ay, a, ay + 0.014, ink, 0.0018);
        sh.text(t.fmt(x), a, ay + 0.027, 0.0145, ink, { max: 0.046 });
      }
      sh.text(m.unit, u + fw / 2 - 0.022, v + cy - 0.027, 0.012, ink);
      sh.label(m.label, u, v - 0.047, 0.018, it.w - 0.01);
      needle({ frame: this.at(M, x0, cy - 0.012, 0.006), L });
    } else if (m.style === 'dial') {
      const R = 0.077, cy = 0.026;
      sh.circle(u, v + cy - 0.004, R + 0.012, 'rgba(40,28,8,0.35)');
      sh.circle(u, v + cy, R, face);
      this.add('brown', lathe([[R - 0.002, 0.002], [R + 0.001, 0.013], [R + 0.008, 0.012], [R + 0.011, 0]], 36), this.at(M, 0, cy, 0));
      const k = sh.ctx, arc = (a, b, r, color, lw) => {
        k.beginPath(); k.arc(sh.x(u), sh.y(v + cy), r * sh.S, DIAL_A(a) - Math.PI / 2, DIAL_A(b) - Math.PI / 2);
        k.strokeStyle = color; k.lineWidth = lw * sh.S; k.stroke();
      };
      if (band) arc(band[0], band[1], R - 0.012, '#3aa655', 0.01);
      arc(0, 1, R - 0.007, ink, 0.0012);
      const t = niceTicks(m, 4);
      const tick = (x, r0, lw) => { const a = DIAL_A(frac(m, x)); sh.line(u + Math.sin(a) * r0, v + cy + Math.cos(a) * r0, u + Math.sin(a) * (R - 0.007), v + cy + Math.cos(a) * (R - 0.007), ink, lw); };
      for (const x of t.minor) tick(x, R - 0.014, 0.0008);
      for (const x of t.major) {
        tick(x, R - 0.021, 0.002);
        const a = DIAL_A(frac(m, x));
        sh.text(t.fmt(x), u + Math.sin(a) * (R - 0.033), v + cy + Math.cos(a) * (R - 0.033), 0.0138, ink, { max: 0.032 });
      }
      sh.text(m.unit, u, v + cy - 0.038, 0.0145, ink);
      sh.label(m.label, u, v - 0.09, 0.018, it.w - 0.006);
      needle({ frame: this.at(M, 0, cy, 0.007), L: R - 0.016 });
      this.add('black', lathe([[0.001, 0.012], [0.009, 0.011], [0.01, 0.002]], 14), this.at(M, 0, cy, 0));
    } else if (m.style === 'led') {
      const fw = 0.22, fh = 0.074, cy = 0.019;
      sh.shadow(u, v + cy, fw + 0.02, fh + 0.02, 0.016, 0.45);
      sh.rect(u, v + cy, fw, fh, '#120605', 0.002);
      this.add('black', frameGeo(fw, fh, 0.01, 0.01), this.at(M, 0, cy, 0));
      sh.label(`${m.label}  [${m.unit}]`, u, v - 0.047, 0.0172, it.w - 0.008);
      this.readouts.push({ id: it.tag, kind: 'tag', dec: m.dec ?? 0, d: this._digits(this.at(M, 0, cy, 0.002), 5, 0.048) });
    } else {
      const cy = 0.022;
      sh.circle(u, v + cy, 0.028, '#2a282b', '#6a655c');
      this.add('chrome', lathe([[0.017, 0], [0.023, 0.001], [0.021, 0.009], [0.0165, 0.01]], 18), this.at(M, 0, cy, 0));
      this.lamps.push({ m: this.at(M, 0, cy, 0.007), r: 0.0165, type: 'tag', id: it.tag });
      sh.label(m.label, u, v - 0.033, 0.0152, it.w - 0.006);
    }
  }

  _screen(s, sh, it) {
    const M = this._surf(s, 'vert', it.u, it.v);
    sh.shadow(it.u, it.v, it.w + 0.07, it.h + 0.07, 0.03, 0.5, 0.02);
    this.add('brown', frameGeo(it.w + 0.012, it.h + 0.012, 0.026, 0.022, 0.02, 0.006), this.at(M, 0, 0, 0));
    this.box('black', it.w + 0.016, it.h + 0.016, 0.004, this.at(M, 0, 0, 0.002));
    const view = this._screenView(it.id);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(it.w, it.h), view.mat);
    mesh.applyMatrix4(this.at(M, 0, 0, 0.0055));
    this.scene.add(mesh);
    view.spheres.push(new THREE.Sphere(new V3().setFromMatrixPosition(M), it.w * 0.6));
    const data = { kind: 'screen', id: it.id, sec: s, w: it.w, h: it.h, surf: 'vert' };
    this._pick(this.at(M, 0, 0, 0.01), it.w, it.h, 0.02, data);
    data.frame = M;
    this.anchors['screen:' + s.id + ':' + it.id] = data;
    this.anchors[it.id] ||= data;
  }

  _screenView(id) {
    let view = this.screenViews.find(v => v.id === id);
    if (!view) {
      const def = this.screenDefs[id], canvas = makeCanvas(def.w, def.h), ctx = canvas.getContext('2d');
      ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, def.w, def.h);
      const tex = this._texture(canvas);
      view = { id, def, canvas, ctx, tex, due: 0, spheres: [], mat: new THREE.MeshBasicMaterial({ map: tex, color: 0xe4e4e4, toneMapped: false }) };
      this.screenViews.push(view);
    }
    return view;
  }

  _drawScreen(v) {
    const c = v.ctx;
    c.save();
    try { v.def.draw(c, this.sim, this.time); } catch (e) {
      if (!v.err) console.warn('screen', v.id, e);
      v.err = true;
      c.fillStyle = '#05070c'; c.fillRect(0, 0, v.canvas.width, v.canvas.height);
      c.fillStyle = '#f66'; c.font = '20px monospace'; c.fillText(v.id + ': no data', 20, 40);
    }
    c.restore();
    v.tex.needsUpdate = true;
  }

  _annunciators(s, sh) {
    const tw = Math.min(s.W - 0.1, 1.2);
    sh.rect(0, TOP_H - 0.063, tw, 0.082, '#1c1a17', 0.006, '#9a8d68', 0.003);
    sh.text(s.title, 0, TOP_H - 0.063, 0.054, '#efe9d4', { max: tw - 0.06 });
    if (s.tiles.length) {
      const us = s.tiles.map(t => t.u), vs = s.tiles.map(t => t.v);
      const u0 = Math.min(...us) - 0.12, u1 = Math.max(...us) + 0.12, v0 = Math.min(...vs) - 0.066, v1 = Math.max(...vs) + 0.066;
      sh.shadow((u0 + u1) / 2, (v0 + v1) / 2, u1 - u0, v1 - v0, 0.025, 0.5);
      sh.rect((u0 + u1) / 2, (v0 + v1) / 2, u1 - u0, v1 - v0, '#201d19', 0.008);
    }
    for (const t of s.tiles) {
      const M = this._surf(s, 'top', t.u, t.v);
      this.add('brown', frameGeo(t.w - 0.012, t.h - 0.012, 0.0055, 0.012, 0.004, 0.0012), this.at(M, 0, 0, 0));
      this.tiles.push({ m: this.at(M, 0, 0, 0.006), ...t });
      const data = { kind: 'alarm', id: t.id, legend: t.legend, sec: s, w: t.w, h: t.h, surf: 'top' };
      this._pick(this.at(M, 0, 0, 0.012), t.w - 0.004, t.h - 0.004, 0.024, data);
      data.frame = M;
      this.anchors[t.id] = data;
      this.legendQuads.push({ m: this.at(M, 0, 0, 0.0135), legend: t.legend, w: t.w - 0.016, h: t.h - 0.016 });
    }
  }

  // ----------------------------------------------------------- room ---------
  _buildRoom() {
    const H = this.halfRoom, C = this.ceil, I = new M4();
    // floor: vinyl tiles outside, carpet inside the horseshoe
    const tile = makeCanvas(512, 512), t = tile.getContext('2d');
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      t.fillStyle = `hsl(36,14%,${32 + rnd() * 6 + ((i + j) % 2) * 3}%)`; t.fillRect(i * 128, j * 128, 128, 128);
      t.strokeStyle = 'rgba(20,15,8,0.55)'; t.lineWidth = 2; t.strokeRect(i * 128, j * 128, 128, 128);
    }
    wear(t, 512, 512, 4);
    const carpet = makeCanvas(256, 256), cc = carpet.getContext('2d');
    cc.fillStyle = '#4d453a'; cc.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 9000; i++) { cc.fillStyle = `hsla(${25 + rnd() * 20},20%,${15 + rnd() * 30}%,0.5)`; cc.fillRect(rnd() * 256, rnd() * 256, 2, 2); }
    const floorMesh = (geo, canvas, rep, y, rough) => {
      const tx = this._texture(canvas); tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.repeat.set(rep, rep);
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tx, roughness: rough }));
      m.rotation.x = -Math.PI / 2; m.position.y = y; m.receiveShadow = true; this.scene.add(m);
    };
    floorMesh(new THREE.PlaneGeometry(2 * H, 2 * H), tile, H / 1.2, 0, 0.45);
    const cg = new THREE.CircleGeometry(this.Rin - 0.55, 48);
    const uv = cg.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 4, uv.getY(i) * 4);
    floorMesh(cg, carpet, 1, 0.004, 0.95);
    // contact shadow along the console foot
    const ao = makeCanvas(512, 512), a = ao.getContext('2d'), R = this.Rin - 0.2, px = 256 / (R + 1.2);
    for (const s of this.sections) {
      a.save(); a.translate(256, 256); a.rotate(s.theta); a.shadowColor = 'rgba(0,0,0,0.75)'; a.shadowBlur = 24;
      a.fillStyle = 'rgba(0,0,0,0.6)'; a.fillRect(-s.W / 2 * px, -(this.D - 0.55) * px - 14, s.W * px, 14); a.restore();
    }
    const aoM = new THREE.Mesh(new THREE.PlaneGeometry(2 * (R + 1.2), 2 * (R + 1.2)), new THREE.MeshBasicMaterial({ map: this._texture(ao), transparent: true, depthWrite: false }));
    aoM.rotation.x = -Math.PI / 2; aoM.position.y = 0.008; this.scene.add(aoM);

    // walls, ceiling, wainscot
    for (let i = 0; i < 4; i++) {
      const M = new M4().makeRotationY(i * Math.PI / 2);
      this.add('wall', new THREE.PlaneGeometry(2 * H, C), new M4().makeTranslation(0, C / 2, -H).premultiply(M));
      this.box('trim', 2 * H, 0.9, 0.03, new M4().makeTranslation(0, 0.45, -H + 0.016).premultiply(M));
      this.box('brown', 2 * H, 0.06, 0.05, new M4().makeTranslation(0, 0.93, -H + 0.026).premultiply(M));
      for (let x = -H + 1.2; x < H; x += 2.4) this.box('paintDark', 0.04, C, 0.025, new M4().makeTranslation(x, C / 2, -H + 0.012).premultiply(M));
      // cable trays with conduit, pipes
      const y = C - 0.45;
      this.box('steel', 2 * H, 0.015, 0.32, new M4().makeTranslation(0, y, -H + 0.2).premultiply(M));
      for (const z of [0.05, 0.36]) this.box('steel', 2 * H, 0.08, 0.012, new M4().makeTranslation(0, y + 0.04, -H + z).premultiply(M));
      for (let k = 0; k < 5; k++) this.add('black', new THREE.CylinderGeometry(0.017, 0.017, 2 * H, 6).rotateZ(Math.PI / 2), new M4().makeTranslation(0, y + 0.028, -H + 0.09 + k * 0.055).premultiply(M));
      for (const [mat, dy, r] of [['pipeG', 0.26, 0.07], ['pipeR', 0.1, 0.045]]) {
        this.add(mat, new THREE.CylinderGeometry(r, r, 2 * H, 12).rotateZ(Math.PI / 2), new M4().makeTranslation(0, C - dy, -H + 0.55 + dy).premultiply(M));
        for (let x = -H + 0.8; x < H; x += 1.7) this.add('steel', new THREE.CylinderGeometry(r + 0.012, r + 0.012, 0.06, 12).rotateZ(Math.PI / 2), new M4().makeTranslation(x, C - dy, -H + 0.55 + dy).premultiply(M));
      }
    }
    this.add('ceil', new THREE.PlaneGeometry(2 * H, 2 * H).rotateX(Math.PI / 2).translate(0, C, 0));
    // luminaires
    const lum = [], frames = [];
    for (let x = -3; x <= 3; x += 2) for (let z = -3; z <= 3; z += 2) {
      lum.push(new THREE.PlaneGeometry(1.1, 0.55).rotateX(Math.PI / 2).translate(x * 1.15, C - 0.024, z * 1.15));
      this.box('paintDark', 1.18, 0.03, 0.63, new M4().makeTranslation(x * 1.15, C, z * 1.15));
    }
    const lc = makeCanvas(256, 128), l = lc.getContext('2d');
    l.fillStyle = '#fff6df'; l.fillRect(0, 0, 256, 128);
    l.strokeStyle = 'rgba(120,110,80,0.35)'; l.lineWidth = 2;
    for (let x = 0; x <= 256; x += 16) { l.beginPath(); l.moveTo(x, 0); l.lineTo(x, 128); l.stroke(); }
    for (let y = 0; y <= 128; y += 16) { l.beginPath(); l.moveTo(0, y); l.lineTo(256, y); l.stroke(); }
    this.lumMat = new THREE.MeshBasicMaterial({ map: this._texture(lc) });
    this.scene.add(new THREE.Mesh(mergeGeometries(lum), this.lumMat));

    // emergency lamps high on the walls
    this.emLamps = [];
    this.emMat = new THREE.MeshBasicMaterial({ color: 0x3a0805, toneMapped: false });
    const em = [];
    for (const [x, z] of [[-H + 0.08, -1.5], [H - 0.08, -1.5], [0, -H + 0.08], [0, H - 0.08]]) {
      this.box('steel', 0.3, 0.2, 0.14, new M4().makeTranslation(x, 3.6, z), 0.02);
      for (const dx of [-0.07, 0.07]) em.push(new THREE.SphereGeometry(0.055, 12, 8).translate(x + (Math.abs(x) < 1 ? dx : -Math.sign(x) * 0.08), 3.6, z + (Math.abs(x) < 1 ? -Math.sign(z) * 0.08 : dx)));
    }
    this.scene.add(new THREE.Mesh(mergeGeometries(em), this.emMat));

    // door on the right wall, towards the back
    const dm = new M4().makeRotationY(-Math.PI / 2).setPosition(H - 0.045, 0, H - 1.4);
    this.box('steel', 1.15, 2.25, 0.04, this.at(dm, 0, 1.125, 0), 0.01);
    this.box('pipeG', 1.0, 2.15, 0.05, this.at(dm, 0, 1.08, 0.01), 0.01);
    this.box('black', 0.3, 0.42, 0.01, this.at(dm, 0, 1.6, 0.038));
    this.box('chrome', 0.6, 0.05, 0.06, this.at(dm, 0, 1.02, 0.07), 0.02);
    this._sign('CONTROL ROOM\nAUTHORISED PERSONNEL ONLY', 0.9, 0.22, this.at(dm, 0, 2.42, 0), '#8c1a10', '#f4eeda');

    // operator desk, chairs, binder, phone
    const dk = new M4().makeTranslation(0, 0, -0.62);
    this.box('wood', 1.9, 0.05, 0.75, this.at(dk, 0, 0.74, 0), 0.015);
    for (const x of [-0.86, 0.86]) this.box('paintDark', 0.06, 0.72, 0.66, this.at(dk, x, 0.36, 0), 0.01);
    this.box('paintDark', 1.66, 0.45, 0.025, this.at(dk, 0, 0.48, -0.3));
    // binder, lying open
    const bm = new M4().makeRotationY(0.12).setPosition(-0.42, 0.775, -0.56);
    this.box('redp', 0.5, 0.012, 0.34, bm, 0.004);
    for (const x of [-0.118, 0.118]) this.box('paper', 0.225, 0.022, 0.31, this.at(bm, x, 0.014, 0), 0.006);
    for (const z of [-0.09, 0.09]) this.add('chrome', new THREE.TorusGeometry(0.024, 0.004, 6, 14, Math.PI), this.at(bm, 0, 0.024, z));
    this._sign('OPERATING PROCEDURES\n1. COLD SHUTDOWN TO HOT STANDBY\n2. REACTOR STARTUP\n3. TURBINE ROLL AND SYNC\n4. EMERGENCY E-0', 0.2, 0.28, new M4().makeRotationX(-Math.PI / 2).setPosition(-0.118, 0.0262, 0).premultiply(bm), '#e8e2cf', '#1c1a14', true);
    this.anchors.binder = { kind: 'prop', id: 'binder', w: 0.5, h: 0.34 };
    this._pick(new M4().makeRotationX(-Math.PI / 2).setPosition(-0.42, 0.8, -0.56), 0.5, 0.34, 0.06, { kind: 'prop', id: 'binder', label: 'PROCEDURES BINDER' });
    // red phone
    const pm = new M4().makeRotationY(-0.35).setPosition(0.55, 0.765, -0.65);
    this.box('redp', 0.2, 0.06, 0.22, this.at(pm, 0, 0.03, 0), 0.025);
    this.box('redp', 0.05, 0.04, 0.24, this.at(pm, -0.055, 0.092, 0), 0.018);
    for (const z of [-0.09, 0.09]) this.box('redp', 0.07, 0.03, 0.06, this.at(pm, -0.055, 0.07, z), 0.012);
    for (let i = 0; i < 12; i++) this.box('paper', 0.018, 0.008, 0.018, this.at(pm, 0.015 + (i % 3) * 0.027, 0.062, -0.035 + Math.floor(i / 3) * 0.028), 0.003);
    this._pick(new M4().setPosition(0.55, 0.82, -0.65), 0.24, 0.12, 0.26, { kind: 'prop', id: 'phone', label: 'PLANT PHONE' });
    // mug and papers
    this.add('paper', new THREE.CylinderGeometry(0.045, 0.04, 0.1, 16), new M4().makeTranslation(0.12, 0.815, -0.75));
    this.box('paper', 0.22, 0.004, 0.3, new M4().makeRotationY(-0.2).setPosition(0.17, 0.768, -0.48));

    for (const [x, z, ry] of [[0.02, 0.7, 0.05], [-1.55, 0.2, 0.9]]) {
      const ch = new M4().makeRotationY(ry).setPosition(x, 0, z);
      this.box('fabric', 0.52, 0.09, 0.5, this.at(ch, 0, 0.48, 0), 0.04);
      this.box('fabric', 0.48, 0.55, 0.09, new M4().makeRotationX(0.1).setPosition(0, 0.86, 0.27).premultiply(ch), 0.04);
      this.box('black', 0.06, 0.28, 0.03, this.at(ch, 0, 0.6, 0.27));
      this.add('chrome', new THREE.CylinderGeometry(0.03, 0.03, 0.34, 10), this.at(ch, 0, 0.27, 0));
      for (let k = 0; k < 5; k++) {
        const s = new M4().makeRotationY(k * Math.PI * 2 / 5).premultiply(ch);
        this.box('black', 0.05, 0.035, 0.3, this.at(s, 0, 0.09, 0.14), 0.012);
        this.add('black', new THREE.SphereGeometry(0.035, 8, 6), this.at(s, 0, 0.035, 0.28));
      }
    }
  }

  _sign(text, w, h, M, bg, fg, left) {
    const c = makeCanvas(w * 1500, h * 1500), x = c.getContext('2d');
    x.fillStyle = bg; x.fillRect(0, 0, c.width, c.height);
    const lines = text.split('\n'), fs = Math.min(c.height / (lines.length + 1), left ? c.width / 17 : c.width / 14);
    x.fillStyle = fg; x.textBaseline = 'middle'; x.textAlign = left ? 'left' : 'center';
    lines.forEach((l, i) => { x.font = `bold ${fs}px ${FONT}`; x.fillText(l, left ? c.width * 0.07 : c.width / 2, c.height / 2 + (i - (lines.length - 1) / 2) * fs * 1.25, c.width * 0.92); });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: this._texture(c), roughness: 0.7 }));
    m.applyMatrix4(M); this.scene.add(m);
  }

  _buildMimics() {
    for (const [id, side] of MIMICS) {
      if (!this.screenDefs[id]) continue;
      const def = this.screenDefs[id], a = def.w / def.h;
      const h = Math.min(1.38, 2.3 / a), w = h * a, R = this.Rin + 0.55;
      const th = side * (Math.atan(w / 2 / R) + 0.055);
      const M = new M4().makeRotationY(-th).multiply(new M4().makeRotationX(0.2)).setPosition(Math.sin(th) * R, 3.05 + h / 2, -Math.cos(th) * R);
      this.add('brown', frameGeo(w + 0.02, h + 0.02, 0.055, 0.07, 0.03, 0.012), this.at(M, 0, 0, -0.04));
      this.box('black', w + 0.08, h + 0.08, 0.05, this.at(M, 0, 0, -0.035));
      for (const x of [-w / 3, w / 3]) {
        const p = new V3(x, 0, -0.08).applyMatrix4(M);
        this.box('steel', 0.06, this.ceil - p.y, 0.05, new M4().makeRotationY(-th).setPosition(p.x, (this.ceil + p.y) / 2, p.z));
      }
      const view = this._screenView(id);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), view.mat);
      mesh.applyMatrix4(this.at(M, 0, 0, 0.0)); this.scene.add(mesh);
      view.spheres.push(new THREE.Sphere(new V3().setFromMatrixPosition(M), w * 0.6));
      const data = { kind: 'screen', id, w, h, surf: 'mimic' };
      this._pick(M, w, h, 0.02, data);
      this.anchors['mimic:' + id] = data;
    }
    // clock between the mimics
    const M = new M4().makeRotationX(0.2).setPosition(0, 3.3, -(this.Rin + 0.55));
    const c = makeCanvas(256, 256), x = c.getContext('2d');
    x.fillStyle = '#f2eee0'; x.beginPath(); x.arc(128, 128, 126, 0, 7); x.fill();
    x.fillStyle = '#111'; x.font = `bold 24px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
    for (let i = 0; i < 60; i++) { x.save(); x.translate(128, 128); x.rotate(i * Math.PI / 30); x.fillRect(-(i % 5 ? 1 : 3), -122, i % 5 ? 2 : 6, i % 5 ? 7 : 14); x.restore(); }
    for (let i = 1; i <= 12; i++) x.fillText(i, 128 + Math.sin(i * Math.PI / 6) * 90, 128 - Math.cos(i * Math.PI / 6) * 90);
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.14, 40), new THREE.MeshStandardMaterial({ map: this._texture(c), emissive: 0x222222 }));
    face.applyMatrix4(this.at(M, 0, 0, 0.012)); this.scene.add(face);
    this.add('black', lathe([[0.14, 0.014], [0.145, 0.028], [0.162, 0.022], [0.165, 0]], 40), M);
    const hand = (len, w, z) => { const g = new THREE.BoxGeometry(w, len, 0.003).translate(0, len / 2 - 0.012, 0); const m = new THREE.Mesh(g, this.mats.black); const piv = new THREE.Group(); piv.applyMatrix4(this.at(M, 0, 0, z)); piv.add(m); this.scene.add(piv); return m; };
    this.clock = [hand(0.085, 0.012, 0.017), hand(0.12, 0.008, 0.021)];
  }

  _finishStatic() {
    for (const [name, list] of Object.entries(this.buckets)) {
      const geo = mergeGeometries(list);
      list.forEach(g => g.dispose());
      const m = new THREE.Mesh(geo, this.mats[name]);
      m.receiveShadow = true;
      m.castShadow = ['paint', 'paintDark', 'wood', 'fabric', 'redp'].includes(name);
      this.scene.add(m);
    }
    this.buckets = {};
    // annunciator legends: one atlas, one mesh
    const cw = 320, ch = 160, cols = 8, rows = Math.ceil(this.legendQuads.length / cols);
    const atlas = makeCanvas(cw * cols, ch * rows), x = atlas.getContext('2d');
    x.fillStyle = '#0b0906'; x.textAlign = 'center'; x.textBaseline = 'middle';
    const geos = this.legendQuads.map((q, i) => {
      const cx = (i % cols) * cw, cy = Math.floor(i / cols) * ch;
      const fs = 38; x.font = `bold ${fs}px ${FONT}`;
      const lines = [''];
      for (const w of q.legend.split(' ')) {
        const t = (lines.at(-1) + ' ' + w).trim();
        if (x.measureText(t).width <= cw - 30 || !lines.at(-1)) lines[lines.length - 1] = t; else lines.push(w);
      }
      lines.forEach((l, k) => x.fillText(l, cx + cw / 2, cy + ch / 2 + (k - (lines.length - 1) / 2) * fs * 1.08, cw - 24));
      const g = new THREE.PlaneGeometry(q.w, q.h), uv = g.attributes.uv;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, (cx + uv.getX(k) * cw) / atlas.width, 1 - (cy + (1 - uv.getY(k)) * ch) / atlas.height);
      return g.applyMatrix4(q.m);
    });
    if (geos.length) this.scene.add(new THREE.Mesh(mergeGeometries(geos), new THREE.MeshBasicMaterial({ map: this._texture(atlas), transparent: true, depthWrite: false })));
  }

  // ----------------------------------------------------------- instances ----
  _inst(geo, mat, n, color) {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
    m.count = n; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (color !== undefined) for (let i = 0; i < n; i++) m.setColorAt(i, new Col(color));
    this.scene.add(m);
    return m;
  }

  _buildDynamic() {
    const flat = () => new THREE.MeshBasicMaterial({ toneMapped: false });
    // switch handles: skirt, pistol grip, white index
    const hg = mergeGeometries([
      tint(lathe([[0.001, 0.018], [0.02, 0.017], [0.024, 0.012], [0.027, 0]], 24), 0xc9ccd0),
      tint(new RoundedBoxGeometry(0.022, 0.05, 0.02, 2, 0.009).translate(0, 0.004, 0.026), 0xd9d5c8),
      tint(new THREE.BoxGeometry(0.004, 0.022, 0.002).translate(0, 0.015, 0.0365), 0x111111),
    ]);
    this.handleMesh = this._inst(hg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.25 }), this.handles.length);
    const kg = mergeGeometries([
      tint(lathe([[0.04, 0], [0.04, 0.006], [0.031, 0.008], [0.029, 0.034], [0.025, 0.038], [0.001, 0.038]], 24), 0x17161a),
      tint(new THREE.BoxGeometry(0.0045, 0.022, 0.002).translate(0, 0.014, 0.039), 0xf4f1e6),
    ]);
    this.knobMesh = this._inst(kg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.2 }), this.knobs.length);
    this.capMesh = this._inst(lathe([[1, 0], [1, 0.011], [0.86, 0.017], [0.001, 0.019]], 24), new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.05 }), this.caps.length, 0xffffff);
    this.needleMesh = this._inst(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xc4190c }), this.needles.length);
    this.barMesh = this._inst(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), flat(), this.bars.length, 0xff8a22);
    const dome = new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, 0.55);
    const round = this.lamps.filter(l => !l.square), square = this.lamps.filter(l => l.square);
    this.lamps = [...round, ...square];
    this.lampMesh = this._inst(dome, flat(), round.length, 0x111111);
    this.sqLampMesh = this._inst(new THREE.PlaneGeometry(2.2, 1.8).translate(0, 0, 0.6), flat(), square.length, 0x111111);
    this.nRound = round.length;
    const sq = makeCanvas(128, 96), s = sq.getContext('2d');
    s.fillStyle = '#fff'; s.fillRect(0, 0, 128, 96); s.fillStyle = '#111'; s.font = `bold 40px ${FONT}`; s.textAlign = 'center'; s.textBaseline = 'middle'; s.fillText('AUTO', 64, 50);
    this.sqLampMesh.material.map = this._texture(sq);
    this.lamps.forEach((l, i) => {
      const mesh = i < this.nRound ? this.lampMesh : this.sqLampMesh;
      mesh.setMatrixAt(i < this.nRound ? i : i - this.nRound, l.m.clone().scale(new V3(l.r, l.r, l.r)));
    });
    const hc = makeCanvas(64, 64), h = hc.getContext('2d'), g = h.createRadialGradient(32, 32, 4, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,0.55)'); g.addColorStop(0.45, 'rgba(255,255,255,0.14)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    h.fillStyle = g; h.fillRect(0, 0, 64, 64);
    this.haloMesh = this._inst(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this._texture(hc), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }), this.nRound, 0x000000);
    this.lamps.slice(0, this.nRound).forEach((l, i) => this.haloMesh.setMatrixAt(i, this.at(l.m, 0, 0, 0.004).scale(new V3(l.r * 5, l.r * 5, 1))));

    // 7-segment digits: 7 segments + decimal point each
    this.segMesh = this._inst(new THREE.PlaneGeometry(1, 1), flat(), this.digits.length * 8, 0x000000);
    this.digits.forEach(({ d, i }, n) => {
      const h = d.h, w = h * 0.52, pitch = h * 0.76, th = h * 0.11;
      const x0 = (i - (d.n - 1) / 2) * pitch;
      [...'abcdefg'].forEach((k, j) => {
        const [px, py, horiz] = SEG_POS[k];
        const slant = py * h / 2 * 0.08;
        const M = this.at(d.m, x0 + px * w + slant, py * h / 2, 0).scale(new V3(horiz ? w - th * 0.6 : th, horiz ? th : h / 2 - th * 0.5, 1));
        this.segMesh.setMatrixAt(n * 8 + j, M);
      });
      this.segMesh.setMatrixAt(n * 8 + 7, this.at(d.m, x0 + w * 0.78, -h / 2, 0).scale(new V3(th, th, 1)));
    });
    for (const r of this.readouts) this._setDigits(r.d, ' '.repeat(r.d.n));

    this.tileMesh = this._inst(new THREE.BoxGeometry(1, 1, 1), flat(), this.tiles.length, 0x777265);
    this.tiles.forEach((t, i) => this.tileMesh.setMatrixAt(i, t.m.clone().scale(new V3(t.w - 0.014, t.h - 0.014, 0.012))));
  }

  _setDigits(d, str, dp = -1) {
    const key = str + '|' + dp;
    if (d.text === key) return;
    d.text = key;
    for (let i = 0; i < d.n; i++) {
      const on = SEG[str[i]] ?? '', base = (d.start + i) * 8;
      [...'abcdefg'].forEach((k, j) => this.segMesh.setColorAt(base + j, on.includes(k) ? SEG_ON : SEG_OFF));
      this.segMesh.setColorAt(base + 7, i === dp ? SEG_ON : SEG_OFF);
    }
    this.segMesh.instanceColor.needsUpdate = true;
  }

  _showNumber(r, x) {
    const n = r.d.n;
    if (x === undefined) return this._setDigits(r.d, '-'.repeat(n));
    if (!Number.isFinite(x) || (r.id === 'period' && Math.abs(x) >= 999)) return this._setDigits(r.d, ((x < 0 ? '-' : '') + 'InF').padStart(n));
    let dec = r.dec, s = x.toFixed(dec);
    while (s.replace('.', '').length > n && dec > 0) s = x.toFixed(--dec);
    let digits = s.replace('.', '');
    if (digits.length > n) digits = 'E'.repeat(n);
    digits = digits.padStart(n);
    this._setDigits(r.d, digits, dec ? n - 1 - dec : -1);
  }

  _buildLights() {
    const s = this.scene;
    this.hemi = new THREE.HemisphereLight(0xfff4dc, 0x4a3f2e, 0.75); s.add(this.hemi);
    const d = this.sun = new THREE.DirectionalLight(0xfff1d6, 1.15);
    d.position.set(1.2, 7, 1.8); d.target.position.set(0, 0, -0.8); d.castShadow = true;
    const c = d.shadow.camera, e = this.D + 1;
    c.left = -e; c.right = e; c.top = e; c.bottom = -e; c.near = 1; c.far = 14;
    d.shadow.mapSize.set(2048, 2048); d.shadow.bias = -0.0004; d.shadow.normalBias = 0.02; d.shadow.radius = 3;
    s.add(d, d.target);
    this.fill = new THREE.PointLight(0xffe9c0, 5, 12, 1.6); this.fill.position.set(0, 3.4, -0.6); s.add(this.fill);
    this.red = new THREE.PointLight(0xff2a14, 0, 16, 1.4); this.red.position.set(0, 3.7, -0.3); s.add(this.red);
    this.lit = null;
  }

  _applyLighting(on) {
    this.lit = on;
    this.hemi.intensity = on ? 0.75 : 0.035;
    this.sun.intensity = on ? 1.15 : 0.0;
    this.fill.intensity = on ? 5 : 0.0;
    this.red.intensity = on ? 0 : 5.5;
    this.scene.environmentIntensity = on ? 0.32 : 0.025;
    this.lumMat.color.setScalar(on ? 1.0 : 0.035);
    this.emMat.color.setHex(on ? 0x3a0805 : 0xff3018);
    this.mats.ceil.emissiveIntensity = on ? 1 : 0.02;
    for (const m of this.panelMats) m.emissiveIntensity = on ? 0.05 : 0.035;
    this.renderer.shadowMap.needsUpdate = true;
  }

  // ----------------------------------------------------------- update -------
  update(dtReal) {
    const dt = Math.min(dtReal, 0.1), sim = this.sim, tags = sim.tags;
    this.time += dt;
    const lit = (tags.lights ?? 1) >= 0.5;
    if (lit !== this.lit) this._applyLighting(lit);
    this.held?.tick?.(dt);
    this._move(dt);
    this._animate(dt);
    this._drawScreens();
    if (this.pointerDirty) { this.pointerDirty = false; this._hoverAt(this.mouse); }
    this._hoverText();
    if (this.hl) {
      this.hlOutline.visible = (this.time * 3 % 1) < 0.65;
    }
    const mins = (sim.time / 60) + 8 * 60;
    this.clock[0].rotation.z = -(mins / 720) * Math.PI * 2;
    this.clock[1].rotation.z = -(mins / 60 % 1) * Math.PI * 2;
    this.renderer.render(this.scene, this.camera);
  }

  _animate(dt) {
    const sim = this.sim, tags = sim.tags, ctl = sim.ctl, t = this.time;
    const M = this._m ||= new M4(), Q = this._q ||= new M4();
    const fast = (t * 4 % 1) < 0.5, slow = (t * 1 % 1) < 0.5, k = 1 - Math.exp(-dt * 18);

    this.handles.forEach((h, i) => {
      const target = h.angles[ctl[h.id] ?? 0] * Math.PI / 180;
      h.a += (target - h.a) * k;
      this.handleMesh.setMatrixAt(i, M.multiplyMatrices(h.m, Q.makeRotationZ(-h.a)));
    });
    this.knobs.forEach((n, i) => {
      const f = clamp(((ctl[n.id] ?? n.min) - n.min) / (n.max - n.min), 0, 1);
      this.knobMesh.setMatrixAt(i, M.multiplyMatrices(n.m, Q.makeRotationZ(-(-135 + 270 * f) * Math.PI / 180)));
    });
    this.caps.forEach((c, i) => {
      const down = ctl[c.id] || this.held?.id === c.id ? 1 : 0;
      c.down += (down - c.down) * Math.min(1, dt * 30);
      M.copy(c.m).multiply(Q.makeTranslation(0, 0, -0.008 * c.down)).multiply(Q.makeScale(c.r, c.r, 1));
      this.capMesh.setMatrixAt(i, M);
      this.capMesh.setColorAt(i, (this._c ||= new Col()).copy(c.base).multiplyScalar(1 + c.down * 1.2));
    });
    // needles: damped second-order movement
    const w = 14, z = 0.72, n = Math.max(1, Math.ceil(dt / 0.02)), h = dt / n;
    this.needles.forEach((nd, i) => {
      let target = frac(nd.m, tags[nd.tag] ?? nd.m.min);
      if (Number.isNaN(target)) target = 0;
      if (nd.x === null) nd.x = target;
      for (let s = 0; s < n; s++) { nd.vel += (w * w * (target - nd.x) - 2 * z * w * nd.vel) * h; nd.x += nd.vel * h; }
      const x = clamp(nd.x, -0.03, 1.03);
      if (nd.style === 'v') M.copy(nd.frame).multiply(Q.makeTranslation(0.012, x * nd.L, 0)).multiply(Q.makeScale(0.04, 0.0036, 0.002));
      else if (nd.style === 'h') M.copy(nd.frame).multiply(Q.makeTranslation(x * nd.L, 0, 0)).multiply(Q.makeScale(0.0036, 0.042, 0.002));
      else M.copy(nd.frame).multiply(Q.makeRotationZ(-DIAL_A(x))).multiply(Q.makeTranslation(0, nd.L / 2 - 0.008, 0)).multiply(Q.makeScale(0.0038, nd.L + 0.016, 0.002));
      this.needleMesh.setMatrixAt(i, M);
    });
    this.bars.forEach((b, i) => {
      const f = clamp((tags[b.id + '.out'] ?? 0) / 100, 0, 1);
      this.barMesh.setMatrixAt(i, M.copy(b.base).multiply(Q.makeScale(b.w, Math.max(0.001, f * b.len), 1)));
    });
    // lamps
    const c = this._lc ||= new Col();
    this.lamps.forEach((l, i) => {
      let on = 0;
      if (l.type === 'g' || l.type === 'r') {
        const st = tags[l.id + '.st'] ?? ((sim.ctl[l.id] ?? 0) > 0 ? 1 : 0);
        if (st === 3) c.setRGB(1, 0.55, 0.02).multiplyScalar(fast ? 1 : 0.15), on = fast ? 1 : 0;
        else {
          on = l.type === 'r' ? st === 1 : st === 0;
          const dim = st === 2 ? 0.28 : on ? 1 : 0.055;
          if (l.type === 'r') c.setRGB(1, 0.05, 0.02); else c.setRGB(0.03, 0.95, 0.2);
          c.multiplyScalar(dim);
          if (st === 2) on = 0.3;
        }
      } else if (l.type === 'auto') {
        on = ctl[l.id + '.auto'] ? 1 : 0;
        c.setRGB(0.55, 0.9, 0.55); if (!on) c.setRGB(0.95, 0.62, 0.18);
        c.multiplyScalar(0.8); on = 0;
      } else {
        on = (tags[l.id] ?? 0) > 0.5 ? 1 : 0;
        if (/trip|si\.on/.test(l.id)) c.setRGB(1, 0.07, 0.03); else if (l.id === 'rtb' || l.id === 'gen.bk') c.setRGB(1, 0.1, 0.04); else c.setRGB(1, 0.75, 0.3);
        if (!on) c.multiplyScalar(0.07);
      }
      if (i < this.nRound) {
        this.lampMesh.setColorAt(i, c);
        this.haloMesh.setColorAt(i, c.multiplyScalar(on * (this.lit ? 0.45 : 0.8)));
      } else this.sqLampMesh.setColorAt(i - this.nRound, c);
    });
    // readouts
    for (const r of this.readouts) {
      if (r.kind === 'tag') this._showNumber(r, tags[r.id]);
      else if (r.kind === 'ma') this._showNumber(r, ctl[r.id + '.auto'] ? tags[r.id + '.out'] : ctl[r.id]);
      else this._showNumber(r, ctl[r.id]);
    }
    // annunciators
    this.tiles.forEach((a, i) => {
      const st = sim.alarms[a.id] || 0;
      const on = st === 2 || (st === 1 && fast) || (st === 3 && slow);
      if (on) a.pri === 1 ? c.setRGB(1, 0.11, 0.05) : c.setRGB(1, 0.72, 0.16);
      else a.pri === 1 ? c.setRGB(0.27, 0.13, 0.11) : c.setRGB(0.36, 0.33, 0.25);
      if (!this.lit && !on) c.multiplyScalar(0.25);
      this.tileMesh.setColorAt(i, c);
    });
    for (const m of [this.handleMesh, this.knobMesh, this.capMesh, this.needleMesh, this.barMesh]) m.instanceMatrix.needsUpdate = true;
    for (const m of [this.capMesh, this.lampMesh, this.sqLampMesh, this.haloMesh, this.tileMesh]) if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  _drawScreens() {
    const f = this._frustum ||= new THREE.Frustum();
    this.camera.updateMatrixWorld();
    f.setFromProjectionMatrix((this._pv ||= new M4()).multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
    let budget = 2;
    const due = this.screenViews.filter(v => v.due <= this.time && v.spheres.some(s => f.intersectsSphere(s))).sort((a, b) => a.due - b.due);
    for (const v of due) {
      if (!budget--) break;
      this._drawScreen(v);
      v.due = this.time + 1 / (v.def.hz || 5);
    }
  }

  // ----------------------------------------------------------- camera -------
  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.size = [w, h];
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _blocked(p) {
    const r = Math.hypot(p.x, p.z), a = Math.atan2(p.x, -p.z), H = this.halfRoom - 0.3;
    if (Math.abs(p.x) > H || Math.abs(p.z) > H) return true;
    let t = a; if (t > this.a1) t -= Math.PI * 2; // a0 may lie below -PI
    if (t < this.a0) t += Math.PI * 2;
    if (t >= this.a0 - 0.03 && t <= this.a1 + 0.03 && r > this.Rin - 0.3 && r < this.D + 0.4) return true;
    if (Math.abs(p.x) < 1.15 && p.z > -1.15 && p.z < -0.1) return true; // desk
    return false;
  }

  _move(dt) {
    const cam = this.camera;
    if (this.glide) {
      const g = this.glide;
      g.t = Math.min(1, g.t + dt / g.dur);
      const e = g.t * g.t * (3 - 2 * g.t);
      cam.position.lerpVectors(g.p0, g.p1, e);
      this.yaw = g.y0 + g.dy * e; this.pitch = g.p0p + (g.p1p - g.p0p) * e; this.fov = g.f0 + (g.f1 - g.f0) * e;
      if (g.t >= 1) this.glide = null;
    }
    const k = this.keys;
    const fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const side = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    if (fwd || side) {
      this.glide = null;
      const sp = 1.7 * dt / Math.hypot(fwd, side), s = Math.sin(this.yaw), c = Math.cos(this.yaw);
      const dx = (-s * fwd + c * side) * sp, dz = (-c * fwd - s * side) * sp;
      const was = this._blocked(cam.position);
      for (const [ax, d] of [['x', dx], ['z', dz]]) {
        const p = cam.position.clone(); p[ax] += d;
        if (was || !this._blocked(p)) cam.position.copy(p);
      }
      cam.position.y += (1.65 - cam.position.y) * Math.min(1, dt * 5);
    }
    cam.rotation.set(this.pitch, this.yaw, 0);
    if (Math.abs(cam.fov - this.fov) > 0.01) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
  }

  _glideTo(pos, target, fov, dur = 0.7) {
    const d = target.clone().sub(pos);
    const yaw = Math.atan2(-d.x, -d.z), pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
    let dy = (yaw - this.yaw) % (Math.PI * 2);
    if (dy > Math.PI) dy -= Math.PI * 2; if (dy < -Math.PI) dy += Math.PI * 2;
    this.glide = { t: 0, dur, p0: this.camera.position.clone(), p1: pos, y0: this.yaw, dy, p0p: this.pitch, p1p: pitch, f0: this.fov, f1: fov };
  }

  goSeat() {
    const s = this.seat;
    const t = new V3(-Math.sin(s.yaw), Math.tan(s.pitch), -Math.cos(s.yaw)).add(s.pos);
    this._glideTo(s.pos.clone(), t, s.fov);
  }

  _fit(w, h, fov) {
    const t = Math.tan(fov * Math.PI / 360);
    return Math.max(h / 2 / t, w / 2 / (t * this.camera.aspect));
  }

  focus(id) {
    const a = this.anchors[id];
    if (!a) return false;
    if (a.panel) {
      // asking for the panel you are already facing leans over its benchboard
      if (this.focused === id && !this.glide?.p0.equals(this.camera.position) && this.camera.position.distanceTo(this.focusPos) < 0.02) {
        const s = a.sec, pos = new V3(0, 2.2, 1.28).applyMatrix4(s.matrix), tgt = new V3(0, 1.03, 0.36).applyMatrix4(s.matrix);
        const f = 2 * Math.atan(s.W * 0.53 / pos.distanceTo(tgt) / this.camera.aspect) * 180 / Math.PI;
        this.focused = null;
        this._glideTo(pos, tgt, clamp(f, 40, 72));
        return true;
      }
      const s = a.sec, fov = 55;
      const d = clamp(this._fit(s.W * 1.02, 2.4, fov) + 0.25, 1.4, this.D - 0.1);
      const pos = new V3(0, 2.15, d).applyMatrix4(s.matrix), tgt = new V3(0, 1.87, 0.15).applyMatrix4(s.matrix);
      this.focused = id; this.focusPos = pos;
      this._glideTo(pos, tgt, fov);
      return true;
    }
    this.focused = null;
    const c = new V3().setFromMatrixPosition(a.frame || new M4());
    if (a.kind === 'prop') { this._glideTo(new V3(-0.42, 1.35, -0.2), new V3(-0.42, 0.78, -0.56), 45); return true; }
    const n = new V3().setFromMatrixColumn(a.frame, 2);
    const fov = 45, big = a.kind === 'screen';
    let pos;
    if (a.surf === 'mimic') {
      pos = c.clone().addScaledVector(n, this._fit(a.w * 1.15, a.h * 1.2, fov)); pos.y = Math.max(1.4, pos.y);
    } else {
      const d = big ? this._fit(a.w * 1.2, a.h * 1.25, fov) : Math.max(0.55, this._fit(a.w * 2.6, a.h * 1.7, fov));
      const dir = n.clone();
      if (a.surf === 'bench') dir.add(new V3(0, 0, 0.18).applyMatrix4(new M4().extractRotation(a.sec.matrix))).normalize();
      pos = c.clone().addScaledVector(dir, d);
    }
    this._glideTo(pos, c, fov);
    return true;
  }

  highlight(id) {
    const a = id && this.anchors[id];
    this.hl = a || null;
    this.hlOutline.visible = !!a;
    if (!a) return;
    if (a.panel) {
      const s = a.sec;
      this.hlOutline.matrix.makeTranslation(0, 1.5, 0.32).premultiply(s.matrix).scale(new V3(s.W, 2.95, 0.86));
    } else {
      const p = this.picks.find(p => p.userData === a);
      if (p) this.hlOutline.matrix.copy(p.matrix);
    }
    this.hlOutline.matrixWorldNeedsUpdate = true;
  }

  _makeOutline(color) {
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color, toneMapped: false }));
    l.matrixAutoUpdate = false; l.visible = false; this.scene.add(l);
    return l;
  }

  // ----------------------------------------------------------- input --------
  _ray(x, y) {
    const r = this.canvas.getBoundingClientRect();
    const rc = this._rc ||= new THREE.Raycaster();
    this.camera.updateMatrixWorld();
    rc.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, -(y - r.top) / r.height * 2 + 1), this.camera);
    const hit = rc.intersectObjects(this.picks, false)[0];
    if (!hit) return null;
    const data = hit.object.userData;
    const local = hit.point.clone().applyMatrix4(new M4().copy(data.frame).invert());
    return { data, pick: hit.object, local };
  }

  _hoverAt(m) {
    const h = m ? this._ray(m.x, m.y) : null;
    this.hover = h;
    this.outline.visible = !!h && h.data.kind !== 'screen';
    if (h) { this.outline.matrix.copy(h.pick.matrix); this.outline.matrixWorldNeedsUpdate = true; }
    this.canvas.style.cursor = !h ? 'grab' : h.data.kind === 'ctl' || h.data.kind === 'prop' ? 'pointer' : 'zoom-in';
  }

  describe(d) {
    const sim = this.sim;
    if (d.kind === 'ctl') {
      const c = CONTROLS[d.id];
      let text = '';
      if (c.type === 'sw' || c.type === 'spring') {
        const st = sim.tags[d.id + '.st'];
        text = c.range[sim.ctl[d.id]] ?? '';
        if (st !== undefined) text += ' · ' + ['stopped / closed', 'running / open', 'in transit', 'FAULT / TRIPPED'][st];
        if (text.startsWith('AUTO') && (st === 0 || st === 1)) text += st ? ', the plant is keeping it on' : ', waiting until it is needed';
        const why = sim.holding?.(d.id); if (why) text += ' · HELD: ' + why;
      } else if (c.type === 'knob') text = `${(+sim.ctl[d.id]).toFixed(c.range[1] - c.range[0] <= 20 ? 2 : 0)} ${c.range[2]}`;
      else if (c.type === 'ma') text = `${sim.ctl[d.id + '.auto'] ? 'AUTO' : 'MANUAL'} · demand ${Math.round(sim.ctl[d.id])}% · output ${Math.round(sim.tags[d.id + '.out'] ?? 0)}%`;
      else text = 'press';
      return { id: d.id, label: c.label, text, help: helpFor('ctl', d.id) };
    }
    if (d.kind === 'meter') {
      const m = METERS[d.id], v = sim.tags[d.id];
      const text = m.style === 'lamp' ? (v > 0.5 ? 'ON' : 'off') : v === undefined ? '—' : `${!Number.isFinite(v) ? '∞' : Math.abs(v) >= 1e5 || (v && Math.abs(v) < 0.01) ? v.toExponential(2) : v.toFixed(Math.abs(v) < 100 ? 2 : 0)} ${m.unit}`;
      const band = m.style === 'lamp' || (m.lo === undefined && m.hi === undefined) ? '' : ` Normal: ${m.lo === undefined ? 'below ' + m.hi : m.lo + ' to ' + m.hi} ${m.unit}.`;
      return { id: d.id, label: m.label, text, help: helpFor('meter', d.id) + band };
    }
    if (d.kind === 'alarm') return { id: d.id, label: d.legend, text: ['clear', 'NEW', 'acknowledged', 'cleared, reset needed'][sim.alarms[d.id] || 0], help: (sim.alarms[d.id] ? '' : 'When lit: ') + helpFor('alarm', d.id) };
    if (d.kind === 'screen') return { id: d.id, label: this.screenDefs[d.id]?.title || d.id, text: 'double-click to zoom', help: helpFor('screen', d.id) };
    return { id: d.id, label: d.label, text: '' };
  }

  _hoverText() {
    if (!this.onHover) return;
    const info = this.hover ? this.describe(this.hover.data) : null;
    const key = info ? info.id + info.text + this.mouse?.x + ',' + this.mouse?.y : '';
    if (key !== this._hoverKey) { this._hoverKey = key; this.onHover(info, this.mouse); }
  }

  _click(sound) { this.audio?.click?.(sound); }

  _adjust(id, delta) {
    const c = CONTROLS[id];
    if (c.type === 'knob') {
      const [min, max] = c.range, step = max - min <= 20 ? 0.05 : max - min <= 200 ? 1 : 10;
      const v = clamp(Math.round((this.sim.ctl[id] + delta * step) / step) * step, min, max);
      if (v !== this.sim.ctl[id]) { this.sim.set(id, +v.toFixed(3)); this._click('knob'); }
    } else if (c.type === 'ma') {
      if (this.sim.ctl[id + '.auto']) return;
      this.sim.set(id, clamp(this.sim.ctl[id] + delta, 0, 100));
    }
  }

  // Press on a control. Returns a "held" record when release matters.
  _press(hit, button) {
    const d = hit.data, id = d.id;
    if (d.kind !== 'ctl') return null;
    const c = CONTROLS[id], sim = this.sim;
    if (c.type === 'pb') { sim.press(id); this._click('button'); return { id, release: () => sim.set(id, 0) }; }
    const dir = button === 2 || hit.local.x >= 0 ? 1 : -1;
    if (c.type === 'spring') {
      const v = clamp(c.def + dir, 0, c.range.length - 1);
      const snd = id === 'ROD_MOVE' ? 'rod' : 'switch';
      sim.set(id, v); this._click(snd);
      return { release: () => { sim.set(id, c.def); this._click(snd); } };
    }
    if (c.type === 'ma') {
      const zone = d.zones.find(z => Math.abs(hit.local.x - z.x) < 0.033 && Math.abs(hit.local.y - z.y) < 0.03)?.z;
      if (zone === 'auto') { sim.set(id + '.auto', sim.ctl[id + '.auto'] ? 0 : 1); this._click('button'); return { release() {} }; }
      if (zone) {
        const s = zone === 'up' ? 1 : -1;
        this._adjust(id, s); this._click('button');
        let t = -0.35;
        return { release() {}, tick: dt => { t += dt; while (t > 0.07) { t -= 0.07; this._adjust(id, s); } } };
      }
    }
    return null;
  }

  _bindInput() {
    const el = this.canvas, P = this.pointers;
    el.style.touchAction = 'none';
    el.addEventListener('contextmenu', e => e.preventDefault());
    el.addEventListener('pointerdown', e => {
      el.setPointerCapture?.(e.pointerId);
      const hit = this._ray(e.clientX, e.clientY);
      const p = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, hit, button: e.button, moved: false, touch: e.pointerType === 'touch' };
      P.set(e.pointerId, p);
      if (P.size === 2) { this._release(); for (const q of P.values()) q.moved = true; return; }
      const type = hit?.data.kind === 'ctl' && CONTROLS[hit.data.id].type;
      if (e.button === 0 && (type === 'pb' || type === 'spring' || type === 'ma')) {
        const h = this._press(hit, 0);
        if (h) { this.held = h; p.acted = true; }
      }
    });
    el.addEventListener('pointermove', e => {
      const p = P.get(e.pointerId);
      if (e.pointerType !== 'touch') { this.mouse = { x: e.clientX, y: e.clientY }; this.pointerDirty = true; }
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (P.size === 2) {
        const [a, b] = [...P.values()];
        const d0 = Math.hypot(a.x - b.x, a.y - b.y);
        p.x = e.clientX; p.y = e.clientY;
        const d1 = Math.hypot(a.x - b.x, a.y - b.y);
        if (d1 > 1) this.fov = clamp(this.fov * d0 / d1, 14, 75);
        return;
      }
      p.x = e.clientX; p.y = e.clientY;
      if (!p.moved && Math.hypot(p.x - p.x0, p.y - p.y0) > (p.touch ? 10 : 5)) p.moved = true;
      if (!p.moved || p.acted) return;
      const d = p.hit?.data, type = d?.kind === 'ctl' && CONTROLS[d.id].type;
      if (p.button === 0 && (type === 'knob' || type === 'ma')) {
        p.acc = (p.acc || 0) - dy / 3;
        const n = Math.trunc(p.acc);
        if (n) { this._adjust(d.id, n); p.acc -= n; }
        return;
      }
      this.glide = null;
      const k = this.fov * Math.PI / 180 / this.size[1];
      this.yaw += dx * k * 1.15;
      this.pitch = clamp(this.pitch + dy * k * 1.15, -1.35, 1.35);
    });
    const up = e => {
      const p = P.get(e.pointerId);
      if (!p) return;
      P.delete(e.pointerId);
      this._release();
      if (e.type === 'pointercancel' || p.moved || p.acted || !p.hit) return;
      const d = p.hit.data;
      if (p.touch && d.kind !== 'prop') { // no hover on a touch screen: a tap shows the same explanation for a while
        const at = { x: e.clientX, y: e.clientY }; clearTimeout(this._tipTimer);
        setTimeout(() => this.onHover?.(this.describe(d), at), 60); this._tipTimer = setTimeout(() => this.onHover?.(null), 7000);
      }
      if (d.kind === 'ctl') {
        const c = CONTROLS[d.id];
        if (c.type === 'sw') {
          const dir = p.button === 2 || p.hit.local.x >= 0 ? 1 : -1;
          const cur = this.sim.ctl[d.id], v = c.range.length === 2 ? 1 - cur : clamp(cur + dir, 0, c.range.length - 1); // two positions: any click flips it
          if (v !== this.sim.ctl[d.id]) { this.sim.set(d.id, v); this._click(/^(BK_|MSIV|RCP\d)/.test(d.id) ? 'breaker' : 'switch'); }
        } else if (p.button === 2 && (c.type === 'pb' || c.type === 'spring')) {
          const h = this._press(p.hit, 2);
          if (h) setTimeout(h.release, 200);
        }
      } else if (d.kind === 'prop') this.onProp?.(d.id);
      else if (p.touch) {
        const now = performance.now();
        if (this._tap && this._tap.d === d && now - this._tap.t < 400) this.focus(this._anchorId(d));
        this._tap = { d, t: now };
      }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', () => { this.mouse = null; this.pointerDirty = true; });
    el.addEventListener('dblclick', e => {
      const h = this._ray(e.clientX, e.clientY);
      if (h && h.data.kind !== 'ctl') this.focus(this._anchorId(h.data));
    });
    el.addEventListener('wheel', e => {
      e.preventDefault();
      const h = this._ray(e.clientX, e.clientY);
      const type = h?.data.kind === 'ctl' && CONTROLS[h.data.id].type;
      const s = Math.sign(e.deltaY);
      if ((type === 'knob' || (type === 'ma' && !this.sim.ctl[h.data.id + '.auto'])) && !e.ctrlKey) this._adjust(h.data.id, -s * (e.shiftKey ? 5 : 1));
      else { this.glide = null; this.fov = clamp(this.fov * Math.exp(s * 0.09), 14, 75); this.pointerDirty = true; }
    }, { passive: false });
    window.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      const n = /^(?:Digit|Numpad)([0-7])$/.exec(e.code)?.[1];
      if (e.code === 'Escape' || n === '0') this.goSeat();
      else if (n) this.focus(this.sections[n - 1].id);
      else {
        this.keys.add(e.code);
        if (e.code.startsWith('Arrow')) e.preventDefault();
      }
    });
    window.addEventListener('keyup', e => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this._release(); P.clear(); });
    window.addEventListener('resize', () => this.resize());
  }

  _release() { if (this.held) { const h = this.held; this.held = null; h.release(); } }

  _anchorId(d) {
    return Object.keys(this.anchors).find(k => this.anchors[k] === d);
  }
}

function screwDot(sh, u, v) {
  sh.circle(u, v, 0.0055, '#8d8a80', '#4a4234', 0.001);
  sh.line(u - 0.004, v - 0.002, u + 0.004, v + 0.002, '#3c372c', 0.0012);
}
function quadsGeo(quads) {
  const pos = [], uv = [];
  for (const [a, b, c, d] of quads) {
    for (const p of [a, b, c, a, c, d]) pos.push(p.x, p.y, p.z);
    uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}
