// The power system outside the fence: regional demand over the day, the other power stations and their governors,
// grid frequency from the balance of the two, a dispatcher who schedules this unit, and the energy account.
// All state lives in one plain object so saves stay simple.
import { weatherAt, noise, windPower, solarPower, comfortLoad, SEASONS } from './weather.js';
const DAY = 86400, H0 = 8 * 3600; // plant time zero is 08:00
const K = 2.9;                    // size of this 50 Hz region against the numbers the shapes were drawn for
const HZ = 50, CAP = 12000 * K, PEAK = 9000 * K;   // MW, capacity of the other stations and an ordinary weekday peak
export const UNIT_MAX = 1750, UNIT_MIN = 900, RAMP = 15, BAND = 60; // MW, MW, MW/min, MW
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const PTS = [[0, 0.70], [3.5, 0.62], [5.5, 0.67], [8, 0.85], [10.5, 0.9], [13, 0.86], [15.5, 0.85], [18.5, 1], [20.5, 0.95], [22.5, 0.8], [24, 0.70]];

export const newGrid = (seed = 1 + Math.floor(Math.random() * 1e6), doy = Math.floor(Math.random() * 365)) => ({ hz: HZ, gov: 0, agc: 0, seed, wx: { seed, doy }, ev: null, evNext: (2 + 6 * noise(seed, 9, 0, 1) ** 2) * 3600, target: UNIT_MAX, ref: 0, on: 0, next: null, nextLook: 1800, cash: 750000, sold: 0, tOn: 0, tOk: 0, out: 0, load: 0, noise: 0 });
const rnd = (g) => (g.seed = (g.seed * 16807) % 2147483647) / 2147483647;
/** Normal daily shape, 0..1 of peak. */
export function shape(t) {
  const h = (((t + H0) % DAY + DAY) % DAY) / 3600; let i = 1; while (PTS[i][0] < h) i++;
  const [a, x] = PTS[i - 1], [b, y] = PTS[i], f = (h - a) / (b - a); return x + (y - x) * f * f * (3 - 2 * f);
}
const DOW = [1, 1.01, 1.015, 1.01, 0.98, 0.88, 0.83]; // Monday to Sunday
/** Regional demand forecast, MW: habits by hour and weekday, each day a little different, plus weather. */
export function demand(g, t, x = weatherAt(g.wx, t)) {
  const s = g.wx.seed, fd = (t + H0) / DAY - 0.5, d = Math.floor(fd), f = fd - d, k = f < 0.4 ? 0 : f > 0.6 ? 1 : (f - 0.4) * 5; // one day blends into the next around midnight
  const of = (n) => DOW[(((n + s) % 7) + 7) % 7] * (1 + 0.05 * noise(s, 11, n, 1)), day = of(d) + (of(d + 1) - of(d)) * k, shift = 2400 * noise(s, 12, t, 0.8 * DAY), swing = 1 + 0.18 * noise(s, 13, t, 1.3 * DAY);
  return PEAK * day * (0.82 + (shape(t + shift) - 0.82) * swing) + comfortLoad(x) * K + 260 * K * noise(s, 14, t, 2.7 * 3600);
}
/** Demand left for power stations after wind and solar farms. */
export function netDemand(g, t) { const x = weatherAt(g.wx, t); return demand(g, t, x) - K * (windPower(x.wind) + solarPower(x)); }
/** Most this unit can give: warm sea water spoils the vacuum. */
export const capability = (g, t) => Math.round((UNIT_MAX - 30 - 5 * Math.max(0, weatherAt(g.wx, t).sea - 21)) / 10) * 10;
/** What dispatch wants from this unit at time t, before any special event. */
export const plan = (g, t) => Math.min(capability(g, t),  clamp(Math.round((UNIT_MIN + (UNIT_MAX - UNIT_MIN) * (netDemand(g, t) / K - 5700) / 2800) / 10) * 10, UNIT_MIN, UNIT_MAX));
export const price = (g, net) => Math.max(-10, 12 + 62 * (net / K - 4500) / 3500 + Math.max(0, net / K - 9000) * 0.09 + (g.ev?.dp ?? 0));

const EVENTS = [
  { msg: 'A neighbouring station has tripped. Come to full output', mw: 1600, target: UNIT_MAX, dp: 90, dur: 2.5 },
  { msg: 'The undersea cable to the neighbouring grid has failed. Full output please', mw: 2000, target: UNIT_MAX, dp: 70, dur: 4 },
  { msg: 'The neighbouring grid is sending us its surplus. Come down', mw: -1750, target: 1100, dp: -25, dur: 3 },
  { msg: 'Factories are rushing orders before the holiday. Hold as much as you can', mw: 1300, target: UNIT_MAX, dp: 45, dur: 2 },
  { msg: 'A steelworks is starting its furnaces early. We need more', mw: 1100, target: 1700, dp: 30, dur: 3 },
  { msg: 'A large factory has shut down early. Reduce output', mw: -1000, target: 1300, dp: -15, dur: 2 },
];

/** inp: {t, mw generator output, bk 0|1, connected 0|1, house MW used} ; say(msg, pri) */
export function stepGrid(g, dt, inp, say) {
  const { t, mw, house } = inp, on = inp.bk && inp.connected ? 1 : 0;
  // --- special events
  if (!g.ev && t > g.evNext) { const e = EVENTS[Math.floor(rnd(g) * EVENTS.length)]; g.ev = { ...e, end: t + e.dur * 3600 }; g.nextLook = 0; if (on) say('DISPATCH: ' + e.msg + '.', 2); }
  if (g.ev && t > g.ev.end) { g.ev = null; g.evNext = t + (5 + 9 * rnd(g)) * 3600; g.nextLook = 0; if (on) say('DISPATCH: Grid back to normal schedule.', 3); }
  // --- schedule: looked at every 30 min, changed only when it matters, with ten minutes' notice
  if (t >= g.nextLook) {
    g.nextLook = t + 2700; const want = g.ev ? Math.min(g.ev.target, capability(g, t)) : plan(g, t + 2400), now = g.next?.mw ?? g.target;
    if (Math.abs(want - now) >= 110 || (Math.abs(want - now) >= 40 && (want > UNIT_MAX - 100 || want === UNIT_MIN)) || (now > want && now > capability(g, t) + 10)) { g.next = { mw: want, at: t + (g.ev ? 120 : 600) }; if (on) say(`DISPATCH: Go to ${want} MW at ${RAMP} MW per minute, starting ${clock(g.next.at)}.`, 2); }
  }
  if (g.next && t >= g.next.at) { g.target = g.next.mw; g.next = null; }
  if (on && !g.on) { g.ref = Math.max(0, mw); g.start = Math.abs(g.target - mw) > BAND ? t : 0; say(Math.abs(g.target - mw) <= BAND ? `DISPATCH: Unit 1 is on schedule. Hold ${g.target} MW.` : `DISPATCH: Unit 1 is on the grid. Come up to ${g.target} MW when your procedures allow. No charges until you get there.`, Math.abs(g.target - mw) <= BAND ? 3 : 2); }
  if (!on && g.on) say('DISPATCH: We have lost Unit 1. Other stations are covering.', 2);
  g.on = on; if (!on) g.start = 0;
  if (g.start && (mw >= g.target - BAND || t - g.start > 4 * 3600)) { g.start = 0; g.ref = mw; say('DISPATCH: Start-up complete. You are on the schedule now.', 3); }
  if (g.start) g.ref = Math.max(0, mw); // a unit coming up sets its own pace
  else if (on) g.ref += clamp(g.target - g.ref, -RAMP * dt / 60, RAMP * dt / 60); else g.ref = 0;
  // --- frequency: rotating inertia, governors on 5% droop, load that sags with frequency, slow secondary control
  g.noise += (-g.noise / 300) * dt + 2.2 * K * Math.sqrt(dt) * (rnd(g) + rnd(g) - 1);
  // --- weather: named changes go to the log, storms knock lines about
  const x = weatherAt(g.wx, t); g.now = x; const fc = netDemand(g, t); g.wind = K * windPower(x.wind); g.solar = K * solarPower(x); g.demand = fc + g.wind + g.solar;
  if (x.sky !== g.sky && t > (g.skyNext ?? 0)) { if (g.sky && (x.storm || /storm/i.test(g.sky))) say(x.storm ? `WEATHER: ${x.sky} with wind of ${Math.round(x.wind * 3.6)} km/h. Expect grid disturbances.` : 'WEATHER: The storm has passed.', x.storm ? 2 : 3); g.sky = x.sky; g.skyNext = t + 1200; }
  g.jolt = (g.jolt || 0) * Math.exp(-dt / 40); if (x.storm && rnd(g) < dt / 2400) g.jolt += (rnd(g) < 0.6 ? -1 : 1) * K * (120 + 330 * rnd(g));
  g.load = fc + g.jolt + (g.ev?.mw ?? 0) * Math.min(1, (t - (g.ev ? g.ev.end - g.ev.dur * 3600 : 0)) / 20) + g.noise;
  const actual = on ? mw : 0; if (!g.base) { g.base = g.load - actual; g.hz = HZ; }
  const df = g.hz - HZ; g.agc = clamp(g.agc - df * CAP * 0.02 * dt / 6, -2500 * K, 2500 * K); g.gov += (clamp(-df / 2.5 * CAP, -2600 * K, 2600 * K) - g.gov) * Math.min(1, dt / 3);
  g.base += (fc - (on ? g.ref : 0) - g.base) * Math.min(1, dt / 240);
  const gen = g.base + g.agc + g.gov + actual, bal = gen - g.load * (1 + 0.015 * df); g.hz = clamp(g.hz + bal / (2 * 5 * CAP) * HZ * dt, 47, 53); g.out = gen;
  // --- money and score, per simulated second
  const p = price(g, fc) / 3600, dev = actual - g.ref; g.dev = on ? dev : 0; g.price = p * 3600;
  if (on) { const mwh = Math.max(0, actual); g.cash += (mwh * (p - 7 / 3600) - Math.max(0, Math.abs(dev) - BAND) * Math.max(p, 20 / 3600) * 0.8) * dt; g.sold += mwh * dt / 3600; if (!g.start) { g.tOn += dt; if (Math.abs(dev) <= BAND) g.tOk += dt; } }
  else g.cash -= house * p * dt;
}
export const clock = (t) => { const m = Math.floor((((t + H0) % DAY + DAY) % DAY) / 60); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
/** Move the calendar to another season, keeping everything else. */
export function setSeason(g, name, t) { g.wx.doy = SEASONS[name] - Math.floor(t / DAY); g.sky = ''; g.nextLook = Math.min(g.nextLook, t + 60); }
