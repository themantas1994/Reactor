import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREENS, trendState, TREND_GROUPS, psat, tsat, CSF, csfStatus } from '../src/ui/displays.js';
import { Audio } from '../src/ui/audio.js';
import { METERS, defaultCtl } from '../src/sim/catalog.js';

// 2D context stub: every method is a no-op, every string drawn is recorded
function stubCtx() {
  const texts = [];
  const props = {};
  const ctx = new Proxy(props, {
    get(t, k) {
      if (k === 'texts') return texts;
      if (k === 'fillText') return (s) => texts.push(String(s));
      if (k in t) return t[k];
      return () => ({ width: 0 });
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  return ctx;
}
const EMPTY = { tags: {}, ctl: {}, alarms: {}, log: [], time: 0 };
function populated(value) {
  const tags = {};
  for (const k in METERS) tags[k] = value(METERS[k]);
  for (const n of ['DC', 'C1', 'PZR', 'SG1', 'SG2', 'RWST', 'COND', 'HL1', 'LDL', 'CSD']) Object.assign(tags, { [n + '.lvl']: 60, [n + '.t']: 250, [n + '.p']: 5, [n + '.air']: 0 });
  Object.assign(tags, { 'turb.sv': 1, 'CSP1.st': 1, 'RCP1.st': 3, 'j.SURGE': -12, 'rps.trip': 1, 'si.on': 1 });
  const asmXY = Array.from({ length: 121 }, (_, i) => [i % 11, Math.floor(i / 11)]);
  const rods = Array.from({ length: 33 }, (_, i) => ({ bank: 'CA', asm: i * 3, pos: 100, stuck: i === 1, dropped: i === 2 }));
  return {
    tags, ctl: defaultCtl(), alarms: { A_TT: 1 }, time: 100, speed: 10,
    log: [{ t: 1, msg: 'PUMP STARTED', pri: 1 }],
    core: { asm: Array(121).fill(1), asmXY, axial: Array(12).fill(1), rods, quad: [100, 100, 100, 100], cet: 300 },
  };
}

test('screen set and sizes', () => {
  assert.deepEqual(Object.keys(SCREENS), ['primary', 'secondary', 'cooling', 'core', 'rodpos', 'nis', 'pzr', 'safety', 'turbine', 'grid', 'elec', 'trends', 'log']);
  for (const [id, s] of Object.entries(SCREENS)) {
    assert.ok(s.title, id);
    assert.deepEqual([s.w, s.h], id === 'primary' || id === 'secondary' ? [1920, 1080] : [1024, 768]);
  }
});

for (const [id, screen] of Object.entries(SCREENS)) {
  test(`${id} draws with empty, populated and non-finite data`, () => {
    const cases = [undefined, {}, EMPTY, populated((m) => (m.min + m.max) / 2), populated(() => NaN)];
    for (const [i, sim] of cases.entries()) {
      const ctx = stubCtx();
      for (const t of [0, 0.3, 7]) screen.draw(ctx, sim, t);
      assert.ok(ctx.texts.length > 0, `case ${i}`);
      assert.ok(!ctx.texts.some((s) => /NaN|undefined/.test(s)), `case ${i}: ${ctx.texts.find((s) => /NaN|undefined/.test(s))}`);
    }
  });
}

test('missing values read as ---', () => {
  const ctx = stubCtx();
  SCREENS.primary.draw(ctx, EMPTY, 0);
  assert.ok(ctx.texts.includes('---'));
});

test('every trend group draws', () => {
  const sim = populated((m) => m.max);
  for (let i = 0; i < TREND_GROUPS.length; i++) {
    for (let t = 0; t < 30; t++) { sim.time += 5; SCREENS.trends.draw(stubCtx(), sim, t); }
    trendState.cycleTrend();
  }
  assert.equal(trendState.group, 0);
});

test('saturation approximation', () => {
  assert.ok(Math.abs(psat(100) - 0.1013) < 0.002);
  assert.ok(Math.abs(psat(345) - 15.5) < 0.3);
  assert.ok(Math.abs(tsat(psat(250)) - 250) < 1e-6);
});

test('safety functions: no data, satisfied and challenged', () => {
  for (const fn of CSF) assert.equal(csfStatus(EMPTY, fn).sev, null);
  const core = CSF[1];
  assert.equal(csfStatus({ tags: { subcool: 30, tavg: 300 } }, core).sev, 'G');
  assert.equal(csfStatus({ tags: { subcool: 30 }, core: { cet: 700 } }, core).sev, 'R');
});

test('audio is silent and safe without AudioContext', () => {
  const a = new Audio();
  assert.equal(a.unlock(), false);
  a.update(EMPTY, 0.016);
  a.update(0.016, EMPTY);
  a.click('switch');
  a.setVolume(2);
  a.muted = true;
  assert.equal(a.muted, true);
});
