import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Elec } from '../src/sim/elec.js';

const base = () => ({ offsite: 1, bk: { SUT1: 1, SUT2: 1, UAT1: 0, UAT2: 0, ESA: 1, ESB: 1, DGA: 1, DGB: 1 },
  dgCmd: { A: 1, B: 1 }, dgSI: 0, dgFail: {}, dgCool: { A: 1, B: 1 }, genOnline: 0, genKV: 0, chgr: { A: 1, B: 1 } });
const run = (e, inp, s, f, dt = 0.05) => { for (let t = 0; t < s - 1e-9; t += dt) { f?.(t); e.step(dt, inp); } };
const load = (...ms) => () => { for (const m of ms) m.load = 0.9 * m.kW * 1000 * m.n ** 3; };
const until = (e, inp, cond, f, max = 200) => { let t = 0; for (; t < max && !cond(); t += 0.05) { f?.(); e.step(0.05, inp); } return t; };

test('motor start time and inrush; RCP flywheel start and coastdown', () => {
  for (const dt of [0.05, 0.1]) {
    const e = new Elec(), inp = base();
    const p = e.motor('P', 'ESA', 500, { tStart: 4 }), r = e.motor('RCP', 'B1', 5000, { tStart: 20, tCoast: 12 });
    e.step(dt, inp);
    p.cmd = r.cmd = 1;
    let t = 0, tp = 0, tr = 0, imax = 0, vmin = 1;
    while (t < 60) {
      load(p, r)(); e.step(dt, inp); t += dt;
      imax = Math.max(imax, p.amps); vmin = Math.min(vmin, e.V.B1);
      if (!tp && p.n > 0.95) tp = t;
      if (!tr && r.n > 0.95) tr = t;
    }
    assert.ok(tp > 3 && tp < 5.5, `pump ${tp}`);
    assert.ok(tr > 18 && tr < 26, `rcp ${tr}`);
    assert.ok(vmin < 0.97 && vmin > 0.85, `dip ${vmin}`);
    assert.ok(imax / p.amps > 4.5 && imax / p.amps < 7.5, `inrush ${imax / p.amps}`);
    assert.ok(p.n > 0.99 && p.n < 1.02 && !p.trip && !r.trip);
    r.cmd = 0;
    let th = 0;
    for (; r.n > 0.5; th += dt) { load(r)(); e.step(dt, inp); }
    assert.ok(th > 10 && th < 14, `coast ${th}`);
  }
});

test('LOOP: diesel starts, loads in sequence, shed motors restart', () => {
  const e = new Elec(), inp = base();
  const a = e.motor('A', 'ESA', 700, { tStart: 4, tSeq: 5 }), b = e.motor('B', 'ESA', 900, { tStart: 5, tSeq: 10 });
  const r = e.motor('RCP', 'B1', 5000, { tStart: 20, tCoast: 12 });
  e.step(0.05, inp); a.cmd = b.cmd = r.cmd = 1;
  run(e, inp, 40, load(a, b, r));
  inp.offsite = 0;
  run(e, inp, 2, load(a, b, r));
  assert.ok(r.trip && e.V.ESA === 0 && a.n < 0.9);
  const tc = until(e, inp, () => e.bkst.DGA, load(a, b, r));
  assert.ok(tc > 5 && tc < 14, `close ${tc}`);
  run(e, inp, 3, load(a, b, r));
  assert.equal(a.on, 0);
  run(e, inp, 40, load(a, b, r));
  const g = e.dg.A;
  assert.ok(a.n > 0.95 && b.n > 0.95 && g.fault === '' && g.mw > 1.5 && g.mw < 2.3, `${g.mw} ${g.fault}`);
  assert.ok(g.rpm > 885 && g.rpm < 915 && g.airp < 17 && g.airp > 10, `${g.rpm} ${g.airp}`);
  assert.ok(e.V.ESA > 0.95 && e.bkst.ESA === 0);
  inp.dgCool.A = 0;
  run(e, inp, 600, load(a, b));
  assert.equal(g.fault, 'high jacket temperature');
});

test('diesel that will not fire exhausts start attempt; UAT fast transfer; no offsite kills bus', () => {
  const e = new Elec(), inp = base();
  inp.dgFail = { A: 1 }; inp.genOnline = 1; inp.genKV = 22;
  e.step(0.05, inp);
  inp.bk.UAT1 = 1; e.step(0.05, inp);
  assert.ok(e.bkst.UAT1 && !e.bkst.SUT1);
  inp.genOnline = 0; e.step(0.05, inp);
  assert.ok(e.bkst.SUT1 && e.V.B1 > 0.95);
  inp.offsite = 0; run(e, inp, 30);
  assert.equal(e.V.B1, 0);
  assert.equal(e.dg.A.fault, 'failed to start');
  assert.ok(e.bkst.DGB);
});

test('battery lasts about four hours; save/load round-trips', () => {
  const e = new Elec(), inp = base();
  e.motor('P', 'ESA', 500, { tStart: 4 });
  run(e, inp, 10);
  inp.chgr = { A: 0, B: 0 };
  let h = 0;
  for (; e.dc.A > 105 && h < 10; h += 0.1 / 3600) e.step(0.1, inp);
  assert.ok(h > 3.3 && h < 4.5, `hours ${h}`);
  const f = new Elec(), m = f.motor('P', 'ESA', 500, { tStart: 4 });
  f.load(JSON.parse(JSON.stringify(e.save())));
  assert.equal(f.motors.P, m);
  assert.deepEqual(f.save(), e.save());
});

test('loss of bearing cooling leads to vibration and seizure', () => {
  const e = new Elec(), inp = base(), m = e.motor('P', 'B1', 3000, { tStart: 8 });
  e.step(0.1, inp); m.cmd = 1; m.cool = 0;
  run(e, inp, 1500, load(m), 0.1);
  assert.ok(m.wear >= 1 && m.n === 0 && m.trip, `${m.wear} ${m.n} ${m.cause}`);
});
