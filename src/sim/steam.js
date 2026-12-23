// Water/steam/air properties. Saturation curves come from IAPWS-IF97 tables, 1 °C grid.
import D from './steam-data.js';
const f64 = (a) => Float64Array.from(a);
export const TB = { p: f64(D.p.map(Math.log)), rf: f64(D.rf), rg: f64(D.rg), uf: f64(D.uf), ug: f64(D.ug), hf: f64(D.hf), hg: f64(D.hg), sf: f64(D.sf), sg: f64(D.sg), kl: f64(D.kl) };
// the same curves interleaved by temperature: one cache line per lookup in the hot path
const NC = 6, TAB = new Float64Array(371 * NC); for (let i = 0; i <= 370; i++) { TAB[i * NC] = TB.rf[i]; TAB[i * NC + 1] = TB.rg[i]; TAB[i * NC + 2] = TB.p[i]; TAB[i * NC + 3] = TB.kl[i]; TAB[i * NC + 4] = TB.uf[i]; TAB[i * NC + 5] = TB.ug[i]; }
export const TMAX = 370, RW = 461.5, RA = 287, CVA = 718, CPA = 1005, G = 9.81, PATM = 101325;

const lerp = (a, T) => { const t = T <= 0 ? 0 : T >= TMAX ? TMAX - 1e-9 : T; const i = t | 0; return a[i] + (a[i + 1] - a[i]) * (t - i); };
export const psat = (T) => Math.exp(lerp(TB.p, T));
export const rhof = (T) => lerp(TB.rf, T), rhog = (T) => lerp(TB.rg, T);
export const hf = (T) => lerp(TB.hf, T), hg = (T) => lerp(TB.hg, T), uf = (T) => lerp(TB.uf, T), ug = (T) => lerp(TB.ug, T);
export const klf = (T) => lerp(TB.kl, T);
export function tsat(P) {
  const l = Math.log(P); let a = 0, b = TMAX;
  if (l <= TB.p[0]) return 0; if (l >= TB.p[TMAX]) return TMAX;
  while (b - a > 1) { const m = (a + b) >> 1; if (TB.p[m] <= l) a = m; else b = m; }
  return a + (l - TB.p[a]) / (TB.p[b] - TB.p[a]);
}
/** Specific work (J/kg) of a steam expansion P1,T1,x1 -> P2 with isentropic efficiency eta. x1 = vapour mass fraction. */
export function expansionWork(P1, T1, x1, P2, eta) {
  if (P2 >= P1) return 0;
  const Ts = tsat(P1); let s1, h1;
  if (T1 > Ts + 0.5) { const dT = T1 - Ts; h1 = hg(Ts) + 2400 * dT; s1 = lerp(TB.sg, Ts) + 2400 * Math.log((T1 + 273.15) / (Ts + 273.15)); }
  else { h1 = hf(Ts) + x1 * (hg(Ts) - hf(Ts)); s1 = lerp(TB.sf, Ts) + x1 * (lerp(TB.sg, Ts) - lerp(TB.sf, Ts)); }
  const T2 = tsat(P2), sf2 = lerp(TB.sf, T2), sg2 = lerp(TB.sg, T2), x2 = (s1 - sf2) / (sg2 - sf2);
  const h2 = x2 <= 1 ? hf(T2) + x2 * (hg(T2) - hf(T2)) : hg(T2) + (T2 + 273.15) * (s1 - sg2);
  return Math.max(0, eta * (h1 - h2));
}

/**
 * Equilibrium state of water mass M and air mass A (air-equivalent) in volume V at temperature T.
 * Results land in `S` (no allocation). One smooth expression covers gas-filled, partly filled and
 * liquid-full (compressed) volumes, so a pipe can fill to solid without a special case.
 */
export const S = { P: 0, U: 0, Ml: 0, Mv: 0, Vg: 0, rl: 1000, rg: 1, pv: 0 };
export function evalState(M, A, V, T) {
  const t = T < 0 ? 0 : T > TMAX ? TMAX : T, i = t >= TMAX ? TMAX - 1 : t | 0, f = t - i;
  const o = i * NC, g = 1 - f, TK = T + 273.15, rf = TAB[o] * g + TAB[o + 6] * f, rg = TAB[o + 1] * g + TAB[o + 7] * f, ps = Math.exp(TAB[o + 2] * g + TAB[o + 8] * f), k = TAB[o + 3] * g + TAB[o + 9] * f;
  // 40·V stands for dissolved gas and pipe elasticity: it rounds the corner where the last bubble collapses
  const a = A * RA * TK + (M > 0.3 * V * rf ? 40 * V : 0), V0 = M / rf, d = V - V0;
  const q = Math.sqrt(d * d + 4 * V0 * k * a);
  let y = d > 0 ? (2 * a) / (d + q + 1e-30) : V0 > 0 ? (q - d) / (2 * V0 * k) : 0;
  let Vg = V - V0 * (1 - k * y);
  if (Vg < 0) Vg = 0;
  if (d > 0) Vg = Math.min(V, Vg / (1 - rg / rf));
  let Mv = rg * Vg, over = T - t;
  let ufT = TAB[o + 4] * g + TAB[o + 10] * f + 9000 * over, ugT = TAB[o + 5] * g + TAB[o + 11] * f;
  if (Mv >= M) { // all vapour, saturated to superheated: real-gas blend between ideal gas and the saturation line
    const x = Math.min(1, M / (V * rg)), Zg = ps / (rg * RW * (t + 273.15));
    const pv = (M / V) * RW * TK * (1 - (1 - Zg) * x);
    S.P = pv + A * RA * TK / V; S.pv = pv; S.Ml = 0; S.Mv = M; S.Vg = V; S.rl = rf; S.rg = Math.max(1e-6, (M + A) / V);
    S.U = M * (2375e3 + 1410 * T + 0.25 * T * T + (ugT - 2375e3 - 1410 * t - 0.25 * t * t) * x) + A * CVA * T;
    return S;
  }
  if (over > 0) ugT += 1800 * over;
  S.P = ps + y; S.pv = ps; S.Ml = M - Mv; S.Mv = Mv; S.Vg = Vg;
  S.rl = rf * (1 + k * y); S.rg = Vg > 1e-9 ? rg + A / Vg : rg;
  S.U = (M - Mv) * ufT + Mv * ugT + A * CVA * T;
  return S;
}
/** Temperature for given internal energy; leaves the matching state in S. */
export const DT = { u: 1, p: 0 }; // dU/dT and dP/dT found while solving
export function solveT(M, A, V, U, T0) {
  let T = T0, c = 0, at = 1e9; const cmin = 400 * M + 300 * A + 1;
  for (let n = 0; n < 30; n++) {
    if (Math.abs(T - at) > 0.02 || n > 6) { // slope is only refreshed when the temperature has really moved
      evalState(M, A, V, T + 0.01); const u2 = S.U, p2 = S.P; evalState(M, A, V, T);
      c = (u2 - S.U) * 100; DT.u = c > 1 ? c : 1; DT.p = (p2 - S.P) * 100; if (c < cmin) c = cmin; at = T;
    } else evalState(M, A, V, T);
    let dT = (U - S.U) / c; if (dT < 2e-6 && dT > -2e-6) return T;
    if (dT > 40) dT = 40; else if (dT < -40) dT = -40;
    T += dT; if (T < 0) { if (T - dT <= 0) { evalState(M, A, V, 0); return 0; } T = 0; } else if (T > 2500) { if (T - dT >= 2500) { evalState(M, A, V, 2500); return 2500; } T = 2500; }
  }
  evalState(M, A, V, T);
  return T;
}
