import test from 'node:test';
import assert from 'node:assert/strict';
import { from, run, finite } from './helpers.js';
import { PARTS, startJob, blocker, wearOf, jobOn } from '../src/sim/maintenance.js';

test('wear follows use and can be switched off', () => {
  const p = run(from('full'), 1); const a = wearOf(p, 'MFP1'), s = wearOf(p, 'SIP1'); p.s.mt.rate = 'hard'; run(p, 600); assert.ok(wearOf(p, 'MFP1') - a > 2 * (wearOf(p, 'SIP1') - s)); assert.deepEqual(finite(p), []);
  const q = run(from('full'), 1); q.s.mt.rate = 'off'; const b = wearOf(q, 'MFP1'); run(q, 300); assert.equal(wearOf(q, 'MFP1'), b);
});
test('a repair costs money, holds the equipment out, then restores it', () => {
  const p = run(from('full'), 1); p.m.SWP2.wear = 0.5; const cash = p.s.grid.cash; assert.match(blocker(p, 'MFP1', 'service'), /stop it/); assert.equal(startJob(p, 'SWP2', 'service'), ''); assert.ok(p.s.grid.cash < cash - 13e3);
  p.set('SWP2', 2); run(p, 20); assert.ok(p.m.SWP2.n < 0.05); assert.match(p.holding('SWP2'), /maintenance crew/);
  p.s.mt.jobs[0].end = p.time + 1; run(p, 20); assert.ok(!jobOn(p, 'SWP2') && wearOf(p, 'SWP2') < 0.13 && p.m.SWP2.n > 0.8);
});
test('worn equipment performs worse', () => {
  const go = (f) => { const p = run(from('full'), 1); for (const id in PARTS) if (PARTS[id].kind === 'motor') p.m[id].wear = 0; else p.s.mt.w[id] = 0; p.s.mt.rate = 'off'; p.s.grid.evNext = 1e9; f(p); return run(p, 240); };
  const good = go(() => {}), foul = go((p) => { p.s.mt.w.COND = 0.8; }), blades = go((p) => { p.s.mt.w.BLADE = 0.3; }), pump = go((p) => { p.m.SWP1.wear = 0.4; });
  assert.ok(foul.tags['cond.p'] > good.tags['cond.p'] + 1.5, `${foul.tags['cond.p']} ${good.tags['cond.p']}`); assert.ok(blades.turb.mw / blades.net.J.GOV.w < 0.98 * good.turb.mw / good.net.J.GOV.w); assert.ok(pump.tags['sw.flow'] + 0 < good.tags['sw.flow'] - 5 && pump.m.SWP1.vib > 100);
});
test('a bearing that is ignored below half life overheats and seizes', () => {
  const p = run(from('full'), 1); p.s.mt.rate = 'off'; p.m.SWP1.wear = 0.35; run(p, 900); assert.ok(p.m.SWP1.wear < 0.36, 'stable at 65%: ' + p.m.SWP1.wear); p.m.SWP1.wear = 0.6; run(p, 1500); assert.ok(p.m.SWP1.wear > 0.63, 'running away: ' + p.m.SWP1.wear);
});
test('money runs out', () => { const p = run(from('full'), 1); p.m.SIP1.n = 0; p.s.grid.cash = -495e3; assert.match(blocker(p, 'SIP1', 'replace'), /money/); });
test('leaking fuel is repaired in a cold shutdown', () => {
  const hot = run(from('full'), 1); hot.core.burst[5] = 1; run(hot, 2); assert.ok(hot.core.failed > 0); assert.match(blocker(hot, 'CORE', 'replace'), /trip the reactor/);
  const p = run(from('cold'), 1); assert.match(blocker(p, 'CORE', 'replace'), /intact/); for (let i = 0; i < 90; i++) p.core.burst[i * 3] = 1; run(p, 2); assert.ok(p.core.failed > 0.05); assert.equal(startJob(p, 'CORE', 'replace'), ''); p.net.N.CTMT.X = 0.1;
  run(p, 5); p.press('RX_RESET'); run(p, 1); assert.equal(p.s.rps, 1); p.s.mt.jobs[0].end = p.time; run(p, 5); assert.equal(p.core.failed, 0); assert.ok(p.net.N.CTMT.X < 1e-6); p.press('RX_RESET'); run(p, 1); assert.equal(p.s.rps, 0, p.s.tripCause);
});
