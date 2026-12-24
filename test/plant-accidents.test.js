import test from 'node:test';
import assert from 'node:assert/strict';
import { from, run, finite } from './helpers.js';

test('loss of offsite power: diesels pick up, natural circulation cools the core', () => {
  const p = run(from('full', ['LOOP']), 400), T = p.tags; assert.ok(['a', 'b', 'c', 'd'].every((k) => T[`es${k}.kv`] > 9.3 && T[`dg${k}.mw`] > 0.5)); assert.ok(T['loop1.flow'] > 60 && T['loop1.flow'] < 600, 'nat circ ' + T['loop1.flow']); assert.ok(T.subcool > 10 && p.core.failed < 1e-3);
});
test('stuck-open PORV: pressure falls while pressurizer level climbs', () => {
  const p = run(from('full', ['PORV_S']), 300); assert.ok(p.tags['pzr.p'] < 11 && p.tags['pzr.lvl'] > 90); assert.equal(p.s.si, 1);
});
test('large break: blowdown, uncovery, accumulators and injection quench the core', () => {
  let hot = 0; const p = run(from('full', ['LOCA_L']), 250, (q) => (hot = Math.max(hot, q.core.tClad))); assert.ok(hot > 500 && hot < 1200, 'peak clad ' + hot); assert.ok(p.core.tClad < 400, 'quenched ' + p.core.tClad); assert.ok(p.tags['ACC2.lvl'] < 5 && p.tags['ctmt.p'] < 450 && p.tags['RWST.lvl'] > 60 && p.tags['ctmt.p'] > 100); assert.deepEqual(finite(p), []);
});
test('tube rupture puts activity in the steam generator and drains the pressurizer', () => {
  const p = run(from('full', ['SGTR']), 500); assert.ok(p.tags['pzr.lvl'] < 40 && p.tags['pzr.p'] < 15.45); assert.ok(p.net.N.SG1.X > 0 && p.net.N.SG1.B > 0);
});
test('failed trip breakers: temperature feedback shuts the reactor down', () => {
  const p = run(from('full', ['ATWS', 'MFW_T']), 400); assert.equal(p.core.latched && 1, 1); assert.ok(p.tags['nis.pr'] < 8, 'power ' + p.tags['nis.pr']); assert.ok(p.tags['pzr.p'] < 19);
});
test('losing circulating water ends in a turbine and reactor trip', () => {
  const p = run(from('full', ['CW_F']), 200); assert.equal(p.s.rps, 1); assert.equal(p.turb.latched && 1, 0);
});
test('small break: safety injection cools the steam generators to 6 MPa and the pumps reach the reactor', () => {
  const p = run(from('full', ['LOCA_S']), 1300), T = p.tags; assert.equal(p.s.si, 1); assert.ok(T['sg3.p'] < 7 && T['sg3.p'] > 4.5, 'partial cooldown ' + T['sg3.p']); assert.ok(T['si.flow'] > 5 && T['rv.lvl'] > 90 && p.core.failed < 1e-3); assert.ok(p.net.N.CTMT.M > 0 && T['RWST.lvl'] > 80);
});
test('station blackout: every big diesel fails, one hand-started blackout diesel feeds a steam generator', () => {
  const p = from('full', ['LOOP', 'DGA_F', 'DGB_F', 'DGC_F', 'DGD_F']); run(p, 60); assert.ok(p.tags['esa.kv'] < 1 && p.tags['af1.flow'] < 1); p.set('DGE', 2); run(p, 90); assert.ok(p.tags['esa.kv'] > 9 && p.tags['dge.mw'] > 0.3 && p.tags['dge.mw'] < 3.5, `${p.tags['esa.kv']} ${p.tags['dge.mw']}`); assert.ok(p.tags['af1.flow'] > 15); assert.equal(p.elec.dg.E.fault, '');
});
