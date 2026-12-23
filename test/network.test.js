import test from 'node:test';
import assert from 'node:assert/strict';
import { Network } from '../src/sim/network.js';
import { evalState, solveT, S, tsat, psat } from '../src/sim/steam.js';
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m ?? ''} ${a} vs ${b}`);
const totals = (n) => n.nodes.reduce((s, x) => x.fixed ? s : [s[0] + x.M, s[1] + x.A, s[2] + x.U, s[3] + x.B], [0, 0, 0, 0]);

test('state equation inverts over gas, two-phase, solid', () => {
  for (const [M, A, T] of [[1, 1, 30], [700, 0, 300], [990, 0.001, 30], [997, 0, 30], [20, 0, 290], [0.5, 0, 150], [500, 5, 180]]) {
    const u = evalState(M, A, 1, T).U, p = S.P; near(solveT(M, A, 1, u, 100), T, 1e-3); near(S.P / p, 1, 0.01);
  }
  near(tsat(psat(284)), 284, 1e-6);
});
test('an empty pipe takes real time to fill, pushes its air out, and conserves mass', () => {
  const n = new Network();
  n.node('TK', { V: 200, zb: 0, H: 8, fill: 0.8, ppm: 1000 }); n.node('PIPE', { V: 5, zb: 2, H: 0.4, fill: 0, pipe: 1 }); n.node('RX', { V: 200, zb: 0, H: 8, fill: 0.1 });
  n.junc('P', 'TK', 'PIPE', { D: 0.25, check: 1, pump: { h0: 60, hr: 45, q0: 0.1 } }).n = 1;
  const out = n.junc('O', 'PIPE', 'RX', { D: 0.25, za: 1, zb: 1 });
  n.junc('V', 'RX', 'TK', { D: 0.3, za: 1, zb: 1 });
  const t0 = totals(n); let tFill = 0, wEarly = null;
  for (let t = 0; t < 200; t += 0.05) { n.step(0.05); if (t > 2 && wEarly === null) wEarly = out.w * out.ml; if (!tFill && n.N.PIPE.lvl > 0.95) tFill = t; }
  assert.ok(tFill > 10 && tFill < 120, `fill time ${tFill}`); assert.ok(wEarly < 1, `no liquid out early ${wEarly}`);
  assert.ok(out.w > 50 && out.ml > 0.99, `flow ${out.w} ${out.ml}`);
  const t1 = totals(n); for (const i of [0, 1, 3]) near(t1[i] / t0[i], 1, 1e-6, 'conservation ' + i);
});
test('heated loop below a cooler circulates by itself', () => {
  const n = new Network();
  n.node('H', { V: 5, zb: 0, H: 4, fill: 1, T: 100, P: 5e6 }); n.node('T', { V: 2, zb: 4, H: 6, fill: 1, T: 100, P: 5e6 }); n.node('C', { V: 5, zb: 4, H: 6, fill: 1, T: 100, P: 5e6 }); n.node('D', { V: 5, zb: 0, H: 4, fill: 1, T: 100, P: 5e6 });
  n.node('PZ', { V: 3, zb: 8, H: 3, fill: 0.5, T: 264, air: 0 });
  n.junc('a', 'H', 'T', { D: 0.5, za: 1 }); n.junc('b', 'T', 'C', { D: 0.5, za: 1, zb: 1 }); n.junc('c', 'C', 'D', { D: 0.5, zb: 1 }); n.junc('d', 'D', 'H', { D: 0.5 }); n.junc('s', 'T', 'PZ', { D: 0.2, za: 1 });
  for (let t = 0; t < 3000; t += 0.1) { n.N.H.Q = 5e6; n.N.C.Q = -5e6 + (100 - n.N.C.T) * 2e4; n.step(0.1); }
  assert.ok(n.J.a.w > 20, `natural circulation ${n.J.a.w}`); near(n.J.a.w, n.J.c.w, 0.1); assert.ok(n.iters < 5);
});
test('high-pressure vessel blows down through a break and flashes', () => {
  const n = new Network(); n.node('V', { V: 50, zb: 0, H: 10, fill: 1, T: 290, P: 15e6 }); n.node('CT', { V: 40000, zb: -5, H: 50, T: 40 });
  n.junc('brk', 'V', 'CT', { D: 0.2, L: 1, choke: 1 }); let e = 0; const t0 = totals(n);
  for (let t = 0; t < 200; t += 0.05) { n.step(0.05); if (t < 1) e = Math.max(e, n.J.brk.w); }
  assert.ok(e > 800 && e < 6000, `break flow ${e}`); near(n.N.V.P, n.N.CT.P, 6e4); assert.ok(n.N.CT.P > 1.1e5); near(totals(n)[2] / t0[2], 1, 1e-6);
});
