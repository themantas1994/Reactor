import test from 'node:test';
import assert from 'node:assert/strict';
import { from, run } from './helpers.js';
import { startJob } from '../src/sim/maintenance.js';

for (const out of [['IAC1'], ['IAC1', 'IAC2']]) test(`plant keeps its air and its load with ${out.join(' and ')} out for repair`, () => {
  const p = from('full'); run(p, 1); p.s.mt.rate = 'off'; for (const id of out) p.set(id, 0); run(p, 30); for (const id of out) assert.equal(startJob(p, id, 'service'), '');
  let low = 9, starts = 0, was = 0; const spare = out.length > 1 ? 'IAC3' : 'IAC2';
  run(p, 1500, () => { low = Math.min(low, p.s.ia); const c = p.m[spare].cmd; if (c && !was) starts++; was = c; });
  assert.ok(low > 5.5, `air fell to ${low}`); assert.ok(starts >= 1 && starts < 15, `${starts} starts`); assert.equal(p.m[spare].trip, 0); assert.ok(p.tags['gen.mw'] > 1600);
});
test('a save made before compressor 3 existed still loads', () => {
  const p = from('full'); run(p, 1); const o = p.save(); delete o.ctl.IAC3; delete o.s.on.IAC3; delete o.s.comp; delete o.elec.motors.IAC3; delete o.s.mt.k.IAC3; delete o.s.mt.w.IAC3;
  const q = from('full'); q.load(o); run(q, 20); assert.equal(q.ctl.IAC3, 1); assert.ok(Number.isFinite(q.m.IAC3.wear) && Number.isFinite(q.s.mt.k.IAC3) && Number.isFinite(q.tags['upkeep.worst']));
});
