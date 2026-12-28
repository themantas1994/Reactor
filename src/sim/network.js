// Fluid network: every pipe, tank and vessel is a control volume holding water (liquid+steam), air, energy, boron,
// and activity. Junctions carry flow with inertia, friction, valves, pumps and gravity. Pressures and flows are solved
// together, fully implicitly (Newton), so stiff liquid-full lines and big soft tanks share one time step; mass and
// energy are conserved exactly by construction.
import { evalState, solveT, DT, S, psat, hf, rhof, RA, CVA, CPA, G, PATM } from './steam.js';

const CRACK = 400; // Pa that lifts a check valve half open
const TRACE = ['B', 'X', 'Y']; // boron kg, activity units, hydrogen (air-equivalent kg, part of A)
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

const liqAt = (n, z, D) => (n.Vg <= 0 ? 1 : n.Ml <= 0 ? 0 : clamp((n.lev - z) / D + 0.5, 0, 1));

export class Network {
  constructor() { this.nodes = []; this.juncs = []; this.N = {}; this.J = {}; this.time = 0; this.iters = 0; }

  /** V m³, zb bottom elevation m, H height m, T °C, fill liquid fraction, P absolute Pa (air makes up the balance unless air:0). */
  node(id, o) {
    const n = { id, V: o.V, zb: o.zb ?? 0, H: o.H ?? 1, T: o.T ?? 30, fixed: !!o.fixed, Cm: o.metal ?? 0, UAm: o.ua ?? 0, loss: o.loss ?? 0, pipe: !!o.pipe, amb: 30,
      M: 0, A: 0, U: 0, B: 0, X: 0, Y: 0, P: PATM, Q: 0, sx: 0, sm: 0, su: 0, Tm: o.T ?? 30, Ml: 0, Mv: 0, Vg: 0, rl: 1000, rg: 1, lev: 0, lvl: 0, C: 1e5, pv: 0,
      k_P: 0, k_pv: 0, k_Ml: 0, k_Mv: 0, k_Vg: 0, k_rl: 0, k_rg: 0, k1: 0, k2: 0, k3: 0, k4: 0, q0: 0, p: 0, rf0: 0, rgv: 0, M0: 0, A0: 0, U0: 0, T0: 0, dM: 0, dA: 0, dU: 0, ol: 0, og: 0, sl: 1, sg: 1, Mn: 0, An: 0, Un: 0, Pn: 0, F: 0, floor: 200, uL: 0, hV: 0, cb: 0, cx: 0, cy: 0, PM: 0, PA: 0, PT: 0, solid: false, Us: 0, UT: 1, UM: 0, UA: 0, i: -1 };
    this.fill(n, o); this.nodes.push(n); this.N[id] = n;
    return n;
  }
  /** Set a node's contents: liquid fraction, temperature, pressure (balance made of air), boron ppm. */
  fill(n, { fill = 0, T = 30, P = PATM, ppm = 0, air }) {
    const ps = psat(T), rf = rhof(T);
    n.T = n.Tm = T; n.X = n.Y = 0;
    if (fill >= 1) {
      n.A = 0; let lo = 0.9 * rf * n.V, hi = 1.1 * rf * n.V; // bisect mass for the pressure
      for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (evalState(m, 0, n.V, T).P < P) lo = m; else hi = m; }
      n.M = (lo + hi) / 2;
    } else {
      const Vg = n.V * (1 - fill), Tk = T + 273.15, pv = Math.min(ps, air === 0 ? ps : 0.6 * ps + (fill > 0 ? 0.4 * ps : 0));
      n.A = air === 0 ? 0 : Math.max(0, P - pv) * Vg / (RA * Tk);
      const rgas = evalState(1e9 * n.V, 0, n.V, T), rg = S.rl && this._rg(T);
      n.M = fill * n.V * rf + Vg * rg * (pv / ps) * (fill > 0 ? 1 : 0.999); void rgas;
    }
    n.B = n.M * ppm * 1e-6;
    evalState(n.M, n.A, n.V, T); n.U = S.U; this._take(n);
  }
  _rg(T) { evalState(1e-3, 0, 1e3, T); const p = psat(T); return p / (461.5 * (T + 273.15)) * (1 + 0.02 * p / 1e6 / (1 + T / 400)); }

  /**
   * a,b node ids; za,zb 0..1 height fraction of the connection on each vessel; D diameter m; L length m; K loss coefficient.
   * valve: position 0..1 (x), check: one-way, pump: {h0, hr, q0, eta, npsh, zs suction elevation}, dz: opening height, ex: area for steam/water counterflow, choke, turb: Stodola constant.
   */
  junc(id, a, b, o = {}) {
    const D = o.D ?? 0.3, A = Math.PI * D * D / 4 * (o.par ?? 1), na = this.N[a], nb = this.N[b];
    if (!na || !nb) throw new Error(`junction ${id}: unknown node`);
    const dz = o.dz ?? D, zf = (n, f) => { const d = Math.min(dz, n.H); return n.zb + d / 2 + f * (n.H - d); };
    const j = { id, a: na, b: nb, za: zf(na, o.za ?? 0), zb: zf(nb, o.zb ?? 0), Da: Math.min(dz, na.H), Db: Math.min(dz, nb.H), A, L: o.L ?? 10,
      K: (o.K ?? 2) + 0.015 * (o.L ?? 10) / D, Cv: o.Cv ?? 1.6 * A, x: o.x ?? 1, check: !!o.check, pump: o.pump || null, n: 0, ex: o.ex ?? 0, choke: !!o.choke, turb: o.turb ?? 0,
      wex: 0, w: 0, s: 0, rho: 1000, hw: 0, dir: true, G: 0, Gb: 0, fl: 1, ml: 0, mv: 0, ma: 0, h: 0, ha: 0, dpp: 0, hd: 0, cav: 1, w0: 0, scale: 1 };
    if (b === 'ATM') j.zb = j.za; else if (a === 'ATM') j.za = j.zb; // vents open to air right where they are
    this.juncs.push(j); this.J[id] = j; this.lu = null;
    return j;
  }

  _take(n) { // copy S into the node
    n.P = S.P; n.pv = S.pv; n.Ml = S.Ml; n.Mv = S.Mv; n.Vg = S.Vg; n.rl = S.rl; n.rg = S.rg;
    n.lvl = clamp(1 - S.Vg / n.V, 0, 1); n.lev = n.zb + n.H * n.lvl;
  }
  _order() { // greedy minimum-degree elimination order keeps the LU sparse
    const act = this.nodes.filter((n) => !n.fixed), adj = new Map(act.map((n) => [n, new Set()]));
    for (const j of this.juncs) if (!j.a.fixed && !j.b.fixed && j.a !== j.b) { adj.get(j.a).add(j.b); adj.get(j.b).add(j.a); }
    const ord = [], left = new Set(act);
    while (left.size) {
      let best = null; for (const n of left) if (!best || adj.get(n).size < adj.get(best).size) best = n;
      const nb = [...adj.get(best)]; for (const p of nb) { adj.get(p).delete(best); for (const q of nb) if (p !== q) adj.get(p).add(q); }
      left.delete(best); ord.push(best); best.i = ord.length - 1;
    }
    this.act = ord; const m = ord.length; this.lu = new Float64Array(m * m); this.rhs = new Float64Array(m);
    // fill pattern: column lists per pivot
    const pat = ord.map(() => new Uint8Array(m)); ord.forEach((_, i) => (pat[i][i] = 1));
    for (const j of this.juncs) if (!j.a.fixed && !j.b.fixed) { pat[j.a.i][j.b.i] = pat[j.b.i][j.a.i] = 1; }
    this.cols = []; 
    for (let k = 0; k < m; k++) { const c = []; for (let q = k + 1; q < m; q++) if (pat[k][q]) c.push(q); this.cols.push(Int32Array.from(c)); for (const r of c) for (const q of c) pat[r][q] = 1; }
  }
  _solve() {
    const m = this.act.length, a = this.lu, b = this.rhs;
    for (let k = 0; k < m; k++) {
      const c = this.cols[k], ip = 1 / a[k * m + k];
      for (let r = 0; r < c.length; r++) {
        const i = c[r], f = a[i * m + k] * ip; if (f === 0) continue;
        for (let q = 0; q < c.length; q++) a[i * m + c[q]] -= f * a[k * m + c[q]];
        b[i] -= f * b[k];
      }
    }
    for (let k = m - 1; k >= 0; k--) { let s = b[k]; const c = this.cols[k]; for (let q = 0; q < c.length; q++) s -= a[k * m + c[q]] * b[c[q]]; b[k] = s / a[k * m + k]; }
  }

  /** What leaves node n through an opening centred at z with height D: liquid share by the liquid level. */
  _donor(j, n, z, D) {
    let f = n.Vg <= 0 ? 1 : n.Ml <= 0 ? 0 : clamp((n.lev - z) / D + 0.5, 0, 1);
    if (n.pipe && f > 0 && n.lvl > 0.02) { // fast flow (Froude > ~0.6) sweeps gas along instead of letting it separate
      const v = Math.abs(j.w) / (n.rl * j.A), e = clamp(v / Math.sqrt(G * D) - 0.6, 0, 1); f += e * (n.lvl - f);
    }
    const rho = f * n.rl + (1 - f) * n.rg, xl = f * n.rl / rho, xg = 1 - xl;
    const mg = n.Mv + n.A, av = mg > 0 ? n.A / mg : 0;
    j.fl = f; j.rho = rho; j.ml = xl; j.mv = xg * (1 - av); j.ma = xg * av;
    const hl = n.uL + (n.P - 0) / n.rl;
    j.hw = j.ml * hl + j.mv * n.hV; j.ha = CPA * n.T + 78400; // air: u = cv·T(°C), h = u + R·T(K)
    j.h = j.hw + j.ma * j.ha;
  }
  _enth(n) { // phase enthalpies for donors
    const T = n.T; n.uL = hf(Math.min(T, 370)) - psat(T) / rhof(T) + (T > 370 ? 9000 * (T - 370) : 0);
    if (n.Mv > 0) { // average vapour internal energy + pv/rho
      const uv = (n.U - n.Ml * n.uL - n.A * CVA * T) / n.Mv; n.hV = (n.Ml > 0.02 * n.M ? hgT(T) : clamp(uv + n.pv * n.Vg / n.Mv, 2.0e6, 7e6));
    } else n.hV = hgT(T);
  }
  _flow(j, dt, it) {
    if (j.x < 1e-4) { j.w = j.G = j.Gb = j.dpp = 0; return; }
    // upstream side follows last step's direction, so trial iterations cannot leave the wrong donor behind;
    // from rest it is chosen on the first passes, then held so a near-zero flow cannot hunt between two fluids
    const a = j.a, b = j.b, fwd = j.pump && j.check && j.n > 0.05 ? true : j.w0 !== 0 ? j.w0 > 0 : it < 2 ? this._dpStatic(j) >= 0 : j.dir, wp = j.w, sp = j.s;
    j.dir = fwd;
    if (fwd) this._donor(j, a, j.za, j.Da); else this._donor(j, b, j.zb, j.Db);
    const pa = a.p + a.rl * G * Math.max(0, a.lev - j.za), pb = b.p + b.rl * G * Math.max(0, b.lev - j.zb);
    j.Gb = -1;
    const n = fwd ? a : b, rho = Math.max(j.rho, 1e-3);
    if (j.turb) { // Stodola ellipse: flow set by inlet state and pressure ratio
      const r = clamp(b.p / a.p, 0, 1), q = 1 - r * r, k = j.turb * j.x;
      const c0 = k * Math.sqrt(a.p * rho), e = 0.02, d = Math.max(q, 0), sl = c0 * (d + 2 * e) / (2 * Math.pow(d + e, 1.5)); // laminar-like near zero pressure drop
      j.w = a.p > b.p && a.Mv + a.A > 0 ? c0 * d / Math.sqrt(d + e) : 0; j.G = j.w / a.p + sl * 2 * r * r / a.p; j.Gb = sl * 2 * r / a.p; return;
    }
    const Av = j.Cv * j.x, R = (j.K / (j.A * j.A) + 1 / (Av * Av)) / (2 * rho), I = j.L / j.A / dt;
    let dp = pa - pb + rho * G * (j.za - j.zb), Rp = R; j.dpp = 0;
    if (j.pump && j.n > 1e-3) {
      const p = j.pump, npsh = fwd ? (pa - psat(a.T)) / (rho * G) + (p.zs === undefined ? 0 : j.za - p.zs) : 50;
      const cav = clamp(npsh / (p.npsh ?? 4) , 0, 1), bind = j.fl * j.fl; j.cav += (cav - j.cav) * 0.2;
      const hd = rho * G * p.h0 * j.n * j.n * bind * (0.15 + 0.85 * j.cav); dp += hd;
      Rp += rho * G * (p.h0 - p.hr) / (rho * rho * p.q0 * p.q0); j.hd = hd;
    } else if (j.pump) Rp += 3 * j.pump.hr * G / (j.pump.q0 * j.pump.q0 * rho);
    const s = dp + I * j.w0; j.s = s;
    if (j.check && s < 0) Rp = R * 1e10; // seated check valve: weeps about a hundred-thousandth, which also keeps the solve smooth
    let w = (2 * Math.abs(s)) / (I + Math.sqrt(I * I + 4 * Rp * Math.abs(s))); // exact root of I·w + R·w² = |s|
    j.G = 1 / (I + 2 * Rp * w); if (s < 0) w = -w;
    else if (j.check) { const f = s / (s + CRACK); j.G = j.G * f + w * f * CRACK / (s * (s + CRACK) + 1e-9); w *= f; } // the disc lifts off its seat gradually
    if (it >= 2 && s * sp < 0) j.G = Math.abs((w - wp) / (s - sp)); // crossing zero: secant slope spans the kink
    if ((it >= 2 || j.w0 !== 0) && w !== 0 && (w > 0) !== fwd && Math.abs(liqAt(fwd ? b : a, fwd ? j.zb : j.za, fwd ? j.Db : j.Da) - j.fl) > 0.02) w = 0;
    if (j.choke) { // critical flow: sonic for gas, flashing-limited for hot liquid
      const u = fwd ? a : b, pu = fwd ? pa : pb, Ae = 1 / Math.sqrt(j.K / (j.A * j.A) + 1 / (Av * Av));
      let wm = (1 - j.fl) * 0.65 * Ae * Math.sqrt(u.p * rho) + j.fl * Ae * Math.sqrt(2 * rho * Math.max(0.15 * pu, pu - 0.85 * psat(u.T)));
      if (wm > 0 && Math.abs(w) > wm) { const g = wm / (2 * u.p); j.w = fwd ? wm : -wm; j.G = fwd ? g : 0; j.Gb = fwd ? 0 : g; return; }
    }
    if (j.pump && j.n > 1e-3) j.dpp = Math.max(0, j.hd - (Rp - R) * w * Math.abs(w));
    j.w = w;
  }
  _dpStatic(j) { return j.a.p + j.a.rl * G * Math.max(0, j.a.lev - j.za) - j.b.p - j.b.rl * G * Math.max(0, j.b.lev - j.zb) + (j.pump && j.n > 0.01 ? 1e5 : 0); }

  /** Advance by dt; a step that will not converge (violent boiling, slugs) is retried in halves. */
  step(dt) {
    if (!this.lu) this._order();
    for (const n of this.nodes) n.q0 = n.Q;
    this.iters = 0; this._advance(dt, 0);
    for (const n of this.nodes) n.Q = n.sx = n.sm = n.su = 0;
  }
  _advance(dt, depth) {
    if (depth < 3) for (const n of this.nodes) { n.k1 = n.Tm; n.k2 = n.B; n.k3 = n.Y; n.k4 = n.T; }
    if (this._try(dt, depth < 3)) return;
    for (const n of this.nodes) { n.Tm = n.k1; n.B = n.k2; n.Y = n.k3; n.T = n.k4; }
    for (const j of this.juncs) j.w = j.w0;
    this._advance(dt / 2, depth + 1); this._advance(dt / 2, depth + 1);
  }
  _try(dt, mayFail) {
    const N = this.nodes, J = this.juncs, m = this.act.length;
    // --- explicit part: heat, metal, phase separation in vertical connections
    for (const n of N) {
      n.p = n.P; if (n.fixed) { this._enth(n); continue; }
      let q = n.q0;
      if (n.Cm) {
        const cf = Math.max(n.C, 1), k = 1 / n.Cm + 1 / cf, e = (n.Tm - n.T) * (1 - Math.exp(-n.UAm * dt * k)) / k;
        n.Tm -= e / n.Cm; q += e / dt; n.Tm -= n.loss * (n.Tm - n.amb) * dt / n.Cm;
      }
      n.rf0 = rhof(n.T); n.rgv = n.Vg > 1e-9 ? n.Mv / n.Vg : 0; n.M0 = n.M; n.A0 = n.A; n.U0 = n.U + q * dt; n.T0 = n.T; this._enth(n);
    }
    for (const j of J) { j.w0 = j.w; j.scale = 1; if (j.ex) this._exchange(j, dt); }
    // --- implicit part
    let it = 0;
    for (; it < (mayFail ? 6 : 8); it++) {
      for (const n of this.act) { n.dM = n.sm - n.sx; n.dA = 0; n.dU = n.su - n.sx * n.hV; n.ol = n.og = 0; }
      for (const j of J) {
        this._flow(j, dt, it);
        const u = j.w >= 0 ? j.a : j.b, w = Math.abs(j.w); if (!u.fixed && w) { u.ol += w * j.ml; u.og += w * (1 - j.ml); }
      }
      // never take more of a phase than is there
      for (const n of this.act) { const lim = n.Vg < 0.01 * n.V ? 0.95 : 0.6; n.sl = n.ol * dt > lim * n.Ml ? lim * n.Ml / (n.ol * dt) : 1; /* a full volume with water passing through refills as it empties */ const g = n.Mv + n.A; n.sg = n.og * dt > 0.6 * g ? 0.6 * g / (n.og * dt) : 1; }
      for (const j of J) {
        if (!j.w) continue; const u = j.w >= 0 ? j.a : j.b;
        if (!u.fixed && (u.sl < 1 || u.sg < 1)) { const s = Math.min(j.ml > 0.01 ? u.sl : 1, j.ml < 0.99 ? u.sg : 1); if (s < 1) { j.w *= s; j.G *= s; if (j.Gb > 0) j.Gb *= s; } }
        const mw = j.w * (1 - j.ma), ma = j.w * j.ma, e = j.w * j.h;
        if (!j.a.fixed) { j.a.dM -= mw; j.a.dA -= ma; j.a.dU -= e; }
        if (!j.b.fixed) { j.b.dM += mw; j.b.dA += ma; j.b.dU += e - Math.abs(j.w) * j.wex + (j.dpp > 0 ? j.w * j.dpp / j.rho / (j.pump.eta ?? 0.8) : 0); }
      }
      let worst = 0;
      for (const n of this.act) {
        const M = Math.max(1e-6, n.M0 + n.dM * dt), A = Math.max(0, n.A0 + n.dA * dt), U = n.U0 + n.dU * dt;
        n.T = solveT(M, A, n.V, U, n.T); const P = S.P, u0 = S.U; n.Mn = M; n.An = A; n.Un = U;
        n.Pn = P; n.k_P = P; n.k_pv = S.pv; n.k_Ml = S.Ml; n.k_Mv = S.Mv; n.k_Vg = S.Vg; n.k_rl = S.rl; n.k_rg = S.rg;
        n.PT = DT.p; n.C = n.UT = DT.u;
        n.F = P - n.p;
        n.solid = false; n.Us = u0;
        if (n.M0 > 0.95 * n.V * n.rf0) { // nearly solid: pressure hangs on grams of water, so compare masses at the trial pressure instead
          const ps = psat(n.T), y = n.p - ps;
          if (y > 100) {
            const rf = rhof(n.T), kl = klT(n.T), a = (A * RA * (n.T + 273.15) + 40 * n.V) / y, vg = Math.min(a, n.V), q = 1 - n.rg / rf;
            const Ms = (n.V - vg) * rf * (1 + kl * y) + vg * n.rgv, C = n.V * rf * kl + rf * q * vg / y;
            n.F = (M - Ms) / C; n.PM = 1 / C; n.UM = n.uL; n.PT = -n.V * (rhof(n.T + 0.5) - rhof(n.T - 0.5)) / C; n.PA = RA * (n.T + 273.15) * rf / y / C; n.UA = CVA * n.T; n.floor = ps + 0.25 * y; n.solid = true;
          } else n.floor = 200;
        } else n.floor = 200;
        const r = Math.abs(n.F) / (n.floor > 200 ? 2000 + 4e-4 * n.p : 100 + 2e-4 * Math.abs(n.p)); if (r > worst) worst = r;
      }
      if (worst < 1 && it > 0) break;
      for (const n of this.act) if (!n.solid) { // slopes for the next pass
        const M = n.Mn, A = n.An, P = n.Pn, u0 = n.Us, eM = Math.max(1e-6, M * 1e-6), eA = 1e-5 * n.V + A * 1e-6;
        evalState(M + eM, A, n.V, n.T); n.PM = (S.P - P) / eM; n.UM = (S.U - u0) / eM; evalState(M, A + eA, n.V, n.T); n.PA = (S.P - P) / eA; n.UA = (S.U - u0) / eA;
      }
      const a = this.lu, b = this.rhs; a.fill(0);
      for (const n of this.act) { a[n.i * m + n.i] = 1; b[n.i] = n.F; }
      for (const j of J) {
        if (!(j.G > 0) && !(j.Gb > 0)) continue;
        const Ga = j.G, Gb = j.Gb < 0 ? j.G : j.Gb, mw = 1 - j.ma;
        const s = (n) => Math.max(1e-3, mw * n.PM + n.PT * (j.hw - mw * n.UM) / n.UT + j.ma * (n.PA + n.PT * (j.ha - n.UA) / n.UT)) * dt;
        if (!j.a.fixed) { const k = s(j.a), i = j.a.i; a[i * m + i] += k * Ga; if (!j.b.fixed) a[i * m + j.b.i] -= k * Gb; }
        if (!j.b.fixed) { const k = s(j.b), i = j.b.i; a[i * m + i] += k * Gb; if (!j.a.fixed) a[i * m + j.a.i] -= k * Ga; }
      }
      this._solve();
      for (const n of this.act) { let d = b[n.i]; const lim = 0.5 * n.p + 2e5; if (d < -lim) d = -lim; n.p = Math.max(n.floor, n.p + (it > 4 ? 0.6 : 1) * d); }
    }
    this.iters += it; if (it === 6 && mayFail) return false;
    // --- tracers ride with the converged flows, then accept the state
    for (const n of N) { const m = n.Ml * 1; n.cb = m > 1e-6 ? n.B / m : 0; n.cx = n.X / (n.M + n.A); n.cy = n.A > 1e-9 ? n.Y / n.A : 0; }
    for (const j of J) {
      if (!j.w) continue; const u = j.w >= 0 ? j.a : j.b, d = j.w >= 0 ? j.b : j.a, w = Math.abs(j.w) * dt;
      const b = Math.min(u.B, u.cb * w * j.ml), x = Math.min(u.X, u.cx * w), y = Math.min(u.Y, u.cy * w * j.ma);
      if (!u.fixed) { u.B -= b; u.X -= x; u.Y -= y; } if (!d.fixed) { d.B += b; d.X += x; d.Y += y; }
    }
    for (const n of this.act) {
      n.M = n.Mn; n.A = n.An; n.U = n.Un; S.P = n.k_P; S.pv = n.k_pv; S.Ml = n.k_Ml; S.Mv = n.k_Mv; S.Vg = n.k_Vg; S.rl = n.k_rl; S.rg = n.k_rg; this._take(n);
      if (n.Y > n.A) n.Y = n.A;
    }
    this.time += dt; return true;
  }
  /** Bubbles rise and water falls through a vertical connection even with no net flow. */
  _exchange(j, dt) {
    if (j.x < 1e-3) return;
    const lo = j.za <= j.zb + 1e-6 && j.a.zb < j.b.zb ? j.a : j.b, hi = lo === j.a ? j.b : j.a, zl = lo === j.a ? j.za : j.zb, zh = lo === j.a ? j.zb : j.za, Dl = lo === j.a ? j.Da : j.Db, Dh = lo === j.a ? j.Db : j.Da;
    if (lo.fixed || hi.fixed || lo.Vg <= 1e-7 || hi.Ml <= 1e-6) return;
    const fg = 1 - clamp((lo.lev - zl) / Dl + 0.5, 0, 1), fl = clamp((hi.lev - zh) / Dh + 0.5, 0, 1); if (fg * fl <= 0) return;
    const q = Math.min(0.25 * j.ex * fg * fl * dt, 0.25 * lo.Vg, 0.25 * hi.Ml / hi.rl), g = (lo.Mv + lo.A) / lo.Vg * q, ga = lo.A / Math.max(1e-12, lo.Mv + lo.A) * g, gv = g - ga, l = q * hi.rl;
    const ha = CPA * lo.T + 78400, eg = gv * lo.hV + ga * ha, el = l * (hi.uL + hi.P / hi.rl);
    lo.M0 += l - gv; hi.M0 += gv - l; lo.A0 -= ga; hi.A0 += ga; lo.U0 += el - eg; hi.U0 += eg - el;
    const b = hi.B * Math.min(1, l / hi.Ml); hi.B -= b; lo.B += b; const y = lo.Y * ga / Math.max(lo.A, 1e-12); lo.Y -= y; hi.Y += y;
  }
  /** Direct transfer of saturated drain/condensate between nodes (steam traps, extraction drains): conserves everything. */
  move(from, to, kg, vapour) {
    const n = from, h = vapour ? n.hV : n.uL + n.P / n.rl; kg = Math.min(kg, 0.3 * (vapour ? n.Mv : n.Ml)); if (!(kg > 0)) return 0;
    n.M -= kg; n.U -= kg * h; to.M += kg; to.U += kg * h; return kg;
  }
  /** Float-type air vent: lets gas out while air is present and shuts on water. */
  vent(n, area, dt) {
    const dp = n.P - PATM, g = n.Mv + n.A; if (dp <= 500 || g <= 1e-6 || n.A / g < 0.2 || n.Vg < 1e-5) return;
    const f = Math.min(0.3, area * Math.min(330, Math.sqrt(2 * dp / n.rg)) * dt / n.Vg), a = n.A * f, v = n.Mv * f; n.A -= a; n.M -= v; n.U -= a * CVA * n.T + a * RA * (n.T + 273.15) + v * n.hV; n.Y -= n.Y * f;
  }
  /** Extraction steam for a surface heater: solved with the flows this step; the drain arrives in `sink` as water. */
  bleed(from, to, sink, q, hDrain, dt, work = 0) { // work: J/kg the steam gives the turbine on its way to the tap
    const h = from.hV - hDrain - work, w = Math.min(q / h, 0.4 * from.Mv / dt); if (!(w > 0)) return 0;
    from.sx += w; sink.sm += w; sink.su += w * hDrain; to.Q += w * h; return w;
  }
  /** Drain pump: carries separated water forward, solved with the flows this step. */
  drain(from, to, w, dt) { w = Math.min(w, 0.3 * from.Ml / dt); if (!(w > 0)) return; const h = from.uL + from.P / from.rl; from.sm -= w; from.su -= w * h; to.sm += w; to.su += w * h; }
  save() { return { n: Object.fromEntries(this.nodes.map((n) => [n.id, [n.M, n.A, n.U, n.T, n.Tm, n.B, n.X, n.Y]])), j: Object.fromEntries(this.juncs.map((j) => [j.id, [j.w, j.x, j.n, j.dpp]])) }; }
  load(o) {
    for (const n of this.nodes) { const s = o.n[n.id]; if (!s || n.fixed) continue; [n.M, n.A, n.U, n.T, n.Tm, n.B, n.X, n.Y] = s; n.T = solveT(n.M, n.A, n.V, n.U, n.T); this._take(n); n.Q = 0; this._enth(n); const u = evalState(n.M, n.A, n.V, n.T).U; n.C = n.UT = Math.max(1, (evalState(n.M, n.A, n.V, n.T + 0.01).U - u) / 0.01); }
    for (const j of this.juncs) { const s = o.j[j.id]; if (s) [j.w, j.x, j.n, j.dpp = 0] = s; j.w0 = j.w; if (j.w >= 0) this._donor(j, j.a, j.za, j.Da); else this._donor(j, j.b, j.zb, j.Db); }
  }
}
import { hg as hgT, klf as klT } from './steam.js';
void TRACE;
