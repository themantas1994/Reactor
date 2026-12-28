// Stand-in for the plant model (?mock): moving values for every catalog tag, random alarms,
// working switches. Also provides placeholder screens for when displays.js is absent.
import { CONTROLS, METERS, ALARMS, defaultCtl } from '../sim/catalog.js';

export class MockSim {
  constructor() {
    this.ctl = defaultCtl(); this.tags = {}; this.alarms = {}; this.time = 0; this.speed = 1; this.log = []; this.faults = {};
    this._next = 2;
    this.allAlarms = Object.values(ALARMS).flat();
    for (const [id] of this.allAlarms) this.alarms[id] = 0;
    // a few standing alarms so every state is visible from the start
    ['A_TT', 'A_VAC', 'A_FLOW'].forEach(id => { this.alarms[id] = 2; });
    this.alarms.A_TRIP = 1; this.alarms.A_CW = 3;
    this.step(0);
    for (const id in CONTROLS) if (CONTROLS[id].type === 'ma') this.tags[id + '.out'] = 20 + (id.length * 13) % 60;
  }

  set(id, v) { this.ctl[id] = v; if (CONTROLS[id]) this._log(`${CONTROLS[id].label} -> ${CONTROLS[id].range?.[v] ?? v}`); this._states(); }

act(name, id, v) { if (name === 'fault') this.faults[id] = v; }
  press(id) {
    this.ctl[id] = 1;
    this._log(CONTROLS[id].label + ' pressed');
    const a = this.alarms;
    for (const k in a) {
      if (id === 'ALM_ACK' && a[k] === 1) a[k] = 2;
      if (id === 'ALM_RESET' && a[k] === 3) a[k] = 0;
    }
  }

  _log(msg) { this.log.push({ t: this.time, msg, pri: 0 }); if (this.log.length > 200) this.log.shift(); }

  _states() {
    for (const id in CONTROLS) {
      const c = CONTROLS[id];
      if (c.type !== 'sw' && c.type !== 'spring') continue;
      const v = this.ctl[id], r = c.range;
      let st = v > 0 ? 1 : 0;
      if (r[0] === 'STOP') st = v === 2 || (v === 1 && id.charCodeAt(id.length - 1) % 2) ? 1 : 0;
      if (r.length === 3 && r[0] === 'CLOSE') st = v === 2 ? 1 : 0;
      this.tags[id + '.st'] = st;
    }
  }

  step(dt) {
    this.time += dt;
    const t = this.time, T = this.tags;
    let i = 0;
    for (const tag in METERS) {
      const m = METERS[tag];
      i++;
      const s = 0.5 + 0.28 * Math.sin(t * (0.08 + (i % 7) * 0.02) + i * 2.4) + 0.03 * Math.sin(t * 1.7 + i);
      if (m.style === 'lamp') T[tag] = Math.sin(t * 0.1 + i * 1.7) > 0 ? 1 : 0;
      else if (m.log) T[tag] = m.min * (m.max / m.min) ** s;
      else if (m.lo !== undefined || m.hi !== undefined) {
        const lo = m.lo ?? m.min, hi = m.hi ?? m.max;
        T[tag] = (lo + hi) / 2 + (hi - lo) * (s - 0.5);
      } else T[tag] = m.min + (m.max - m.min) * s;
    }
    T['grid.kv'] = 345; T.lights = this.dark ? 0 : 1;
    for (const id in CONTROLS) if (CONTROLS[id].type === 'ma') {
      const goal = this.ctl[id + '.auto'] ? 50 + 30 * Math.sin(t * 0.1 + id.length) : this.ctl[id];
      const cur = T[id + '.out'] ?? goal;
      T[id + '.out'] = cur + (goal - cur) * Math.min(1, dt * 0.8);
    }
    this._states();
    if (t > this._next) {
      this._next = t + 3 + Math.random() * 4;
      const [id, legend, pri] = this.allAlarms[Math.floor(Math.random() * this.allAlarms.length)];
      const s = this.alarms[id];
      this.alarms[id] = s === 0 ? 1 : 3;
      if (s === 0) this.log.push({ t, msg: legend, pri });
    }
  }
  save() { return { ctl: this.ctl }; }
  load(o) { Object.assign(this.ctl, o.ctl); }
}

const TITLES = {
  primary: 'REACTOR COOLANT SYSTEM', secondary: 'STEAM AND FEEDWATER', cooling: 'COOLING WATER', core: 'CORE MONITOR', rodpos: 'ROD POSITION',
  trends: 'TRENDS', nis: 'NUCLEAR INSTRUMENTS', elec: 'ELECTRICAL ONE-LINE', pzr: 'PRESSURIZER', safety: 'CRITICAL SAFETY FUNCTIONS', turbine: 'TURBINE GENERATOR', log: 'EVENT LOG',
};
function frame(ctx, w, h, title) {
  ctx.fillStyle = '#eef0ea'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#10217a'; ctx.fillRect(0, 0, w, h * 0.09);
  ctx.fillStyle = '#fff'; ctx.font = `bold ${h * 0.05}px sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.fillText(title, w * 0.02, h * 0.047);
  ctx.textAlign = 'right'; ctx.fillText('SIMULATED', w * 0.98, h * 0.047); ctx.textAlign = 'left';
}
export const MOCK_SCREENS = {};
for (const [id, title] of Object.entries(TITLES)) {
  const wide = id === 'primary' || id === 'secondary';
  MOCK_SCREENS[id] = {
    title, w: wide ? 1024 : 640, h: wide ? 640 : 480,
    draw(ctx, sim) {
      const w = this.w, h = this.h;
      frame(ctx, w, h, title);
      const tags = Object.keys(sim.tags).filter(k => METERS[k]);
      const off = id.length * 7 + id.charCodeAt(0);
      ctx.font = `${h * 0.04}px monospace`;
      if (id === 'log') {
        ctx.fillStyle = '#111';
        sim.log.slice(-12).forEach((l, i) => ctx.fillText(`${l.t.toFixed(0).padStart(5)}  ${l.msg}`, 16, h * (0.16 + i * 0.065), w - 32));
        return;
      }
      for (let i = 0; i < 6; i++) {
        const tag = tags[(off + i * 5) % tags.length], m = METERS[tag], v = sim.tags[tag];
        const x = (i % 2) * w / 2 + 20, y = h * (0.17 + Math.floor(i / 2) * 0.26);
        ctx.fillStyle = '#333'; ctx.fillText(m.label, x, y);
        ctx.fillStyle = '#10217a'; ctx.fillText(`${(+v).toPrecision(4)} ${m.unit}`, x, y + h * 0.07);
        ctx.strokeStyle = '#888'; ctx.strokeRect(x, y + h * 0.11, w / 2 - 44, h * 0.04);
        const f = m.log ? 0.5 : (v - m.min) / (m.max - m.min);
        ctx.fillStyle = '#2e8b57'; ctx.fillRect(x, y + h * 0.11, (w / 2 - 44) * Math.max(0, Math.min(1, f)), h * 0.04);
      }
    },
  };
}
