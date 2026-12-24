import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../src/sim/core.js';

const inp = (boron, temps, { flow = 23000, P = 15.5e6, Tsat = 344.8, cov = 1, Tin = temps[0] - 7 } = {}) =>
  ({ Tin, flow, P, Tsat, boron, cool: temps.map(T => ({ T, cov, rho: T < 100 ? 990 : T < 300 ? 742 : 712 })) });
const hfp = b => inp(b, [301, 312, 324], { Tin: 295.6 });
const hzp = b => inp(b, [303, 303, 303], { Tin: 303 });
const cold = b => inp(b, [60, 60, 60], { Tin: 60, flow: 7000, P: 3e6, Tsat: 234 });

const place = (c, f) => { c.rods.forEach(r => { r.pos = f(r.bank); }); c._rodFrac(); };
const aro = () => 228;
const pcm = (c, p, i) => { c.settle(p, i); return c.rho * 1e5; };
function critBoron(c, p, make) {
  let b = 1000;
  for (let i = 0; i < 6; i++) b += pcm(c, p, make(b)) / 8;
  return b;
}
const atPower = () => {
  const c = new Core();
  place(c, aro); c.latched = true;
  const b = critBoron(c, 1, hfp);
  c.settle(1, hfp(b));
  return { c, b };
};
const run = (c, i, seconds, dt = 0.05) => { for (let t = 0; t < seconds - dt / 2; t += dt) c.step(dt, i); };

test('layout', () => {
  const c = new Core();
  assert.equal(c.asmXY.length, 241);
  assert.equal(c.rods.length, 89);
  assert.equal(new Set(c.rods.map(r => r.asm)).size, 89);
  assert.ok(c.rods.every(r => r.asm >= 0));
});

test('critical boron, coefficients, rod worth, cold shutdown', () => {
  const { c, b } = atPower();
  assert.ok(b > 1050 && b < 1200, `HFP boron ${b}`);
  assert.ok(Math.max(...c.asm) > 1.1 && Math.max(...c.asm) < 1.4, 'radial peak');
  assert.ok(Math.abs(c.ao) < 10, `ao ${c.ao}`);
  assert.ok(c.tFuelAvg > 650 && c.tFuelAvg < 750, `Tf ${c.tFuelAvg}`);
  assert.ok(c.dnbr > 1.8, `dnbr ${c.dnbr}`);
  assert.ok(c.quad.every(q => Math.abs(q - 100) < 3), `quad ${c.quad}`);
  assert.ok(c.xenon < -2500 && c.xenon > -3000, `xe ${c.xenon}`);

  const hot = c.tf.slice(), r = c.rho;
  c.tf.fill(303); c._nodeK(c.inp);
  const doppler = (r - c.rho) * 1e5;
  assert.ok(doppler < -1050 && doppler > -1400, `doppler ${doppler}`);
  c.tf.set(hot);

  place(c, n => (n === 'CD' ? 150 : 228));
  const bz = critBoron(c, 1e-8, hzp);
  assert.ok(bz > 1500 && bz < 1680, `HZP boron ${bz}`);

  place(c, aro);
  const mtc = ppm => (pcm(c, 1e-8, inp(ppm, [307, 307, 307], { Tin: 307 })) - pcm(c, 1e-8, inp(ppm, [303, 303, 303], { Tin: 303 }))) / 4;
  const m0 = mtc(0), m19 = mtc(1900);
  assert.ok(m0 < -35 && m0 > -50, `MTC0 ${m0}`);
  assert.ok(m19 < -2 && m19 > -10, `MTC1900 ${m19}`);
  const bw = (pcm(c, 1e-8, hzp(1100)) - pcm(c, 1e-8, hzp(1000))) / 100;
  assert.ok(bw < -7.5 && bw > -10, `boron worth ${bw}`);

  const out = pcm(c, 1e-8, hzp(1500));
  place(c, () => 0);
  const worth = out - pcm(c, 1e-8, hzp(1500));
  assert.ok(worth > 8000 && worth < 9800, `rod worth ${worth}`);
  assert.ok(pcm(c, 1e-8, cold(2000)) < -5000);
  place(c, n => (n[0] === 'S' ? 228 : 0));
  assert.ok(pcm(c, 1e-8, cold(2000)) < -1000);
});

test('steady state conserves energy', () => {
  const { c, b } = atPower();
  const i = hfp(b), energy = () => c.tf.reduce((s, v) => s + v, 0) * 40 * 310 * 1.148 + c.tc.reduce((s, v) => s + v, 0) * 9.6 * 330 * 1.148;
  run(c, i, 2);
  const e0 = energy();
  let made = 0, out = 0;
  for (let k = 0; k < 400; k++) {
    c.step(0.05, i);
    made += (4590e6 * (1 - 0.065) * c.nbar + c.decay) * 0.05; // decay fraction ~0.065
    out += c.pth * 0.05;
  }
  assert.ok(Math.abs(made - out - (energy() - e0)) / made < 1e-3, `balance ${(made - out - energy() + e0) / made}`);
  assert.ok(Math.abs(c.pth / 4590e6 - 1) < 0.02, `pth ${c.pth}`);
  assert.ok(Math.abs(c.power - 1) < 0.02, `power ${c.power}`);
});

test('trip, decay heat curve, xenon peak', () => {
  const { c, b } = atPower();
  c.trip();
  const i = hfp(b);
  run(c, i, 2.6);
  assert.ok(c.rods.every(r => r.pos === 0), 'rods in');
  c.moveBank('SA', 1, 1, 1);
  assert.equal(c.banks.SA, 0, 'unlatched rods do not withdraw');
  const at = [];
  run(c, i, 7.4, 0.1); at.push(c.decay / 4590e6); // 10 s
  run(c, i, 590, 0.1);
  c.ageXenon(3000); at.push(c.decay / 4590e6);    // 1 h
  assert.ok(c.power < 1e-3, `power ${c.power}`);
  let worst = c.xenon, tPeak = 1;
  for (let h = 2; h <= 24; h++) {
    c.ageXenon(3600);
    if (c.xenon < worst) { worst = c.xenon; tPeak = h; }
  }
  at.push(c.decay / 4590e6);                      // 1 day
  assert.ok(at[0] > 0.045 && at[0] < 0.056, `10 s ${at[0]}`);
  assert.ok(at[1] > 0.011 && at[1] < 0.015, `1 h ${at[1]}`);
  assert.ok(at[2] > 0.004 && at[2] < 0.006, `1 d ${at[2]}`);
  assert.ok(tPeak >= 6 && tPeak <= 11, `peak at ${tPeak} h`);
  assert.ok(worst < -3800, `peak ${worst}`);
});

test('subcritical multiplication and inhour period', () => {
  const c = new Core();
  c.latched = true;
  const level = f => { place(c, f); c.settle(0, hzp(1500)); return { n: c.n, rho: c.rho, cps: c.cps }; };
  const far = level(() => 0), near = level(n => (n[0] === 'S' ? 228 : 0));
  assert.ok(far.cps > 5 && far.cps < 60, `cps ${far.cps}`);
  assert.ok(near.n > far.n && Math.abs(far.n * far.rho / (near.n * near.rho) - 1) < 0.02);
  run(c, hzp(1500), 20, 0.1);
  assert.ok(Math.abs(c.n / near.n - 1) < 0.02, 'source level is stationary');

  place(c, aro);
  const bc = critBoron(c, 2e-6, hzp);
  c.settle(2e-6, hzp(bc));
  const i = hzp(bc - 12); // about +95 pcm
  run(c, i, 150, 0.1);
  const T = c.period, beta = [0.000215, 0.001424, 0.001274, 0.002568, 0.000748, 0.000273];
  const lam = [0.0124, 0.0305, 0.111, 0.301, 1.14, 3.01];
  const rho = 2e-5 / T + beta.reduce((s, v, g) => s + v / (1 + lam[g] * T), 0);
  assert.ok(Math.abs(rho / c.rho - 1) < 0.08, `inhour ${rho} vs ${c.rho}, T ${T}`);
});

test('superprompt excursion stays finite and self-limits', () => {
  const c = new Core();
  c.latched = true;
  place(c, aro);
  const bc = critBoron(c, 2e-6, hzp);
  c.settle(2e-6, hzp(bc));
  let peak = 0;
  for (let k = 0; k < 50; k++) { c.step(0.1, hzp(bc - 130)); peak = Math.max(peak, c.power); }
  assert.ok(Number.isFinite(c.power) && peak > 0.1 && c.tFuelMax < 2800, `${peak} ${c.tFuelMax}`);
});

test('uncovered core heats up, oxidises and releases activity', () => {
  const { c, b } = atPower();
  c.trip();
  run(c, hfp(b), 100, 0.1);
  const dry = inp(b, [300, 320, 350], { flow: 0, P: 7e6, Tsat: 286, cov: 0 });
  let h2 = 0, rel = 0, hottest = 0;
  for (let k = 0; k < 8000; k++) { c.step(0.1, dry); h2 += c.h2; rel += c.rel; hottest = Math.max(hottest, c.tClad); }
  assert.ok(hottest > 1150, `clad ${hottest}`);
  assert.ok(h2 > 10 && c.failed > 0.1 && rel > 0.005, `h2 ${h2} failed ${c.failed} rel ${rel}`);
  const failed = c.failed;
  run(c, hfp(b), 100, 0.1);
  assert.ok(c.failed >= failed && c.tClad < 600, 'reflood cools, damage persists');
});

test('rods: individual stuck and dropped, control bank overlap', () => {
  const c = new Core();
  c.latch();
  c.rods[0].stuck = true;
  for (let k = 0; k < 100; k++) c.moveBank('SA', 1, 1, 1);
  assert.equal(c.rods[0].pos, 0);
  assert.equal(c.rods[1].pos, 100);
  for (let k = 0; k < 200; k++) c.moveControl(1, 1, 1);
  assert.deepEqual([c.banks.CA, c.banks.CB, c.banks.CC], [200, 72, 0]);
});

test('save/load round trip', () => {
  const { c, b } = atPower();
  run(c, hfp(b), 3);
  const s = JSON.parse(JSON.stringify(c.save()));
  const d = new Core();
  d.load(s);
  assert.deepEqual(d.save(), s);
  run(c, hfp(b), 2); run(d, hfp(b), 2);
  assert.ok(Math.abs(c.power - d.power) < 1e-4);
});

test('timing budget', () => {
  const { c, b } = atPower();
  const i = hfp(b);
  run(c, i, 10);
  const t = process.hrtime.bigint();
  for (let k = 0; k < 4000; k++) c.step(0.05, i);
  const ms = Number(process.hrtime.bigint() - t) / 1e6 / 4000;
  assert.ok(ms <= 0.25, `${ms} ms/step`);
});
