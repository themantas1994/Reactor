// Electrical system: offsite/generator sources, transformers, buses, induction/DC motors, diesels, batteries.
const AC = ['B1', 'B2', 'ESA', 'ESB'];
const VOLTS = { B1: 6900, B2: 6900, ESA: 4160, ESB: 4160, DCA: 125, DCB: 125 };
const STATIC_W = { B1: 2e6, B2: 2e6, ESA: 250e3, ESB: 250e3 };
const DG_W = 6.5e6, SRATE = 0.017; // rated slip
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

// torque (pu of rated) against slip at 1 pu volts: Kloss curve plus deep-bar starting torque; kT shapes the run-up
function torque(s, kT) {
  const a = Math.max(Math.abs(s), 1e-6);
  const t = 5 / (a / 0.08 + 0.08 / a) + 0.6 * a * a;
  return Math.sign(s) * t * (1 + (kT - 1) * clamp((a - 0.03) / 0.3, 0, 1));
}
const current = s => { const x = 6.05 * s / Math.sqrt(s * s + 0.01); return Math.sqrt(0.09 + x * x); };
// seconds to reach 95 % speed for unit inertia on a stiff bus with a square-law load
function runUp(kT) {
  let t = 0;
  for (let n = 0.005; n < 0.95; n += 0.01) t += 0.01 / Math.max(0.02, torque(1 - n * (1 - SRATE), kT) - 0.9 * n * n - 0.005);
  return t;
}

export class Elec {
  constructor() {
    this.motors = {};
    this.V = {}; this.f = {}; this.P = {}; this.up = {}; this.dead = {};
    for (const b of [...AC, 'DCA', 'DCB']) { this.V[b] = 0; this.f[b] = 0; this.P[b] = 0; this.up[b] = 0; this.dead[b] = 0; }
    this.bkst = { SUT1: 0, SUT2: 0, UAT1: 0, UAT2: 0, ESA: 0, ESB: 0, DGA: 0, DGB: 0 };
    this.prev = {};
    this.soc = { A: 1, B: 1 };
    this.dc = { A: 128, B: 128 };
    const dg = () => ({ run: 0, rpm: 0, mw: 0, volts: 0, temp: 45, oilp: 0, airp: 17, bk: 0, fault: '', u: 0, gi: 0, ref: 0, crank: 0, ol: 0, lo: 0 });
    this.dg = { A: dg(), B: dg() };
    this.totalLoad = 0; this.init = 0;
  }

  // opts: tStart s to speed; tCoast s to half speed (or J, inertia in s); tSeq s after bus recovery; jam 0..1
  motor(id, bus, kW, opts = {}) {
    const { tStart = 5, tCoast, J, tSeq = null, jam = 0 } = opts;
    let j = J ?? (tCoast != null ? tCoast * 0.9 : null), kT = 1;
    if (j == null) j = tStart / runUp(1);
    else if (opts.tStart != null) { // inertia fixed: shape the torque curve to give the asked start time
      let lo = 0.3, hi = 3;
      for (let i = 0; i < 30; i++) { kT = (lo + hi) / 2; if (runUp(kT) * j > tStart) lo = kT; else hi = kT; }
    }
    return this.motors[id] = {
      id, bus, kW, J: j, kT, tStart, tSeq, jam, cool: 1, cmd: 0, load: 0,
      n: 0, amps: 0, temp: 35, brg: 35, vib: 0, wear: 0, trip: 0, cause: '', i2t: 0, on: 0, y: 0,
    };
  }

  step(dt, inp) {
    const off = inp.offsite ? 1 : 0, bk = inp.bk || {}, st = this.bkst;
    const gen = inp.genOnline && (inp.genKV ?? 22) > 17.6 ? (inp.genKV ?? 22) / 22 : 0;
    const edge = k => bk[k] && !this.prev[k];

    // unit and startup transformers: a new close takes the bus from the other one (make-before-break)
    for (const i of [1, 2]) {
      const s = 'SUT' + i, u = 'UAT' + i;
      if (!bk[s]) st[s] = 0; else if (edge(s)) { st[s] = 1; st[u] = 0; }
      if (!bk[u]) st[u] = 0; else if (edge(u) && gen) { st[u] = 1; st[s] = 0; }
      if (st[u] && !gen) { st[u] = 0; if (off) st[s] = 1; } // fast transfer
    }
    for (const x of ['A', 'B']) {
      const e = 'ES' + x, d = 'DG' + x;
      if (!bk[e]) st[e] = 0; else if (edge(e)) { st[e] = 1; if (off) st[d] = 0; }
      const g = this.dg[x], dem = bk[d] ?? 1;
      const ready = g.rpm > 855 && g.volts > 0.9 && this.dc[x] > 90;
      if (!dem || !g.run || this.dc[x] < 60) st[d] = 0;
      else if (ready && this.dead[e] > 1 && !(st[e] && off)) { st[d] = 1; st[e] = 0; }
      g.bk = st[d];
    }
    Object.assign(this.prev, bk);

    // bus voltages: Thevenin source behind transformer or diesel impedance, motor admittance solved implicitly
    const Y = { B1: 0, B2: 0, ESA: 0, ESB: 0 };
    for (const id in this.motors) {
      const m = this.motors[id];
      if (m.on && Y[m.bus] !== undefined) Y[m.bus] += m.kW * current(1 - m.n * (1 - SRATE) / (this.f[m.bus] / 60 || 1));
    }
    for (const b of AC) {
      let src = 0, f = 0, z = 0.07, sr = 40000;
      if (b[0] === 'B') {
        const i = b[1];
        if (st['UAT' + i] && gen) { src = gen; f = inp.genHz ?? 60; } else if (st['SUT' + i] && off) { src = 1; f = 60; }
      } else {
        const x = b[2], g = this.dg[x];
        sr = 10000;
        if (st['DG' + x]) { src = g.volts; f = g.rpm / 15; z = 0.15; sr = 8000; } else if (st[b] && off) { src = 1; f = 60; }
      }
      const v = src / (1 + z * (Y[b] + STATIC_W[b] / 1000) / sr);
      this.V[b] = v; this.f[b] = v > 0.05 ? f : 0;
      if (!this.init) this.up[b] = v > 0.8 ? 1e4 : 0;
      if (v < 0.7) { this.up[b] = 0; this.dead[b] += dt; } else { this.dead[b] = 0; if (v > 0.8) this.up[b] = Math.min(1e4, this.up[b] + dt); }
    }
    this.init = 1;

    // DC buses: charger floats the battery, otherwise it discharges
    for (const x of ['A', 'B']) {
      const b = 'DC' + x, soc = this.soc[x];
      let amps = 300 + this.P[b] / 125;
      const chg = inp.chgr?.[x] && this.V['ES' + x] > 0.8;
      if (chg) {
        this.soc[x] = Math.min(1, soc + dt / (8 * 3600));
        this.dc[x] = 132 - 6 * (1 - soc);
      } else {
        this.soc[x] = Math.max(0, soc - amps * dt / (300 * 4.1 * 3600));
        this.dc[x] = soc <= 0 ? 0 : Math.max(0, 112 + 14 * soc - 400 * Math.max(0, 0.08 - soc) - 0.008 * amps);
      }
      this.V[b] = this.dc[x] / 125;
    }

    // motors
    const P = { B1: 0, B2: 0, ESA: 0, ESB: 0, DCA: 0, DCB: 0 };
    for (const id in this.motors) this._motor(this.motors[id], dt, P);
    for (const b of AC) P[b] += STATIC_W[b] * this.V[b] * this.V[b];
    for (const x of ['A', 'B']) if (inp.chgr?.[x] && this.V['ES' + x] > 0.8) P['ES' + x] += 40e3;
    this.P = P;
    this.totalLoad = AC.reduce((a, b) => a + P[b], 0);

    for (const x of ['A', 'B']) this._diesel(x, dt, inp);
  }

  _motor(m, dt, P) {
    const dcm = m.bus[0] === 'D', b = m.bus, V = this.V[b];
    if (!m.cmd) { m.trip = 0; m.cause = ''; m.i2t = 0; }
    const trip = c => { m.trip = 1; m.cause = c; m.on = 0; };
    if (!dcm && m.tSeq == null && m.cmd && !m.trip && this.dead[b] > 0.5) trip('undervoltage');
    const held = !dcm && m.tSeq != null && this.up[b] < m.tSeq;
    m.on = m.cmd && !m.trip && !held && V > (dcm ? 0.5 : 0.1) ? 1 : 0;

    const n = m.n, fpu = dcm ? 1 : (this.f[b] / 60 || 1);
    let te = 0, stiff = 0, i = 0;
    if (m.on) {
      if (dcm) { // shunt motor with starting resistor
        i = clamp((V - 0.95 * n) / 0.05, 0, 2.5);
        te = i; stiff = i > 0 && i < 2.5 ? 19 : 0;
        P[b] += i * m.kW * 1000;
      } else {
        const s = 1 - n * (1 - SRATE) / fpu, v2 = V * V;
        te = v2 * torque(s, m.kT);
        stiff = Math.max(0, (v2 * torque(s - 0.002, m.kT) - te) / (-0.002 * (1 - SRATE) / fpu));
        i = V * current(s);
        P[b] += Math.max(-0.2, te * fpu / 0.95 + 0.01 * i * i) * m.kW * 1000;
      }
    }
    m.amps = i * m.kW * 1000 / (dcm ? 125 : Math.sqrt(3) * VOLTS[b] * 0.85);

    const seized = m.wear >= 1 ? 1 : m.jam;
    const drag = m.load / (m.kW * 1000) / Math.max(n, 0.1) + 0.005 + 0.015 * n * n + 6 * seized + 0.4 * m.wear;
    let nn = n + dt * (te - drag) / (m.J + dt * (stiff + 2 * Math.max(0, drag) * (n > 0.1 ? 1 : 0)));
    if (seized >= 1) nn = Math.max(0, n - 2 * dt);
    m.n = clamp(nn, 0, 1.2);

    // winding: I^2 heating, fan-assisted cooling
    m.temp += dt * (70 * i * i - (m.temp - 35) * (0.4 + 0.6 * m.n)) / 600;
    // bearing: friction heat against cooling (m.cool: lube / cooling water 0..1)
    m.brg += dt * (30 * m.n * (1 + 1.6 * m.wear + m.vib / 900) - (m.brg - 35) * (0.1 + 0.9 * m.cool)) / 120;
    if (m.brg > 95 && m.n > 0.05) m.wear = Math.min(1, m.wear + (m.brg - 95) * 5e-5 * dt);
    const crit = Math.exp(-(((m.n - 0.6) / 0.08) ** 2));
    const vib = m.n * m.n * (25 + 350 * m.wear) + m.n * crit * (50 + 200 * m.wear);
    m.vib += (vib - m.vib) * Math.min(1, dt / 0.5);

    // protection: inverse-time overcurrent (locked rotor) and winding temperature
    m.i2t = Math.max(0, m.i2t + (i * i > 9 ? i * i / 30 : -0.2) * dt);
    if (m.on && m.i2t > m.tStart * 1.8 + 8) trip('overload');
    if (m.on && m.temp > 180) trip('winding temperature');
  }

  _diesel(x, dt, inp) {
    const g = this.dg[x], cmd = inp.dgCmd?.[x] ?? 1, dc = this.dc[x] > 90, bus = 'ES' + x;
    const trip = c => { g.fault = c; g.run = 0; g.bk = this.bkst['DG' + x] = 0; };
    if (!cmd) { g.run = 0; g.fault = ''; g.crank = 0; this.bkst['DG' + x] = g.bk = 0; }
    else if (!g.fault && dc && (cmd === 2 || inp.dgSI || this.dead[bus] > 0.5)) g.run = 1;

    const w = g.rpm / 900;
    const load = g.bk ? this.P[bus] / DG_W : 0;
    let tm = 0;
    if (g.run && dc) {
      const fires = !inp.dgFail?.[x];
      if (g.rpm < 500) g.crank += dt; // time spent trying to start
      if (g.rpm < 200 && g.airp > 8) { g.airp -= 1.5 * dt; tm += 0.6; } // air motor
      if (fires && g.rpm > 130) {
        if (!g.ref) g.ref = g.rpm;
        const target = 900 * (1.015 - 0.03 * load);
        g.ref += clamp(target - g.ref, -90 * dt, 90 * dt);
        const e = g.ref / 900 - w;
        g.gi = clamp(g.gi + 4 * e * dt, 0, 1.3);
        g.u += (clamp(12 * e + g.gi, 0, 1.3) - g.u) * Math.min(1, dt / 0.25);
        tm += g.u;
      }
      if (g.rpm < 500 && (g.crank > 12 || (g.rpm < 200 && g.airp <= 8))) trip('failed to start');
      if (g.rpm > 700) g.crank = 0;
    } else { g.ref = 0; g.u = 0; g.gi = 0; }
    if (this.V[bus] > 0.8) g.airp = Math.min(17, g.airp + 0.02 * dt);

    // rotor: 2H = 3 s on 6.5 MW
    const tl = load / Math.max(w, 0.3) + (g.rpm > 0 ? (g.run ? 0.03 : 0.25) : 0);
    g.rpm = Math.max(0, g.rpm + 900 * dt * (tm - tl) / 3);
    g.mw = load * DG_W / 1e6;

    const vt = g.run && dc && g.rpm > 450 ? Math.min(1, g.rpm / 850) : 0; // field flash + AVR
    g.volts += (vt - g.volts) * Math.min(1, dt / 0.7);
    g.oilp += (5 * Math.min(1, g.rpm / 600) - g.oilp) * Math.min(1, dt / 1.5);
    const cool = inp.dgCool?.[x] ?? 1;
    if (g.rpm > 200) g.temp += dt * (15 + 35 * load - (g.temp - 30) * (0.05 + 0.95 * cool)) / 120;
    else g.temp += dt * ((this.V[bus] > 0.8 ? 45 : 25) - g.temp) / 1200;

    g.ol = Math.max(0, g.ol + (load > 1.1 ? load - 1 : -0.05) * dt);
    g.lo = g.run && g.rpm > 700 && g.oilp < 2 ? g.lo + dt : 0;
    if (g.run) {
      if (g.rpm > 1035) trip('overspeed');
      else if (g.ol > 3 || (g.bk && g.rpm < 750)) trip('overload');
      else if (g.temp > 105) trip('high jacket temperature');
      else if (g.lo > 5) trip('low oil pressure');
    }
  }

  save() { return JSON.parse(JSON.stringify(this)); }
  load(o) {
    const { motors, ...rest } = JSON.parse(JSON.stringify(o));
    Object.assign(this, rest);
    for (const id in motors) this.motors[id] = Object.assign(this.motors[id] || {}, motors[id]);
  }
}
