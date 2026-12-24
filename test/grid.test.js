import test from 'node:test';
import assert from 'node:assert/strict';
import { from, run } from './helpers.js';
import { capability, newGrid, stepGrid, plan, demand, setSeason } from '../src/sim/grid.js';
import { weatherAt, season, comfortLoad, windPower } from '../src/sim/weather.js';

test('grid frequency stays near 50 Hz, dips when the unit is lost and recovers', () => {
  const g = newGrid(77, 196); g.evNext = 1e9; let t = 0, lo = 50, hi = 50; const go = (s, on) => { for (let i = 0; i < s * 10; i++) { t += 0.1; stepGrid(g, 0.1, { t, mw: on ? 1700 : 0, bk: on, connected: 1, house: 90 }, () => {}); lo = Math.min(lo, g.hz); hi = Math.max(hi, g.hz); } };
  go(3600, 1); assert.ok(lo > 49.87 && hi < 50.13, `${lo} ${hi}`); lo = 50; go(120, 0); assert.ok(lo < 49.92 && lo > 49.1, 'nadir ' + lo); go(1800, 0); assert.ok(Math.abs(g.hz - 50) < 0.05, 'recovered ' + g.hz);
});
test('demand is lower at night than in the evening on average, and orders are paid', () => {
  let night = 0, eve = 0; for (let k = 1; k <= 40; k++) { const g = newGrid(k, k * 9); night += plan(g, 20 * 3600) / 40; eve += plan(g, 10.5 * 3600) / 40; } assert.ok(eve > night + 200, `${eve} ${night}`);
  const p = from('full'); p.s.grid = newGrid(77, 196); p.s.grid.evNext = 1e9; run(p, 300); const g = p.s.grid; assert.ok(g.on && g.cash > 0 && g.sold > 130); assert.ok(p.tags['grid.score'] > 95, 'on schedule ' + p.tags['grid.score']);
});
test('remote dispatch carries the reactor through a night reduction', () => {
  const p = from('full', [], { T_DISP: 1 }); p.s.grid = newGrid(77, 196); run(p, 5); const g = p.s.grid; g.evNext = 1e9; g.target = 1350; g.nextLook = 1e9; run(p, 3000);
  assert.equal(p.s.rps, 0, p.s.tripCause); assert.ok(Math.abs(p.tags['gen.mw'] - 1350) < 40, 'MW ' + p.tags['gen.mw']); assert.ok(p.tags['pwr.th'] < 3800, 'thermal ' + p.tags['pwr.th']); assert.ok(p.tags['grid.score'] > 80, 'score ' + p.tags['grid.score']);
});
test('a unit that has just synchronised is not charged while it comes up', () => {
  const g = newGrid(77, 196); g.evNext = 1e9; let t = 0; const go = (s, mw) => { for (let i = 0; i < s; i++) { t++; stepGrid(g, 1, { t, mw, bk: 1, connected: 1, house: 90 }, () => {}); } };
  go(1800, 230); assert.ok(g.cash > 0 && Math.abs(g.dev) < 1 && g.tOn === 0); go(60, 1740); assert.equal(g.start, 0); g.nextLook = 1e9; g.target = 1750; go(3600, 900); assert.ok(g.dev < -100 && g.tOk < g.tOn);
});
test('weather follows the seasons and moves demand', () => {
  const mean = (name) => { let a = 0; for (let k = 1; k <= 30; k++) { const g = newGrid(k); setSeason(g, name, 0); assert.equal(season(g.wx, 0).toLowerCase(), name); a += weatherAt(g.wx, k * 5000).temp / 30; } return a; };
  assert.ok(mean('winter') < 18 && mean('summer') > 27); const x = weatherAt({ seed: 5, doy: 15 }, 0);
  assert.ok(comfortLoad({ ...x, temp: -5 }) > comfortLoad({ ...x, temp: 15 }) + 1500); assert.ok(comfortLoad({ ...x, temp: 32 }) > comfortLoad({ ...x, temp: 20 }) + 1500); assert.ok(windPower(12) > 2000 && windPower(30) === 0);
  const a = newGrid(1, 100), b = newGrid(2, 100); assert.ok(Math.abs(demand(a, 40000) - demand(b, 40000)) > 60);
});
test('frequency stays within sane limits through storms and events', () => {
  for (const s of [3, 5, 9]) { const g = newGrid(s, s * 60); for (let t = 0; t < 86400; t += 0.5) { stepGrid(g, 0.5, { t, mw: g.ref, bk: 1, connected: 1, house: 90 }, () => {}); if (t > 600) assert.ok(g.hz > 49.4 && g.hz < 50.6, `${s} ${t} ${g.hz}`); } }
});
test('dispatch never keeps asking for more than the reactor can make at 100%', () => {
  const g = newGrid(77, 210); g.evNext = 1e9; g.target = g.ref = 1750; g.on = 1; let t = 0; const cap = capability(g, 0); assert.ok(cap <= 1710 && cap >= 1650, 'summer ' + cap); assert.ok(capability(newGrid(77, 45), 0) <= 1720);
  for (; t < 3 * 3600; t += 10) stepGrid(g, 10, { t, mw: g.ref, bk: 1, connected: 1, house: 100 }, () => {}); assert.ok(g.target <= capability(g, t) + 10, `${g.target} ${capability(g, t)}`);
});
