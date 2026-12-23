import test from 'node:test';
import assert from 'node:assert/strict';
import { from, run } from './helpers.js';
import { newGrid, stepGrid, plan } from '../src/sim/grid.js';

test('grid frequency stays near 60 Hz, dips when the unit is lost and recovers', () => {
  const g = newGrid(); let t = 0, lo = 60, hi = 60; const go = (s, on) => { for (let i = 0; i < s * 10; i++) { t += 0.1; stepGrid(g, 0.1, { t, mw: on ? 600 : 0, bk: on, connected: 1, house: 30 }, () => {}); lo = Math.min(lo, g.hz); hi = Math.max(hi, g.hz); } };
  go(3600, 1); assert.ok(lo > 59.9 && hi < 60.1, `${lo} ${hi}`); lo = 60; go(120, 0); assert.ok(lo < 59.9 && lo > 59, 'nadir ' + lo); go(1800, 0); assert.ok(Math.abs(g.hz - 60) < 0.06, 'recovered ' + g.hz);
});
test('demand is lower at night than in the evening, and orders are paid', () => {
  assert.ok(plan(20 * 3600) < 400 && plan(10.5 * 3600) === 600);
  const p = run(from('full'), 300), g = p.s.grid; assert.ok(g.on && g.cash > 0 && g.sold > 45); assert.ok(p.tags['grid.score'] > 95, 'on schedule ' + p.tags['grid.score']);
});
test('remote dispatch carries the reactor through a night reduction', () => {
  const p = from('full', [], { T_DISP: 1 }); run(p, 5); const g = p.s.grid; g.evNext = 1e9; g.target = 450; g.nextLook = 1e9; run(p, 3000);
  assert.equal(p.s.rps, 0, p.s.tripCause); assert.ok(Math.abs(p.tags['gen.mw'] - 450) < 15, 'MW ' + p.tags['gen.mw']); assert.ok(p.tags['pwr.th'] < 1700, 'thermal ' + p.tags['pwr.th']); assert.ok(p.tags['grid.score'] > 80, 'score ' + p.tags['grid.score']);
});
test('a unit that has just synchronised is not charged while it comes up', () => {
  const g = newGrid(); let t = 0; const go = (s, mw) => { for (let i = 0; i < s; i++) { t++; stepGrid(g, 1, { t, mw, bk: 1, connected: 1, house: 30 }, () => {}); } };
  go(1800, 80); assert.ok(g.cash > 0 && Math.abs(g.dev) < 1 && g.tOn === 0); go(60, 590); assert.equal(g.start, 0); go(3600, 300); assert.ok(g.dev < -100 && g.tOk < g.tOn);
});
