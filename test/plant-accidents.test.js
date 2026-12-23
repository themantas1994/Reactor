import test from 'node:test';
import assert from 'node:assert/strict';
import { from, run, finite } from './helpers.js';

test('loss of offsite power: diesels pick up, natural circulation cools the core', () => {
  const p = run(from('full', ['LOOP']), 400), T = p.tags; assert.ok(T['esa.kv'] > 3.9 && T['dga.mw'] > 0.5); assert.ok(T['loop1.flow'] > 60 && T['loop1.flow'] < 500, 'nat circ ' + T['loop1.flow']); assert.ok(T.subcool > 10 && p.core.failed < 1e-3);
});
test('stuck-open PORV: pressure falls while pressurizer level climbs', () => {
  const p = run(from('full', ['PORV_S']), 300); assert.ok(p.tags['pzr.p'] < 11 && p.tags['pzr.lvl'] > 90); assert.equal(p.s.si, 1);
});
test('large break: blowdown, uncovery, accumulators and injection quench the core', () => {
  let hot = 0; const p = run(from('full', ['LOCA_L']), 250, (q) => (hot = Math.max(hot, q.core.tClad))); assert.ok(hot > 500 && hot < 1200, 'peak clad ' + hot); assert.ok(p.core.tClad < 400, 'quenched ' + p.core.tClad); assert.ok(p.tags['ACC1.lvl'] < 5 && p.tags['ctmt.p'] > 100); assert.deepEqual(finite(p), []);
});
test('tube rupture puts activity in the steam generator and trips on low pressure', () => {
  const p = run(from('full', ['SGTR']), 500); assert.equal(p.s.rps, 1); assert.ok(p.net.N.SG1.X > 0 && p.net.N.SG1.B > 0);
});
test('failed trip breakers: temperature feedback shuts the reactor down', () => {
  const p = run(from('full', ['ATWS', 'MFW_T']), 400); assert.equal(p.core.latched && 1, 1); assert.ok(p.tags['nis.pr'] < 8, 'power ' + p.tags['nis.pr']); assert.ok(p.tags['pzr.p'] < 19);
});
test('losing circulating water ends in a turbine and reactor trip', () => {
  const p = run(from('full', ['CW_F']), 200); assert.equal(p.s.rps, 1); assert.equal(p.turb.latched && 1, 0);
});
