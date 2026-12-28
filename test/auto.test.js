import test from 'node:test';
import assert from 'node:assert/strict';
import { from, run } from './helpers.js';
const on = (p, id) => p.m[id].n > 0.9;
test('a feed or condensate pump in AUTO takes over from one that stops', () => {
  const p = from('full'); run(p, 20); assert.ok(!on(p, 'MFP4') && !on(p, 'CDP3')); p.set('MFP2', 0); run(p, 20); assert.ok(on(p, 'MFP4')); p.set('CDP1', 0); run(p, 20); assert.ok(on(p, 'CDP3'));
  run(p, 240); assert.equal(p.s.rps, 0); for (const k of [1, 2, 3, 4]) assert.ok(Math.abs(p.tags[`sg${k}.lvl`] - 50) < 8, 'level ' + p.tags[`sg${k}.lvl`]); assert.ok(p.log.some((l) => /Main feed pump 4 started automatically/.test(l.msg)));
});
test('pumps in STOP never start themselves, and a stopped plant starts none', () => {
  const p = from('full', [], { MFP4: 0 }); p.set('MFP2', 0); run(p, 60); assert.ok(!on(p, 'MFP4'));
  const c = from('cold', [], { MFP1: 1, CDP1: 1, CWP1: 1, VACP: 1, EHC: 1 }); run(c, 60); for (const id of ['MFP1', 'CDP1', 'CWP1', 'VACP', 'EHC']) assert.ok(c.m[id].n < 0.05, id);
});
test('turbine oil, hydraulics and turning gear look after a trip by themselves', () => {
  const p = from('full', [], { TLOP: 1, EHC: 1, TGR: 1, VACP: 1 }); run(p, 60); assert.ok(p.m.TLOP.n < 0.2 && p.m.TGR.n < 0.2 && on(p, 'EHC') && on(p, 'VACP')); assert.ok(p.turb.latched && p.turb.oilP > 1.8);
  p.press('T_TRIP'); let low = 9; run(p, 3000, () => { low = Math.min(low, p.turb.oilP); }, 0.2); assert.ok(on(p, 'TLOP') && low > 1, 'oil ' + low); assert.ok(on(p, 'TGR') && p.turb.rpm > 2 && p.turb.rpm < 100, 'rpm ' + p.turb.rpm);
});
test('oil lift in AUTO runs before a coolant pump starts and stops once it is at speed', () => {
  const p = from('standby', [], { RCPOL1: 1 }); p.set('RCP1', 0); run(p, 200); p.set('RCPOL1', 1); assert.ok(p.m.RCP1.n < 0.1); run(p, 10); const w = p.m.RCP1.wear; p.set('RCP1', 2); run(p, 60); assert.ok(on(p, 'RCP1') && p.m.RCPOL1.n < 0.3); assert.ok(p.m.RCP1.wear - w < 0.01);
});
