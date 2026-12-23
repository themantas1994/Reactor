// The power system outside the fence: regional demand over the day, the other power stations and their governors,
// grid frequency from the balance of the two, a dispatcher who schedules this unit, and the energy account.
// All state lives in one plain object so saves stay simple.
const DAY = 86400, H0 = 8 * 3600; // plant time zero is 08:00
const CAP = 12000, PEAK = 9500;   // MW, capacity of the other stations and the regional peak
export const UNIT_MAX = 600, UNIT_MIN = 350, RAMP = 5, BAND = 25; // MW, MW, MW/min, MW
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const PTS = [[0, 0.70], [3.5, 0.62], [5.5, 0.67], [8, 0.85], [10.5, 0.9], [13, 0.86], [15.5, 0.85], [18.5, 1], [20.5, 0.95], [22.5, 0.8], [24, 0.70]];

export const newGrid = () => ({ hz: 60, gov: 0, agc: 0, seed: 20261, ev: null, evNext: 5 * 3600, target: UNIT_MAX, ref: 0, on: 0, next: null, nextLook: 0, cash: 0, sold: 0, tOn: 0, tOk: 0, out: 0, load: 0, noise: 0 });
const rnd = (g) => (g.seed = (g.seed * 16807) % 2147483647) / 2147483647;
/** Normal daily shape, 0..1 of peak. */
export function shape(t) {
  const h = (((t + H0) % DAY + DAY) % DAY) / 3600; let i = 1; while (PTS[i][0] < h) i++;
  const [a, x] = PTS[i - 1], [b, y] = PTS[i], f = (h - a) / (b - a); return x + (y - x) * f * f * (3 - 2 * f);
}
/** What dispatch wants from this unit at time t, before any special event. */
export const plan = (t) => clamp(Math.round((UNIT_MIN + (UNIT_MAX - UNIT_MIN) * (shape(t) - 0.62) / 0.22) / 10) * 10, UNIT_MIN, UNIT_MAX);
export const price = (g, t) => Math.max(8, 30 + 65 * (shape(t) - 0.62) / 0.38 + (g.ev?.dp ?? 0));

const EVENTS = [
  { msg: 'A neighbouring station has tripped. Come to full output', mw: 550, target: UNIT_MAX, dp: 90, dur: 2.5 },
  { msg: 'Strong wind is flooding the grid with power. Come down', mw: -700, target: 400, dp: -28, dur: 3 },
  { msg: 'Cold snap: heating demand is climbing. Full output please', mw: 800, target: UNIT_MAX, dp: 60, dur: 4 },
  { msg: 'A large factory has shut down early. Reduce output', mw: -350, target: 450, dp: -15, dur: 2 },
];

/** inp: {t, mw generator output, bk 0|1, connected 0|1, house MW used} ; say(msg, pri) */
export function stepGrid(g, dt, inp, say) {
  const { t, mw, house } = inp, on = inp.bk && inp.connected ? 1 : 0;
  // --- special events
  if (!g.ev && t > g.evNext) { const e = EVENTS[Math.floor(rnd(g) * EVENTS.length)]; g.ev = { ...e, end: t + e.dur * 3600 }; g.nextLook = 0; if (on) say('DISPATCH: ' + e.msg + '.', 2); }
  if (g.ev && t > g.ev.end) { g.ev = null; g.evNext = t + (5 + 9 * rnd(g)) * 3600; g.nextLook = 0; if (on) say('DISPATCH: Grid back to normal schedule.', 3); }
  // --- schedule: looked at every 30 min, changed only when it matters, with ten minutes' notice
  if (t >= g.nextLook) {
    g.nextLook = t + 1800; const want = g.ev ? g.ev.target : plan(t + 2400), now = g.next?.mw ?? g.target;
    if (Math.abs(want - now) >= 30 || (want !== now && (want === UNIT_MAX || want === UNIT_MIN))) { g.next = { mw: want, at: t + (g.ev ? 120 : 600) }; if (on) say(`DISPATCH: Go to ${want} MW at ${RAMP} MW per minute, starting ${clock(g.next.at)}.`, 2); }
  }
  if (g.next && t >= g.next.at) { g.target = g.next.mw; g.next = null; }
  if (on && !g.on) { g.ref = Math.max(0, mw); g.start = Math.abs(g.target - mw) > BAND ? t : 0; say(Math.abs(g.target - mw) <= BAND ? `DISPATCH: Unit 1 is on schedule. Hold ${g.target} MW.` : `DISPATCH: Unit 1 is on the grid. Come up to ${g.target} MW when your procedures allow. No charges until you get there.`, Math.abs(g.target - mw) <= BAND ? 3 : 2); }
  if (!on && g.on) say('DISPATCH: We have lost Unit 1. Other stations are covering.', 2);
  g.on = on; if (!on) g.start = 0;
  if (g.start && (mw >= g.target - BAND || t - g.start > 4 * 3600)) { g.start = 0; g.ref = mw; say('DISPATCH: Start-up complete. You are on the schedule now.', 3); }
  if (g.start) g.ref = Math.max(0, mw); // a unit coming up sets its own pace
  else if (on) g.ref += clamp(g.target - g.ref, -RAMP * dt / 60, RAMP * dt / 60); else g.ref = 0;
  // --- frequency: rotating inertia, governors on 5% droop, load that sags with frequency, slow secondary control
  g.noise += (-g.noise / 300) * dt + 2.2 * Math.sqrt(dt) * (rnd(g) + rnd(g) - 1);
  g.load = PEAK * shape(t) + (g.ev?.mw ?? 0) * Math.min(1, (t - (g.ev ? g.ev.end - g.ev.dur * 3600 : 0)) / 20) + g.noise;
  const actual = on ? mw : 0; if (!g.base) { g.base = g.load - actual; g.hz = 60; }
  const df = g.hz - 60; g.agc = clamp(g.agc - df * CAP * 0.02 * dt / 6, -2500, 2500); g.gov += (clamp(-df / 3 * CAP, -1200, 1200) - g.gov) * Math.min(1, dt / 5);
  g.base += (PEAK * shape(t) - (on ? g.ref : 0) - g.base) * Math.min(1, dt / 900);
  const gen = g.base + g.agc + g.gov + actual, bal = gen - g.load * (1 + 0.015 * df); g.hz = clamp(g.hz + bal / (2 * 5 * CAP) * 60 * dt, 57, 63); g.out = gen;
  // --- money and score, per simulated second
  const p = price(g, t) / 3600, dev = actual - g.ref; g.dev = on ? dev : 0; g.price = p * 3600;
  if (on) { const mwh = Math.max(0, actual); g.cash += (mwh * (p - 7 / 3600) - Math.max(0, Math.abs(dev) - BAND) * p * 0.8) * dt; g.sold += mwh * dt / 3600; if (!g.start) { g.tOn += dt; if (Math.abs(dev) <= BAND) g.tOk += dt; } }
  else g.cash -= house * p * dt;
}
export const clock = (t) => { const m = Math.floor((((t + H0) % DAY + DAY) % DAY) / 60); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
