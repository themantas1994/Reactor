// EPR core: 4590 MWt, 241 assemblies x 12 axial nodes, 4.2 m active height, 89 control rods. FLARE-type nodal flux with feedback,
// 6-group kinetics with source, decay heat, xenon/samarium, fuel/clad/coolant heat transfer,
// cladding damage. SI units, temperatures in degC. No dependencies.

const NA = 241, NZ = 12, N = NA * NZ, MID = 8;
const WIDTHS = [7, 11, 13, 15, 15, 17, 17, 17, 17, 17, 17, 17, 15, 15, 13, 11, 7];
export const P0 = 4590e6, FLOW0 = 23000; // W rated, kg/s through the core
const HN = 1.148, ASM_AREA = 2.19 * HN * 12 * NA; // HN: node height relative to a 12 ft core; total clad surface m2
const NODE_AREA = 2.19 * HN;                       // clad m2 per node
const CF = 40.0 * 310 * HN, CC = 9.6 * 330 * HN;        // fuel, clad heat capacity per node J/K
const GGAP = 3600 * HN;                            // fuel->clad conductance per node W/K
const ZR_NODE = 9.6 * HN;                          // kg Zr per node

// kinetics
const BETAI = [0.000215, 0.001424, 0.001274, 0.002568, 0.000748, 0.000273];
const LAMI = [0.0124, 0.0305, 0.111, 0.301, 1.14, 3.01];
const BETA = BETAI.reduce((a, b) => a + b), GEN = 2e-5, SOURCE = 8e-6;
// decay heat groups (fit to ANS curve), fraction of rated after infinite operation = 0.065
const DLAM = [0.5, 0.07, 0.01, 1.3e-3, 2e-4, 2.5e-5, 3e-6, 2.5e-7];
const DF = [0.00417, 0.01747, 0.01470, 0.01178, 0.00639, 0.00568, 0.00197, 0.00283];
const DFSUM = DF.reduce((a, b) => a + b);
const FISSFRAC = 1 - DFSUM;                   // prompt share of rated power
// fission products
const LI = 2.87e-5, LX = 2.09e-5, LPM = 3.63e-6, YI = 0.0639, YX = 0.00237, YPM = 0.0108;
const SX = 7.8e-5, SSM = 1.2e-6;              // burnout rates at rated flux, 1/s
const XREF = (YI + YX) / (LX + SX), SMREF = YPM / SSM;

// reactivity model (dk in node k-inf; tuned by test/core.test.js targets)
const K0 = 1.1572;        // reference k-inf (692 kg/m3, no boron, Doppler reference)
const WXE = 0.02745;       // equilibrium xenon at rated flux
const WSM = 0.0062;
const KD = 160e-5;         // Doppler per sqrt(K)
const AB = 8.7e-5;         // boron per ppm at 715 kg/m3
const MA = 26e-5, MB = 0.030e-5; // moderator density: linear, curvature (per kg/m3)
const WROD = 0.265;        // fully rodded node
const WR = 0.14, WZ = 0.085; // neutron coupling to radial / axial neighbour; axial value keeps the 4.2 m core just stable against xenon swings
const ALB_R = 0.45, ALB_Z = 0.4;
const ZONE = [-0.012, -0.012, -0.014, -0.016, -0.012, 0.008, 0.028]; // k-inf vs radius (assembly pitches)
const AXIAL_BU = [0.030, 0.014, 0.002, -0.006, -0.010, -0.011, -0.010, -0.007, -0.001, 0.007, 0.018, 0.034];

// geometry
const ASMXY = [];
WIDTHS.forEach((w, row) => { for (let i = 0; i < w; i++) ASMXY.push([(17 - w) / 2 + i, row]); });
const NB = new Int16Array(NA * 4);
ASMXY.forEach(([c, r], a) => [[c - 1, r], [c + 1, r], [c, r - 1], [c, r + 1]].forEach(([x, y], d) => {
  NB[a * 4 + d] = ASMXY.findIndex(p => p[0] === x && p[1] === y);
}));
const BANKS = ['SA', 'SB', 'CA', 'CB', 'CC', 'CD'];
const CTRL = ['CA', 'CB', 'CC', 'CD'];
const quad8 = (a, b) => [[a, b], [-a, b], [a, -b], [-a, -b], [b, a], [-b, a], [b, -a], [-b, -a]];
const diamond = a => [[a, 0], [-a, 0], [0, a], [0, -a]];
const square = a => [[a, a], [-a, a], [a, -a], [-a, -a]];
const ROD_LAYOUT = {
  SA: [...quad8(6, 2), ...quad8(7, 1), ...quad8(5, 3)], SB: [...quad8(6, 4), ...quad8(4, 2), ...square(1), ...square(3), ...square(5)],
  CA: [...diamond(2), ...diamond(4), ...square(2)], CB: quad8(3, 1), CC: quad8(5, 1),
  CD: [[0, 0], ...diamond(6), ...square(4)],
};
const RODDEF = [];
for (const b of BANKS) for (const [dx, dy] of ROD_LAYOUT[b]) {
  RODDEF.push({ bank: b, asm: ASMXY.findIndex(p => p[0] === MID + dx && p[1] === MID + dy) });
}

// water properties (compressed/saturated liquid fit at ~15.5 MPa)
const RT = [20, 60, 100, 150, 200, 250, 292, 305, 325, 345, 375];
const RR = [1005, 990, 965, 925, 875, 810, 742, 715, 665, 590, 450];
function rhoWater(t) {
  if (t <= RT[0]) return RR[0];
  for (let i = 1; i < RT.length; i++) if (t <= RT[i]) return RR[i - 1] + (RR[i] - RR[i - 1]) * (t - RT[i - 1]) / (RT[i] - RT[i - 1]);
  return RR[RR.length - 1];
}
// quarter-degree lookup for the per-node hot loop
const RHO_LUT = Float64Array.from({ length: 1601 }, (_, i) => rhoWater(i / 4));
const rhoLut = t => RHO_LUT[t <= 0 ? 0 : t >= 400 ? 1600 : (t * 4 + 0.5) | 0];
const cpWater = t => (t < 200 ? 4200 + Math.max(0, t - 100) * 3 : 4500 + Math.min(150, t - 200) * 12);
const sig = x => (Number.isFinite(x) ? +x.toPrecision(6) : x);
const arr = a => Array.from(a, sig);
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

const NODE_ARRAYS = ['S', 'iod', 'xe', 'pm', 'sm', 'tf', 'tc', 'hist', 'qcool', 'ox', 'strain', 'burst', 'melt', 'relf', 'dnb'];

export class Core {
  constructor() {
    for (const k of NODE_ARRAYS) this[k] = new Float64Array(N);
    for (const k of ['kmat', 'self', 'k', 'tl', 'rodf', 'pw']) this[k] = new Float64Array(N);
    this.rods = RODDEF.map(d => ({ bank: d.bank, asm: d.asm, pos: 0, stuck: false, dropped: false, v: 0 }));
    this.banks = { SA: 0, SB: 0, CA: 0, CB: 0, CC: 0, CD: 0 };
    this.latched = false;
    this.asmXY = ASMXY.map(p => p.slice());
    this.asm = new Array(NA).fill(1);
    this.axial = new Array(NZ).fill(1);
    this.quad = [0, 0, 0, 0];
    this.Q = [0, 0, 0];
    for (let a = 0; a < NA; a++) {
      const [c, r] = ASMXY[a], x = c - MID, y = r - MID, rad = Math.hypot(x, y) * 6.2 / 8.76; // zones follow the relative radius
      const i0 = Math.min(ZONE.length - 2, Math.floor(rad)), f = Math.min(1, rad - i0);
      const zone = ZONE[i0] + (ZONE[i0 + 1] - ZONE[i0]) * f + ((x + y) & 1 ? 0.008 : -0.008);
      for (let j = 0; j < NZ; j++) {
        const i = a * NZ + j;
        this.kmat[i] = K0 + zone + AXIAL_BU[j] + 0.0045 * (j - 5.5) / 5.5;
        let s = 1 - 4 * WR - 2 * WZ;
        for (let d = 0; d < 4; d++) if (NB[a * 4 + d] < 0) s += ALB_R * WR;
        if (j === 0) s += ALB_Z * WZ;
        if (j === NZ - 1) s += ALB_Z * WZ;
        this.self[i] = s;
      }
    }
    // excore weights: peripheral assemblies by quadrant
    this.qw = [];
    for (let a = 0; a < NA; a++) {
      if (![0, 1, 2, 3].some(d => NB[a * 4 + d] < 0)) continue;
      const [c, r] = ASMXY[a], x = c - MID, y = r - MID;
      [[1, -1], [-1, -1], [-1, 1], [1, 1]].forEach(([sx, sy], q) => {
        const w = (x * sx > 0 ? 1 : x === 0 ? 0.5 : 0) * (y * sy > 0 ? 1 : y === 0 ? 0.5 : 0);
        if (w) this.qw.push([q, a, w]);
      });
    }
    this.S.fill(1); this.hist.fill(1); this.tf.fill(60); this.tc.fill(60);
    this.n = 1e-9; this.C = BETAI.map((b, g) => b * this.n / (GEN * LAMI[g]));
    this.D = DF.map(() => 0);
    this.rate = 0; this.tShape = this.tSlow = this.still = 0; this.tTh = 0; this.eTh = 0; this.num = 1; this.quadRef = 1;
    this.h2 = 0; this.rel = 0;
    this.inp = { Tin: 60, flow: 0, P: 15.5e6, Tsat: 344.8, boron: 2200, cool: [0, 1, 2].map(() => ({ T: 60, cov: 1, rho: 990 })) };
    // reference shape (ARO, uniform hot) to normalise the excore detectors
    const save = this.rods.map(r => r.pos);
    this.rods.forEach(r => { r.pos = 228; }); this._rodFrac();
    for (let i = 0; i < N; i++) this.k[i] = this.kmat[i];
    this.lambda = 1;
    for (let it = 0; it < 200; it++) this._shape(1, 1.4);
    this._shapeDerived();
    // 1.165: leakage flux of the hot full-power shape relative to this uniform one
    this.quadRef = 1.165 * this._quadRaw().reduce((s, v) => s + v, 0) / 4;
    this.rods.forEach((r, i) => { r.pos = save[i]; }); this._rodFrac();
    this._refresh(this.inp, 100);
  }

  // ---------------- rods ----------------
  _rodFrac() {
    this.rodf.fill(0);
    for (const r of this.rods) {
      const z = r.pos / 228 * NZ; // tip height in nodes from the bottom
      for (let j = 0; j < NZ; j++) this.rodf[r.asm * NZ + j] = clamp(j + 1 - z, 0, 1);
    }
    this.rodDirty = false;
  }

  _shift(name, delta) {
    const b = this.banks, old = b[name];
    b[name] = clamp(old + delta, 0, 228);
    for (const r of this.rods) {
      if (r.bank !== name || r.stuck || r.dropped) continue;
      r.pos = clamp(r.pos + delta, 0, 228);
      this.rodDirty = true;
    }
  }

  moveBank(name, dir, stepsPerSec, dt) {
    if (!this.latched || !dir) return;
    this._shift(name, Math.sign(dir) * stepsPerSec * dt);
  }

  // control banks in sequence CA..CD with 100-step overlap (next starts when previous at 128)
  moveControl(dir, stepsPerSec, dt) {
    if (!this.latched || !dir) return;
    const b = this.banks, d = Math.sign(dir) * stepsPerSec * dt;
    const go = CTRL.filter((n, i) => d > 0
      ? b[n] < 228 && (i === 0 || b[CTRL[i - 1]] >= 128 - 1e-9)
      : b[n] > 0 && (i === 3 || b[CTRL[i + 1]] <= 100 + 1e-9));
    for (const n of go) this._shift(n, d);
  }

  trip() {
    this.latched = false;
    for (const n of BANKS) this.banks[n] = 0;
  }

  latch() {
    this.latched = true;
    for (const r of this.rods) { r.dropped = false; r.v = 0; }
    for (const n of BANKS) this.banks[n] = 0;
  }

  // gravity fall: accelerate, then dashpot over the bottom ~15%
  _fall(dt) {
    for (const r of this.rods) {
      if (r.stuck || (this.latched && !r.dropped) || r.pos <= 0) { r.v = 0; continue; }
      r.v = r.pos > 35 ? Math.min(140, r.v + 200 * dt) : Math.max(55, r.v - 800 * dt);
      r.pos = Math.max(0, r.pos - r.v * dt);
      this.rodDirty = true;
    }
  }

  // ---------------- neutronics ----------------
  // coolant temperature/density per node and node k-inf from all feedbacks
  _nodeK(inp) {
    const { Tin, flow, P, Tsat, boron, cool } = inp;
    const { qcool, k, tl, kmat, rodf, xe, sm, tf, S } = this;
    const w = flow / (flow + 500);                 // forced flow: enthalpy rise; else plant node temps
    const mdot = Math.max(flow, 100) / NA, cp = cpWater(Tin);
    const hfg = 2.3e6 * Math.pow(Math.max(0.02, 1 - P / 22.1e6), 0.38);
    const rhoV = Math.max(0.5, 6e-6 * P);
    const sqRef = Math.sqrt(565.15);
    let D = 0, xw = 0, ww = 0, dop = 0, cet = 0, cetW = 0;
    for (let a = 0; a < NA; a++) {
      let q = 0, rl = 0;
      for (let j = 0; j < NZ; j++) {
        const i = a * NZ + j, c = cool[j >> 2];
        const cov = clamp(c.cov * 4 - (j & 3), 0, 1);
        const half = 0.5 * qcool[i];
        let T = Tin + (q + half) / (mdot * cp), x = 0;
        q += qcool[i];
        if (T > Tsat) { x = Math.min(1, cp * (T - Tsat) / hfg); T = Tsat; }
        T = w * T + (1 - w) * c.T;
        rl = rhoLut(T < Tsat ? T : Tsat);
        const al = x > 0 ? x / (x + (1 - x) * rhoV / rl) : 0;
        const rho = (w * (rl * (1 - al) + rhoV * al) + (1 - w) * c.rho) * cov + rhoV * (1 - cov);
        tl[i] = cov > 0 ? T : c.T;
        const dr = rho - 692;
        const rootTf = Math.sqrt(tf[i] + 273.15);
        const ki = kmat[i] + MA * dr - MB * dr * dr
          - AB * boron * (1 + 1.0 * (rho / 715 - 1))
          - KD * (rootTf - sqRef)
          - WXE * xe[i] / XREF - WSM * sm[i] / SMREF - WROD * rodf[i];
        k[i] = ki < 0.2 ? 0.2 : ki;
        const imp = S[i] * S[i] / k[i];
        D += imp; xw += imp / k[i] * xe[i]; ww += imp / k[i];
        dop += imp / k[i] * this.pw[i] / rootTf;
        if (j === NZ - 1) {
          const tout = w * Math.min(Tsat, Tin + q / (mdot * cp)) + (1 - w) * c.T;
          const t = cov >= 1 ? tout : cov * tout + (1 - cov) * this.tc[i]; // superheat when uncovered
          cet += t * this.pw[i]; cetW += this.pw[i];
        }
      }
    }
    this.cet = cet / cetW;
    this.xenon = -WXE * 1e5 * (xw / ww) / XREF;
    this.rho = 1 - D / this.num;
    // d(rho)/d(fission energy): Doppler for adiabatic fuel heating inside the kinetics substeps
    this.dopRate = KD * 0.5 * dop / ww * P0 * FISSFRAC / (N * CF);
  }

  // SOR sweeps of the source equation, then adjoint-weighted eigenvalue
  _shape(sweeps, om) {
    const { S, k, self } = this;
    for (let it = 0; it <= sweeps; it++) {
      const last = it === sweeps;
      let num = 0, den = 0, sum = 0;
      for (let a = 0; a < NA; a++) {
        const n0 = NB[a * 4], n1 = NB[a * 4 + 1], n2 = NB[a * 4 + 2], n3 = NB[a * 4 + 3];
        for (let j = 0; j < NZ; j++) {
          const i = a * NZ + j;
          let nb = 0;
          if (n0 >= 0) nb += S[n0 * NZ + j];
          if (n1 >= 0) nb += S[n1 * NZ + j];
          if (n2 >= 0) nb += S[n2 * NZ + j];
          if (n3 >= 0) nb += S[n3 * NZ + j];
          nb *= WR;
          if (j > 0) nb += WZ * S[i - 1];
          if (j < NZ - 1) nb += WZ * S[i + 1];
          if (last) {
            num += S[i] * (self[i] * S[i] + nb); den += S[i] * S[i] / k[i]; sum += S[i];
          } else {
            const d = this.lambda - k[i] * self[i];
            S[i] = (1 - om) * S[i] + om * k[i] * nb / (d > 0.05 ? d : 0.05);
          }
        }
      }
      if (last) {
        this.lambda = num / den;
        const f = N / sum;
        for (let i = 0; i < N; i++) S[i] *= f;
        this.num = num * f * f;
        this.rho = 1 - 1 / this.lambda;
      }
    }
  }

  _shapeDerived() {
    const { S, pw } = this;
    pw.set(S);
    let peak = 0, top = 0;
    this.axial.fill(0);
    for (let a = 0; a < NA; a++) {
      let s = 0;
      for (let j = 0; j < NZ; j++) {
        const v = pw[a * NZ + j];
        s += v; this.axial[j] += v / NA;
        if (v > peak) peak = v;
        top += j >= NZ / 2 ? v : -v;
      }
      this.asm[a] = s / NZ;
    }
    this.ao = 100 * top / N;
    this.fq = peak * 1.08; // includes pin peaking
  }

  _quadRaw() {
    const q = [0, 0, 0, 0];
    for (const [i, a, w] of this.qw) q[i] += w * this.asm[a];
    return q;
  }

  // ---------------- kinetics ----------------
  _kinetics(dt) {
    const src = SOURCE + 1e-4 * this.decay / P0; // installed source + photoneutrons
    const C = this.C;
    let left = dt, rho = this.rho, integ = 0;
    const n0 = this.n;
    for (let s = 0; left > 1e-12 && s < 4000; s++) {
      const ex = rho - BETA;
      let h = left;
      if (rho > 0.4 * BETA) h = Math.min(left, 0.02, 0.1 * GEN / Math.max(Math.abs(ex), 0.3 * BETA));
      if (s === 3999) h = left;
      let a = 0, b = 0;
      for (let g = 0; g < 6; g++) {
        const d = 1 + h * LAMI[g];
        a += LAMI[g] * h * BETAI[g] / GEN / d;
        b += LAMI[g] * C[g] / d;
      }
      const den = Math.max(1 / h - ex / GEN - a, 0.2 / h);
      const n = (this.n / h + b + src) / den;
      for (let g = 0; g < 6; g++) C[g] = (C[g] + h * BETAI[g] / GEN * n) / (1 + h * LAMI[g]);
      this.n = n;
      integ += n * h; left -= h;
      rho -= this.dopRate * n * h;
    }
    this.nbar = integ / dt;
    const raw = Math.log(this.n / n0) / dt;
    this.rate += (raw - this.rate) * (1 - Math.exp(-dt / 0.5));
  }

  // ---------------- heat transfer ----------------
  // implicit two-node (fuel, clad) solve per node; conserves energy exactly
  _thermal(dt, inp, fission, decayW) {
    const { flow, P, Tsat, cool } = inp;
    const { tf, tc, tl, pw, hist, qcool } = this;
    const g = Math.max(flow, 0) / FLOW0, hf = (31000 * Math.pow(g, 0.8) + 600) * NODE_AREA;
    const hsteam = (20 + 600 * Math.pow(g, 0.8)) * NODE_AREA;
    const fP = P > 2e6 ? 1 + 0.4 * (1 - P / 15.5e6) : 0.5 + 0.425 * P / 1e6;
    const chf0 = 3.2e6 * (0.3 + 0.7 * Math.sqrt(g)) * fP;
    const a = CF / dt, b = CC / dt;
    const Q = [0, 0, 0];
    let dnbr = 99, tfs = 0, tfm = 0, tcm = 0, h2 = 0;
    for (let i = 0; i < N; i++) {
      const j = i % NZ, z = j >> 2, c = cool[z];
      const cov = clamp(c.cov * 4 - (j & 3), 0, 1);
      const pf = fission * pw[i] / N, pd = decayW * hist[i] / N;
      const gam = 0.026 * pf * cov;          // gamma heating straight into water
      const pfuel = pf - gam + pd;
      const T = tl[i], Tw = tc[i];
      // surface heat flux vs critical heat flux
      const chf = chf0 * Math.max(0.2, 1 + 0.008 * Math.min(40, Tsat - T));
      const qq = (pf + pd) * 1.3 / NODE_AREA;
      if (cov > 0.5) {
        const r = chf / (qq + 1);
        if (r < dnbr) dnbr = r;
        if (r < 1) this.dnb[i] = 1;
        else if (dt > 1e6) this.dnb[i] = 0;
        else if (this.dnb[i] && r > 2 && Tw < Tsat + 80) this.dnb[i] = 0;
      }
      let hl = this.dnb[i] ? 2000 * NODE_AREA : hf, hb = 0;
      if (!this.dnb[i] && Tw > Tsat) hb = 4000 * Math.min(25, Tw - Tsat) * NODE_AREA; // nucleate boiling
      hl *= cov; hb *= cov;
      let hs = (1 - cov) * hsteam;
      if (cov < 1 && Tw > 500) { // radiation from exposed rods
        const t1 = Tw + 273.15, t2 = c.T + 273.15;
        hs += (1 - cov) * 5.67e-8 * 0.02 * NODE_AREA * (t1 * t1 + t2 * t2) * (t1 + t2);
      }
      const H = hl + hb + hs, Ts = (hl * T + hb * Tsat + hs * c.T) / H;
      // zirconium-steam reaction (Baker-Just), w = mg Zr reacted per cm2
      let qox = 0;
      if (Tw > 700 && dt < 1e6 && this.ox[i] * NODE_AREA * 1e-2 < ZR_NODE) {
        const w0 = this.ox[i], Tk = Math.min(Tw, 2200) + 273.15;
        let w1 = Math.sqrt(w0 * w0 + 3.33e7 * Math.exp(-22911 / Tk) * dt);
        // bounded per step by clad mass and by available steam
        w1 = Math.min(w1, w0 + 2 * dt, ZR_NODE / (NODE_AREA * 1e-2));
        const kg = (w1 - w0) * NODE_AREA * 1e-2; // mg/cm2 * m2 -> kg
        this.ox[i] = w1; qox = kg * 6.5e6 / dt; h2 += kg * 0.0442;
      }
      const g1 = GGAP, a11 = a + g1, a22 = b + g1 + H, det = a11 * a22 - g1 * g1;
      const r1 = a * tf[i] + pfuel, r2 = b * tc[i] + H * Ts + qox;
      const f = (r1 * a22 + g1 * r2) / det, cl = (a11 * r2 + g1 * r1) / det;
      tf[i] = f; tc[i] = cl;
      const q = H * (cl - Ts) + gam;
      qcool[i] = q; Q[z] += q;
      tfs += f;
      if (f > tfm) tfm = f;
      if (cl > tcm) tcm = cl;
      if ((cl > 700 || f > 1500) && dt < 1e6) this._damage(i, dt, P, cl, f);
    }
    this.Q = Q; this.pth = Q[0] + Q[1] + Q[2];
    this.dnbr = dnbr; this.tFuelAvg = tfs / N; this.tFuelMax = tfm; this.tClad = tcm;
    this.h2 += h2;
  }

  /** Damaged fuel swapped for sound fuel. */
  repair() { for (const k of ['strain', 'burst', 'melt', 'relf', 'ox']) this[k].fill(0); this.failed = this.melted = this.rel = 0; }

  // irreversible damage and fission product release
  _damage(i, dt, P, Tc, Tf) {
    if (Tc > 700) {
      // creep strain to burst; rod gas pressure helps when the system is depressurised
      const Tb = 800 + 100 * Math.min(1, P / 15.5e6);
      this.strain[i] += dt / (60 * Math.exp((Tb - Tc) / 45));
    }
    if (this.strain[i] >= 1 || Tc > 1200 || Tf > 2200) this.burst[i] = 1;
    if (Tf > 2800 || Tc > 2500) { this.melt[i] = 1; this.burst[i] = 1; }
    let want = this.burst[i] ? 0.05 : 0; // gap inventory
    if (this.burst[i] && Tf > 1500) want = Math.max(want, Math.min(1, this.relf[i] + dt * 2e-4 * Math.exp((Tf - 1500) / 300)));
    if (this.melt[i]) want = 1;
    if (want > this.relf[i]) { this.rel += (want - this.relf[i]) / N; this.relf[i] = want; }
  }

  // ---------------- fission products ----------------
  _poisons(dt, n) {
    const { iod, xe, pm, sm, pw } = this;
    const eI = Math.exp(-LI * dt), ePm = Math.exp(-LPM * dt);
    for (let i = 0; i < N; i++) {
      const p = n * pw[i];
      const i0 = iod[i], i1 = YI * p / LI + (i0 - YI * p / LI) * eI;
      const lx = LX + SX * p, xs = (YX * p + LI * 0.5 * (i0 + i1)) / lx;
      xe[i] = xs + (xe[i] - xs) * Math.exp(-lx * dt);
      iod[i] = i1;
      const pm0 = pm[i], pm1 = YPM * p / LPM + (pm0 - YPM * p / LPM) * ePm;
      const made = pm0 - pm1 + YPM * p * dt; // Pm decayed into Sm
      const ls = SSM * p;
      sm[i] = ls * dt > 1e-9 ? made / (ls * dt) + (sm[i] - made / (ls * dt)) * Math.exp(-ls * dt) : sm[i] + made;
      pm[i] = pm1;
    }
  }

  setPoisons(mode) {
    const n = this.n > 0.02 ? this.n : 1;
    for (let i = 0; i < N; i++) {
      const p = n * this.pw[i];
      if (mode === 'clean') { this.iod[i] = this.xe[i] = this.pm[i] = this.sm[i] = 0; continue; }
      this.iod[i] = YI * p / LI;
      this.xe[i] = (YI + YX) * p / (LX + SX * p);
      this.pm[i] = YPM * p / LPM;
      this.sm[i] = SMREF;
    }
    this._refresh(this.inp, 4);
  }

  _decayStep(dt, n) {
    let d = 0;
    for (let g = 0; g < DF.length; g++) {
      const e = Math.exp(-DLAM[g] * dt);
      this.D[g] = this.D[g] * e + DF[g] * n * (1 - e);
      d += this.D[g];
    }
    this.decay = P0 * d;
  }

  // spatial distribution of the fission-product inventory follows the power history
  _history(dt, n) {
    if (n <= 0.01) return;
    const f = 1 - Math.exp(-dt / 3600);
    for (let i = 0; i < N; i++) this.hist[i] += (this.pw[i] - this.hist[i]) * f;
  }

  // advance xenon/iodine/samarium/decay heat at the present power with large steps
  ageXenon(seconds) {
    for (let left = seconds; left > 1e-9;) {
      const h = Math.min(left, 600);
      // shut down: let the neutron level die away; otherwise hold power
      if (this.rho < -0.005) for (let t = 0; t < h; t += 10) this._kinetics(Math.min(10, h - t));
      this._poisons(h, this.n);
      this._decayStep(h, this.n);
      this._history(h, this.n);
      this._refresh(this.inp, 2);
      left -= h;
    }
  }

  // recompute feedbacks, flux shape and dependent outputs without advancing time
  _refresh(inp, iters) {
    for (let it = 0; it < iters; it++) { this._nodeK(inp); this._shape(2, 1.4); this._shapeDerived(); }
    this._nodeK(inp);
    this._tally();
    this._outputs();
  }

  settle(powerFrac, inp) {
    this.inp = inp;
    let n = Math.max(powerFrac, 1e-10);
    for (let it = 0; it < 60; it++) {
      this.n = this.nbar = n;
      this.D = DF.map(f => f * n);
      this.decay = P0 * n * DFSUM;
      this.hist.set(this.pw);
      for (let i = 0; i < N; i++) {
        const p = powerFrac > 1e-6 ? n * this.pw[i] : 0;
        this.iod[i] = YI * p / LI;
        this.xe[i] = (YI + YX) * p / (LX + SX * p);
        if (p > 0) { this.pm[i] = YPM * p / LPM; this.sm[i] = SMREF; }
      }
      this._thermal(1e12, inp, P0 * FISSFRAC * n, this.decay);
      this.h2 = 0;
      this._nodeK(inp);
      this._shape(2, 1.4);
      this._shapeDerived();
      // a shut down core sits at its subcritical multiplication level
      if (powerFrac <= 1e-6 && this.rho < 0) n = GEN * SOURCE / -this.rho;
    }
    this.n = this.nbar = n;
    this.C = BETAI.map((b, g) => b * n / (GEN * LAMI[g]));
    this.rate = 0; this.tShape = this.tSlow = 0; this.tTh = this.eTh = 0;
    this._nodeK(inp);
    this._tally();
    this._outputs();
  }

  _outputs() {
    const n = this.n;
    this.power = n;
    this.decay = P0 * this.D.reduce((s, v) => s + v, 0);
    const per = Math.abs(this.rate) < 1 / 999 ? Infinity : clamp(1 / this.rate, -999, 999);
    this.period = per;
    this.sur = per === Infinity ? 0 : 26.06 / per;
    const cov = this.inp.cool[2].cov;
    const raw = n * 1.25e10 * (1 + 3 * (1 - cov)); // less water in the way raises leakage counts
    this.cps = raw / (1 + raw / 2e6);
    this.irAmps = 1e-11 + 4e-4 * n;
    const q = this._quadRaw();
    let mx = 0, mean = 0;
    for (let i = 0; i < 4; i++) {
      this.quad[i] = 100 * n * q[i] / this.quadRef;
      mean += q[i] / 4; if (q[i] > mx) mx = q[i];
    }
    this.tilt = mx / mean;
  }

  _tally() {
    let failed = 0, melted = 0;
    for (let i = 0; i < N; i++) { failed += this.burst[i]; melted += this.melt[i]; }
    this.failed = failed / N; this.melted = melted / N;
  }

  step(dt, inp) {
    if (!(dt > 0)) return;
    this.inp = inp;
    this._fall(dt);
    if (this.rodDirty) { this._rodFrac(); this.still = 0; } else this.still += dt;
    // node feedback and heat transfer run every 0.1 s of sim time (every step when near prompt)
    this.tTh += dt;
    // (0.2 s while power is steady and no rod is moving: fuel answers over seconds)
    const calm = (this.latched ? this.n > 0.02 : this.rho < -0.01) && Math.abs(this.rate) < 0.002 && this.still > 0.5 && this.tClad < 450;
    const due = this.tTh >= (calm ? 0.2 : 0.1) - 1e-9 || this.rho > 0.3 * BETA;
    if (due) this._nodeK(inp);
    this._kinetics(dt);
    this._decayStep(dt, this.nbar);
    this.eTh += this.nbar * dt;
    this.h2 = 0; this.rel = 2e-10 * (this.nbar + 0.01) * dt; // tramp uranium
    if (due) { // heat for the whole interval, so energy is conserved
      this._thermal(this.tTh, inp, P0 * FISSFRAC * this.eTh / this.tTh, this.decay);
      this.tTh = this.eTh = 0;
    }
    this.tShape += dt;
    if (this.tShape >= 0.2 - 1e-9) {
      this.tSlow += this.tShape;
      if (this.tSlow >= 2 - 1e-9 || this.tClad > 600 || Math.abs(this.rate) > 0.01) { // xenon and decay heat change over hours
        this._poisons(this.tSlow, this.n);
        this._history(this.tSlow, this.n);
        this._tally(); this.tSlow = 0;
      }
      this._shape(2, 1.4);
      this._shapeDerived();
      this.tShape = 0;
    }
    this._outputs();
  }

  // ---------------- persistence ----------------
  save() {
    const o = {
      n: sig(this.n), C: arr(this.C), D: arr(this.D), rate: sig(this.rate), tShape: sig(this.tShape), tSlow: sig(this.tSlow), tTh: sig(this.tTh), eTh: sig(this.eTh),
      lambda: sig(this.lambda), num: sig(this.num), latched: this.latched,
      banks: Object.fromEntries(BANKS.map(b => [b, sig(this.banks[b])])),
      rods: this.rods.map(r => [sig(r.pos), sig(r.v), r.stuck ? 1 : 0, r.dropped ? 1 : 0]),
      inp: JSON.parse(JSON.stringify(this.inp, (k, v) => (typeof v === 'number' ? sig(v) : v))),
    };
    for (const k of NODE_ARRAYS) o[k] = arr(this[k]);
    return o;
  }

  load(o) {
    for (const k of NODE_ARRAYS) this[k].set(o[k]);
    this.n = this.nbar = o.n;
    this.C = o.C.slice(); this.D = o.D.slice();
    this.rate = o.rate; this.tShape = o.tShape; this.tSlow = o.tSlow ?? 0; this.still = 0; this.tTh = o.tTh; this.eTh = o.eTh; this.lambda = o.lambda; this.num = o.num;
    this.latched = o.latched;
    Object.assign(this.banks, o.banks);
    o.rods.forEach(([pos, v, st, dr], i) => Object.assign(this.rods[i], { pos, v, stuck: !!st, dropped: !!dr }));
    this.inp = JSON.parse(JSON.stringify(o.inp));
    this._rodFrac();
    this._shapeDerived();
    this.decay = P0 * this.D.reduce((s, v) => s + v, 0);
    // derived outputs only: state arrays are not advanced
    this._nodeK(this.inp);
    this.Q = [0, 0, 0];
    let tfs = 0, tfm = 0, tcm = 0;
    for (let i = 0; i < N; i++) {
      this.Q[(i % NZ) >> 2] += this.qcool[i];
      tfs += this.tf[i]; tfm = Math.max(tfm, this.tf[i]); tcm = Math.max(tcm, this.tc[i]);
    }
    this.pth = this.Q[0] + this.Q[1] + this.Q[2];
    this._tally();
    this.tFuelAvg = tfs / N; this.tFuelMax = tfm; this.tClad = tcm; this.dnbr = 99; this.h2 = 0; this.rel = 0;
    this._outputs();
  }
}
