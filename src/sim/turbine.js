// Turbine-generator: single 1500 rpm shaft (half speed, 50 Hz), lube oil, EHC governor, rotor thermal/bow/vibration, synchronous generator.
const S = 2000e6, H = 5, RATED = 1750, KV = 24;
export const RPM = 1500, HZ = 50;
const W_ELEC = 2 * Math.PI * HZ; // electrical rad/s at 1 pu speed (4 pole)
const PMAX_X = 0.6, DAMP = 50;   // synchronous reactance pu, damper winding torque per pu slip
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const lag = (x, to, dt, tau) => x + (to - x) * Math.min(1, dt / tau);
const wrap = a => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
const bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
const emf = phi => phi < 1 ? 1.25 * phi : 1.25 + 2 * (phi - 1);

export class Turbine {
  constructor() {
    Object.assign(this, {
      rpm: 0, gv: 0, sv: 0, latched: 0, tripCause: '', vib: 0, brgT: 30, oilP: 0, ehcP: 0, ecc: 20,
      tRotor: 30, tCase: 30, diffx: 0, mw: 0, mvar: 0, kv: 0, hz: 0, angle: 0, bk: 0, statorT: 30, damaged: 0,
      wear: 0, delta: 2, phi: 0, ref: 0, gi: 0, loadRef: 0, opc: 0, tg: 0, shock: 0,
      vt: 0, rt: 0, lt: 0, ft: 0, pLatch: 0, pClose: 0,
    });
  }

  trip(cause) {
    if (this.latched) this.tripCause = cause;
    this.latched = 0; this.gi = 0; this.loadRef = 0;
  }

  openBreaker() {
    if (!this.bk) return;
    this.bk = 0; this.loadRef = 0; this.gi = 0; this.mw = 0; this.mvar = 0;
  }

  step(dt, inp) {
    const coolT = inp.coolT ?? 30, pexh = inp.Pexh ?? 5000, wet = inp.wet || 0;
    const gridUp = inp.gridUp ?? 1, wg = (inp.gridHz ?? HZ) / HZ;
    const pShaft = inp.pShaft || 0;
    let w = this.rpm / RPM;

    // lube oil: best of shaft pump, AC pump, DC emergency pump
    const oil = Math.max(2.2 * Math.min(1, w / 0.9) ** 2, 1.8 * (inp.oilAC || 0) ** 2, 1.2 * (inp.oilDC || 0) ** 2);
    this.oilP = lag(this.oilP, oil, dt, 1);
    // hydraulic fluid; accumulators ride through a short pump loss
    const eh = (inp.ehc || 0) ** 2;
    this.ehcP = lag(this.ehcP, eh, dt, eh > this.ehcP ? 2 : 15);

    // latch / trips
    if (inp.latch && !this.pLatch && !inp.trip && this.ehcP > 0.7 && this.oilP > 0.7 && !(pexh > 25000 && this.rpm > 500) && w < 1.1) {
      this.latched = 1; this.tripCause = ''; this.ref = this.rpm; this.gi = 0; this.opc = 0;
    }
    this.pLatch = inp.latch;
    this.vt = this.vib > 250 ? this.vt + dt : 0;
    if (this.latched) {
      if (inp.trip) this.trip('manual');
      else if (w > 1.1) this.trip('overspeed');
      else if (this.oilP < 0.7) this.trip('low lube oil pressure');
      else if (this.vt > 1) this.trip('high vibration');
      else if (pexh > 25000 && this.rpm > 500) this.trip('low vacuum');
      else if (this.brgT > 107) this.trip('bearing temperature');
    }

    // governor
    if (w > 1.03 && !this.opc) { this.opc = 1; this.gi = 0; if (!this.bk) this.loadRef = 0; }
    if (w < 1.005) this.opc = 0;
    let u = 0;
    if (this.latched && !this.opc) {
      if (this.bk && gridUp) { // load control with frequency droop
        const rate = (inp.loadRate ?? 10) / 60 * dt;
        this.loadRef += clamp((inp.loadTarget || 0) - this.loadRef, -rate, rate);
        const want = this.loadRef - (wg - 1) / 0.05 * RATED;
        this.gi = clamp(this.gi + 0.05 * (want - this.mw) / RATED * dt, -0.4, 0.4);
        u = want / RATED + this.gi;
      } else { // speed control
        const r = [50, 100, 200][inp.acc ?? 1] / 60 * dt, tgt = this.bk ? RPM : inp.spdTarget || 0;
        this.ref += clamp(tgt - this.ref, -r, r);
        const e = (this.ref - this.rpm) / RPM;
        const lim = this.bk ? 1 : inp.gvLimit ?? 1; // valve position limiter for the roll
        this.gi = clamp(this.gi + 1.5 * Math.min(1, lim * 3) * e * dt, 0, lim);
        u = Math.min(lim, 12 * Math.min(1, lim * 3) * e + this.gi);
      }
    }
    u = this.latched && this.ehcP > 0.6 ? clamp(u, 0, 1) : 0;
    this.gv = lag(this.gv, u, dt, u === 0 ? 0.08 : 0.15);
    // stop valves: spring shut, hydraulically opened
    this.sv = this.latched && this.ehcP > 0.6 ? Math.min(1, this.sv + 0.3 * dt) : Math.max(0, this.sv - 5 * dt);
    if (!this.latched && this.sv === 0) this.gv = 0;

    // field
    const g = (inp.gvolt ?? 100) / 100;
    this.phi = lag(this.phi, inp.exc ? g : 0, dt, 2);

    // breaker
    if (inp.bkTrip) this.openBreaker();
    else if (inp.bkClose && !this.pClose && !this.bk && inp.sync && gridUp) {
      const deg = Math.abs(wrap(this.delta)) * 180 / Math.PI, slip = Math.abs(HZ * (w - wg)), live = this.phi > 0.3;
      this.bk = 1; this.loadRef = 60; this.gi = 0; this.lt = 0; this.rt = 0; this.ft = 0;
      if (live && (deg > 20 || slip > 0.3)) { // out-of-phase closure: torque jolt, then protection opens
        const sev = 1 - Math.cos(deg * Math.PI / 180) + Math.min(1, slip / 3) + 0.05;
        this.damaged = Math.min(1, this.damaged + sev);
        this.shock += 150 + 300 * sev;
        this.bad = 0.15;
      }
    }
    this.pClose = inp.bkClose;

    // rotor and swing equation, substepped
    const isl = (inp.islandLoad ?? 90e6) / S;
    const nsub = Math.ceil(dt / 0.01), h = dt / nsub;
    const pm = pShaft / S, windage = 0.006 * (1 + pexh / 15000);
    let peSum = 0;
    for (let k = 0; k < nsub; k++) {
      const tm = pm / Math.max(w, inp.wMin ?? 0.35) - (w > 0 || pm > 0 ? 0.002 + windage * w * w + 0.02 * this.wear + (this.oilP < 0.5 ? 0.02 : 0) : 0);
      let pe = 0;
      if (this.bk && gridUp) {
        const pmax = emf(this.phi) / PMAX_X;
        pe = pmax * Math.sin(this.delta);
        // damping taken implicitly
        const M = 2 * H, w1 = (M * w + h * (tm - pe + DAMP * wg)) / (M + h * DAMP);
        pe += DAMP * (w1 - wg);
        w = w1;
      } else {
        if (this.bk) pe = isl * w * w * Math.min(1, this.phi) ** 2;
        w += h * (tm - pe) / (2 * H);
      }
      w = Math.max(0, w);
      this.delta += h * W_ELEC * (w - wg);
      if (!this.bk || !gridUp) this.delta = wrap(this.delta);
      peSum += pe;
    }
    // turning gear: engages near standstill with oil, overrun clutch lets go above it
    if ((inp.tgear || 0) < 0.5 || w * RPM > 10) this.tg = 0;
    else if (w * RPM < 1 && this.oilP > 0.7) this.tg = 1;
    if (this.tg && w * RPM < 3) w = Math.min(3, w * RPM + 0.6 * dt * inp.tgear) / RPM;
    this.rpm = w * RPM;

    // generator outputs and protection
    if (this.bad > 0 && (this.bad -= dt) <= 0) { this.openBreaker(); this.trip('generator: out-of-phase closure'); }
    if (this.bk) {
      const pe = peSum / nsub;
      this.mw = pe * S / 1e6;
      this.mvar = gridUp ? (emf(this.phi) * Math.cos(this.delta) - 1) / PMAX_X * S / 1e6 : 0;
      this.rt = this.mw < -6 ? this.rt + dt : 0;
      this.lt = this.phi < 0.4 ? this.lt + dt : 0;
      this.ft = !gridUp && (w < 0.95 || w > 1.033) ? this.ft + dt : 0;
      if (gridUp && Math.abs(this.delta) > 2.6) { this.damaged = Math.min(1, this.damaged + 0.1); this.shock += 100; this.openBreaker(); this.trip('generator: pole slip'); }
      else if (this.lt > 1) { this.openBreaker(); this.trip('generator: loss of field'); }
      else if (this.rt > 10) { this.openBreaker(); this.trip('generator: reverse power'); }
      else if (this.ft > 0.3) this.openBreaker();
      else if (this.statorT > 140) { this.openBreaker(); this.trip('generator: stator temperature'); }
    } else { this.mw = 0; this.mvar = 0; }
    this.delta = wrap(this.delta);
    this.angle = this.delta * 180 / Math.PI;
    this.hz = HZ * w;
    this.kv = this.bk && gridUp ? KV : KV * this.phi * w;
    this.statorT = lag(this.statorT, coolT + 80 * (this.mw ** 2 + this.mvar ** 2) / 2000 ** 2, dt, 400);

    // rotor and casing metal temperatures follow the steam that passes them
    const flow = clamp(pShaft / 1750e6 + 0.03 * Math.min(1, this.gv * this.sv * 20), 0, 1.2);
    const Ts = inp.Tsteam ?? 30, k = flow > 0 ? 0.0009 * Math.sqrt(flow) : 0;
    this.tRotor += dt * (k * (Ts - this.tRotor) + 0.00004 * (25 - this.tRotor));
    this.tCase += dt * (0.6 * k * (Ts - this.tCase) + 0.00003 * (25 - this.tCase));
    this.diffx = this.tRotor - this.tCase;
    const rub = Math.max(0, this.diffx - 110, -60 - this.diffx);

    // shaft bow: sags when hot and stationary, straightens when turned
    if (this.rpm < 1) this.ecc = lag(this.ecc, Math.max(this.ecc, 20 + 0.6 * Math.max(0, this.tRotor - 60)), dt, 900);
    else this.ecc = lag(this.ecc, 20, dt, 600);
    const slug = wet > 0.02 && this.gv * this.sv > 0.005 ? wet : 0; // water induction
    this.ecc = Math.min(200, this.ecc + 15 * slug * dt);
    this.damaged = Math.min(1, this.damaged + (0.01 * slug + 1e-5 * rub * (this.rpm > 100 ? 1 : 0)) * dt);

    // bearings
    if (this.oilP < 0.5 && this.rpm > 100) this.wear = Math.min(1, this.wear + 0.015 * w * (1 - this.oilP / 0.5) * dt);
    const q = Math.min(1, this.oilP / 1.2);
    this.brgT += dt * (40 * w ** 1.5 * (1 + 4 * this.wear) + 300 * w * Math.max(0, 0.5 - this.oilP) - (this.brgT - coolT) * (0.1 + 0.9 * q)) / 60;

    const crit = 1 + 3 * bump(this.rpm, 670, 75) + 2 * bump(this.rpm, 1250, 50);
    const unbal = 20 + 0.8 * Math.max(0, this.ecc - 20) + 200 * this.wear + 150 * this.damaged + 3 * rub;
    this.shock *= Math.exp(-dt / 3);
    this.vib = lag(this.vib, Math.min(1, this.rpm / 500) * (unbal * crit + 300 * slug) + this.shock, dt, 1);
  }

  save() { return JSON.parse(JSON.stringify(this)); }
  load(o) { Object.assign(this, JSON.parse(JSON.stringify(o))); }
}
