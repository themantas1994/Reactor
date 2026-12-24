import test from 'node:test';
import assert from 'node:assert/strict';
import { from, run, finite } from './helpers.js';
import { METERS, ALARMS, CONTROLS } from '../src/sim/catalog.js';
import { newGrid } from '../src/sim/grid.js';
import { PROCEDURES } from '../src/ui/procedures.js';
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m}: ${a} not ${b}±${tol}`);

test('full power holds steady and balances energy', () => {
  const p = run(from('full'), 600), T = p.tags;
  assert.equal(p.s.rps, 0, p.s.tripCause); near(T['nis.pr'], 100, 3, 'power'); near(T['pzr.p'], 15.5, 0.2, 'pressure'); near(T.tavg, 312.7, 2, 'Tavg'); for (const k of [1, 2, 3, 4]) { near(T[`sg${k}.lvl`], 50, 3, 'SG level'); near(T[`sg${k}.p`], 7.8, 0.3, 'steam pressure'); near(T[`loop${k}.flow`], 5860, 100, 'loop flow'); near(T['tc' + k], 295.6, 2, 'cold leg'); near(T['th' + k], 328, 3, 'hot leg'); }
  near(T['gen.mw'], 1740, 40, 'MW'); near(T['pwr.th'], 4590, 90, 'thermal'); near(T['fw.t'], 230, 8, 'feed temperature'); near(T['house.mw'], 95, 10, 'house load');
  assert.ok(T['gen.mw'] / T['pwr.th'] > 0.37 && T['gen.mw'] / T['pwr.th'] < 0.39, 'efficiency'); near(T['ms1.flow'], T['fw1.flow'], 10, 'steam = feed');
  assert.deepEqual(finite(p), []);
  for (const k in METERS) assert.ok(k in T, 'meter without a value: ' + k); for (const g in ALARMS) for (const [id] of ALARMS[g]) assert.ok(id in p.alarms, id);
});
test('reactor trip settles at no-load temperature without safety injection', () => {
  const p = from('full'); run(p, 5); p.press('RX_TRIP'); run(p, 600); const T = p.tags;
  assert.equal(p.s.si, 0); near(T.tavg, 302, 5, 'Tavg'); assert.ok(T['nis.pr'] < 0.1); assert.ok(T['pwr.th'] > 50 && T['pwr.th'] < 180, 'decay heat ' + T['pwr.th']); assert.ok(p.alarms.A_TRIP === 1);
  p.press('ALM_ACK'); p.step(0.1); assert.equal(p.alarms.A_TRIP, 2);
});
test('reactor power follows the turbine with no rod motion', () => {
  const p = from('full'); p.ctl.ROD_SEL = 6; p.ctl.DUMP_MODE = 0; p.ctl.T_RATE = 80; p.ctl.T_LOAD = 1450; run(p, 600); near(p.tags['pwr.th'] / 4590, 1450 / 1740, 0.07, 'power follows load');
});
test('cold plant stays put; empty feed lines are empty', () => {
  const p = run(from('cold'), 600), T = p.tags; assert.ok(T.tavg < 70 && T['pzr.lvl'] > 15 && T['pzr.lvl'] < 45); assert.ok(T['FWH.lvl'] < 5 && T['FL1.lvl'] < 5); assert.deepEqual(finite(p), []);
});
test('condensate needs real time to fill 200 m³ of feed train', () => {
  const p = from('standby', [], { CDP1: 2 }); let t50 = 0, t97 = 0; run(p, 900, (q) => { if (!t50 && q.net.N.FWH.lvl > 0.5) t50 = q.time; if (!t97 && q.net.N.FWH.lvl > 0.97) t97 = q.time; }); assert.ok(t50 > 30, 'half at ' + t50); assert.ok(t97 > t50, 'full at ' + t97);
});
test('save and load continue identically', () => {
  const a = run(from('full'), 30), b = from('cold'); b.load(a.save()); run(a, 60); run(b, 60); near(a.tags['pwr.th'], b.tags['pwr.th'], 2, 'power'); near(a.tags['pzr.p'], b.tags['pzr.p'], 0.02, 'pressure');
});
test('procedures only point at things that exist', () => {
  const p = run(from('full'), 1), screens = ['core', 'rodpos', 'nis', 'primary', 'secondary', 'cooling', 'pzr', 'safety', 'turbine', 'elec', 'grid', 'trends', 'log'];
  for (const q of PROCEDURES) for (const s of q.steps) { for (const id of [s.ctl ?? []].flat()) assert.ok(id in CONTROLS || id in METERS || id in p.alarms || id in p.tags || screens.includes(id.replace('mimic:', '')) || ['RX'].includes(id), `${q.code}: ${id}`); if (s.done) assert.equal(typeof !!s.done(p), 'boolean'); }
});
test('a held feed isolation valve says why, and opens after the reset', () => {
  const p = from('standby'); run(p, 1); p.press('SI_ACT'); run(p, 5); p.set('FWIV1', 1); run(p, 15); assert.equal(p.s.act.FWIV1, 0); assert.match(p.holding('FWIV1'), /SI RESET/); assert.ok(p.log.some((l) => /FEED ISOLATION 1 held/.test(l.msg)));
  p.press('SI_RESET'); run(p, 15); assert.equal(p.s.act.FWIV1, 1); assert.equal(p.holding('FWIV1'), '');
});
test('trace activity settles low instead of building up, and an old build-up clears', () => {
  const p = run(from('full'), 10), N = p.net.N; for (const n of p.net.nodes) n.X *= 20; const before = p.net.nodes.reduce((a, n) => a + n.X, 0); N.CTMT.X = 5e-6; run(p, 1800);
  assert.ok(p.net.nodes.reduce((a, n) => a + n.X, 0) - N.CTMT.X < 0.95 * before, 'letdown cleans the water'); assert.ok(N.CTMT.X < 4.9e-6, 'filters clean the air');
});

test('the 0.2 s steps used at 240x give the same plant as 0.1 s steps', () => {
  const go = (h) => { const p = from('full'); p.s.grid = newGrid(77, 196); p.s.grid.evNext = 1e9; p.set('T_LOAD', 1400); p.set('T_RATE', 60); for (let i = 0; i < 300 / h; i++) p.step(h); return p; };
  const a = go(0.1), b = go(0.2);
  assert.ok(Math.abs(a.core.n - b.core.n) < 0.01); assert.ok(Math.abs(a.net.N.PZR.P - b.net.N.PZR.P) < 1e5); assert.ok(Math.abs(a.net.N.HL1.T - b.net.N.HL1.T) < 0.8); assert.deepEqual(finite(b), []);
});
test('output is steady at low load with the long steps used at 240x', () => {
  const p = from('full'); p.s.grid = newGrid(77, 196); p.s.grid.evNext = 1e9; p.set('T_LOAD', 900); p.set('T_RATE', 90); for (let i = 0; i < 4500; i++) p.step(0.2);
  let lo = 1e9, hi = 0; for (let i = 0; i < 300; i++) { p.step(0.2); lo = Math.min(lo, p.turb.mw); hi = Math.max(hi, p.turb.mw); } assert.equal(p.s.rps, 0, p.s.tripCause); assert.ok(hi - lo < 25, `${lo} to ${hi}`);
});
test('charging keeps up with the largest letdown orifice, and still feeds the pump seals', () => {
  const p = from('full', [], { LTDN_ORF: 2 }); run(p, 1500); const T = p.tags; assert.ok(T['ltdn.flow'] > 17, 'letdown ' + T['ltdn.flow']); assert.ok(T['pzr.lvl'] > 45, 'level ' + T['pzr.lvl']); assert.ok(T['seal.flow'] > 2.2, 'seals ' + T['seal.flow']); assert.ok(p.ctl.CHG_FCV < 80, 'valve ' + p.ctl.CHG_FCV);
});
test('the turbine cycle settles at the same point with either step length, without spikes', () => {
  const go = (h) => { const p = from('full'); p.s.grid = newGrid(77, 196); p.s.grid.evNext = 1e9; for (let i = 0; i < 300 / h; i++) p.step(h); let lo = 1e9, hi = 0; for (let i = 0; i < 300 / h; i++) { p.step(h); lo = Math.min(lo, p.turb.mw); hi = Math.max(hi, p.turb.mw); } assert.ok(hi - lo < 25, `${h}: ${lo} to ${hi}`); return p.net.N.LPX.P; };
  const a = go(0.1), b = go(0.2); assert.ok(Math.abs(a / b - 1) < 0.05, `${a} ${b}`);
});
