import test from 'node:test';
import assert from 'node:assert/strict';
import { from, run } from './helpers.js';
import { newGrid, stepGrid, plan, demand, setSeason } from '../src/sim/grid.js';
import { weatherAt, season, comfortLoad, windPower } from '../src/sim/weather.js';

test('grid frequency stays near 60 Hz, dips when the unit is lost and recovers', () => {
  const g = newGrid(77, 196); g.evNext = 1e9; let t = 0, lo = 60, hi = 60; const go = (s, on) => { for (let i = 0; i < s * 10; i++) { t += 0.1; stepGrid(g, 0.1, { t, mw: on ? 600 : 0, bk: on, connected: 1, house: 30 }, () => {}); lo = Math.min(lo, g.hz); hi = Math.max(hi, g.hz); } };
  go(3600, 1); assert.ok(lo > 59.85 && hi < 60.15, `${lo} ${hi}`); lo = 60; go(120, 0); assert.ok(lo < 59.9 && lo > 59, 'nadir ' + lo); go(1800, 0); assert.ok(Math.abs(g.hz - 60) < 0.06, 'recovered ' + g.hz);
});
test('demand is lower at night than in the evening on average, and orders are paid', () => {
  let night = 0, eve = 0; for (let k = 1; k <= 40; k++) { const g = newGrid(k, k * 9); night += plan(g, 20 * 3600) / 40; eve += plan(g, 10.5 * 3600) / 40; } assert.ok(eve > night + 80, `${eve} ${night}`);
  const p = from('full'); p.s.grid = newGrid(77, 196); p.s.grid.evNext = 1e9; run(p, 300); const g = p.s.grid; assert.ok(g.on && g.cash > 0 && g.sold > 45); assert.ok(p.tags['grid.score'] > 95, 'on schedule ' + p.tags['grid.score']);
});
test('remote dispatch carries the reactor through a night reduction', () => {
  const p = from('full', [], { T_DISP: 1 }); p.s.grid = newGrid(77, 196); run(p, 5); const g = p.s.grid; g.evNext = 1e9; g.target = 450; g.nextLook = 1e9; run(p, 3000);
  assert.equal(p.s.rps, 0, p.s.tripCause); assert.ok(Math.abs(p.tags['gen.mw'] - 450) < 15, 'MW ' + p.tags['gen.mw']); assert.ok(p.tags['pwr.th'] < 1700, 'thermal ' + p.tags['pwr.th']); assert.ok(p.tags['grid.score'] > 80, 'score ' + p.tags['grid.score']);
});
test('a unit that has just synchronised is not charged while it comes up', () => {
  const g = newGrid(77, 196); g.evNext = 1e9; let t = 0; const go = (s, mw) => { for (let i = 0; i < s; i++) { t++; stepGrid(g, 1, { t, mw, bk: 1, connected: 1, house: 30 }, () => {}); } };
  go(1800, 80); assert.ok(g.cash > 0 && Math.abs(g.dev) < 1 && g.tOn === 0); go(60, 590); assert.equal(g.start, 0); g.nextLook = 1e9; g.target = 600; go(3600, 300); assert.ok(g.dev < -100 && g.tOk < g.tOn);
});
test('weather follows the seasons and moves demand', () => {
  const mean = (name) => { let a = 0; for (let k = 1; k <= 30; k++) { const g = newGrid(k); setSeason(g, name, 0); assert.equal(season(g.wx, 0).toLowerCase(), name); a += weatherAt(g.wx, k * 5000).temp / 30; } return a; };
  assert.ok(mean('winter') < 6 && mean('summer') > 17); const x = weatherAt({ seed: 5, doy: 15 }, 0);
  assert.ok(comfortLoad({ ...x, temp: -5 }) > comfortLoad({ ...x, temp: 15 }) + 1500); assert.ok(comfortLoad({ ...x, temp: 32 }) > comfortLoad({ ...x, temp: 20 }) + 1500); assert.ok(windPower(12) > 2000 && windPower(30) === 0);
  const a = newGrid(1, 100), b = newGrid(2, 100); assert.ok(Math.abs(demand(a, 40000) - demand(b, 40000)) > 20);
});
test('frequency stays within sane limits through storms and events', () => {
  for (const s of [3, 5, 9]) { const g = newGrid(s, s * 60); for (let t = 0; t < 86400; t += 0.5) { stepGrid(g, 0.5, { t, mw: g.ref, bk: 1, connected: 1, house: 30 }, () => {}); if (t > 600) assert.ok(g.hz > 59.3 && g.hz < 60.7, `${s} ${t} ${g.hz}`); } }
});
