import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Turbine } from '../src/sim/turbine.js';

const base = () => ({ pShaft: 0, Tsteam: 285, Pexh: 6000, wet: 0, oilAC: 1, oilDC: 0, ehc: 1, tgear: 1, coolT: 30,
  latch: 0, trip: 0, spdTarget: 0, acc: 2, loadTarget: 0, loadRate: 140, exc: 0, gvolt: 100, sync: 0, bkClose: 0, bkTrip: 0, gridUp: 1, gridHz: 50 });
// steam plant stub: shaft power proportional to valve openings
const run = (t, inp, s, each, dt = 0.1) => {
  for (let x = 0; x < s; x += dt) { if (!inp.stuck) inp.pShaft = 1900e6 * t.gv * t.sv; t.step(dt, inp); each?.(x); }
};
function rolled(dt = 0.1) {
  const t = new Turbine(), inp = base();
  run(t, inp, 60, null, dt);
  assert.ok(Math.abs(t.rpm - 3) < 0.2, `gear ${t.rpm}`);
  inp.latch = 1; inp.spdTarget = 1500;
  let vmax = 0;
  run(t, inp, 600, () => vmax = Math.max(vmax, t.vib), dt);
  assert.ok(t.latched, t.tripCause);
  assert.ok(Math.abs(t.rpm - 1500) < 3, `rpm ${t.rpm}`);
  assert.ok(vmax > 50 && vmax < 200, `vib ${vmax}`);
  return { t, inp };
}
function synced(dt = 0.1) {
  const { t, inp } = rolled(dt);
  inp.exc = 1; inp.sync = 1; inp.spdTarget = 1502.5;
  run(t, inp, 30, null, dt);
  for (let i = 0; i < 2000 && !(t.angle > -8 && t.angle < 0); i++) run(t, inp, dt, null, dt);
  inp.bkClose = 1;
  run(t, inp, 20, null, dt);
  assert.ok(t.bk && !t.damaged && t.latched, `${t.bk} ${t.damaged} ${t.tripCause} ${t.angle}`);
  return { t, inp };
}

test('roll-up, sync, load ramp, save/load (dt 0.1 and 0.02)', () => {
  for (const dt of [0.1, 0.02]) {
    const { t, inp } = synced(dt);
    inp.loadTarget = 1700;
    run(t, inp, 300, null, dt);
    assert.ok(t.mw > 660 && t.mw < 800, `ramp ${t.mw}`);
    run(t, inp, 600, null, dt);
    assert.ok(Math.abs(t.mw - 1700) < 25, `load ${t.mw}`);
    assert.ok(t.mvar > -400 && t.mvar < 800 && t.kv === 24 && t.statorT > 50);
    assert.ok(t.tRotor > 150 && t.diffx > 0 && t.diffx < 110, `${t.tRotor} ${t.diffx}`);
    const u = new Turbine(); u.load(JSON.parse(JSON.stringify(t.save())));
    assert.deepEqual(u.save(), t.save());
  }
});

test('load rejection: held below trip; stuck valves overspeed and trip', () => {
  let { t, inp } = synced();
  inp.loadTarget = 1700; run(t, inp, 800);
  inp.bkTrip = 1;
  let max = 0;
  run(t, inp, 120, () => max = Math.max(max, t.rpm));
  assert.ok(t.latched && max > 1505 && max < 1650 && Math.abs(t.rpm - 1500) < 40, `${max} ${t.rpm} ${t.tripCause}`);
  inp.stuck = 1; inp.pShaft = 800e6;
  run(t, inp, 10);
  assert.equal(t.tripCause, 'overspeed');
  assert.equal(t.sv, 0);
});

test('grid loss islands the unit: it either holds house load near 50 Hz or trips', () => {
  const { t, inp } = synced();
  inp.loadTarget = 1400; run(t, inp, 700);
  inp.gridUp = 0;
  run(t, inp, 60);
  assert.ok(t.bk ? Math.abs(t.rpm - 1500) < 40 : t.rpm < 1650, `${t.bk} ${t.rpm}`);
});

test('out-of-phase close damages the machine', () => {
  const { t, inp } = rolled();
  inp.exc = 1; inp.sync = 1; inp.spdTarget = 1502.5;
  run(t, inp, 30);
  for (let i = 0; i < 2000 && !(Math.abs(t.angle) > 110 && Math.abs(t.angle) < 130); i++) run(t, inp, 0.1);
  inp.bkClose = 1;
  let v = 0;
  run(t, inp, 10, () => v = Math.max(v, t.vib));
  assert.ok(!t.bk && t.damaged > 0.5 && v > 250 && !t.latched, `${t.damaged} ${v}`);
});

test('loss of oil wipes the bearings; hot stationary rotor bows', () => {
  const { t, inp } = rolled();
  // shaft pump disabled by zeroing its output each step
  inp.oilAC = 0;
  for (let i = 0; i < 1200; i++) { inp.pShaft = 0; t.oilP = 0; t.step(0.1, inp); }
  assert.ok(t.wear > 0.8 && t.brgT > 107 && !t.latched && t.vib > 100, `${t.wear} ${t.brgT} ${t.vib}`);
  const h = new Turbine(), off = base();
  off.tgear = 0; h.tRotor = 250;
  for (let i = 0; i < 18000; i++) h.step(0.1, off);
  const bowed = h.ecc;
  assert.ok(bowed > 80, `${bowed}`);
  off.tgear = 1;
  for (let i = 0; i < 18000; i++) h.step(0.1, off);
  assert.ok(h.ecc < bowed / 2 && Math.abs(h.rpm - 3) < 0.2);
});
