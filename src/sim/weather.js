// Regional weather as a smooth function of a seed and time, so it can be saved as one number and forecast ahead.
// Pressure systems a few days apart drive cloud, wind and rain; season and time of day drive sun and temperature.
const DAY = 86400, H0 = 8 * 3600, TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const hash = (n) => { let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };
/** Smooth noise in -1..1: one new random value every `period` seconds, separate per channel. */
export function noise(seed, ch, t, period) { const u = t / period, i = Math.floor(u), f = u - i, k = (j) => hash(seed * 7919 + ch * 104729 + j) * 2 - 1, s = f * f * (3 - 2 * f); return k(i) + (k(i + 1) - k(i)) * s; }

export const SEASONS = { winter: 15, spring: 105, summer: 196, autumn: 288 };
export const hourOf = (t) => (((t + H0) % DAY + DAY) % DAY) / 3600;
export const dayIndex = (t) => Math.floor((t + H0) / DAY);

/** w: {seed, doy} -> conditions at simulation time t */
export function weatherAt(w, t) {
  const s = w.seed, doy = w.doy + (t + H0) / DAY, h = hourOf(t), dec = 0.409 * Math.sin(TAU * (doy - 81) / 365), lat = 0.38; // 22 degrees north, the south coast of China
  const front = noise(s, 1, t, 2.2 * DAY), local = noise(s, 2, t, 5 * 3600), mass = noise(s, 3, t, 3.6 * DAY), gust = noise(s, 4, t, 1500);
  const cloud = clamp(0.45 - 0.75 * front + 0.35 * local), press = 1014 + 20 * front;
  const sun = Math.max(0, Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(TAU * (h - 12.5) / 24));
  const slope = Math.abs(noise(s, 1, t + 10800, 2.2 * DAY) - noise(s, 1, t - 10800, 2.2 * DAY)); // pressure changing fast means wind
  const wind = Math.max(0.3, 4.5 + 7 * Math.max(0, -front) + 45 * slope + 2.5 * local + 1.6 * gust);
  const temp = 22.5 - 7.5 * Math.cos(TAU * (doy - 25) / 365) + 4 * mass + 4.5 * (1 - 0.6 * cloud) * Math.cos(TAU * (h - 15.5) / 24);
  const rain = clamp((cloud - 0.72) * 3.2) * clamp(0.6 + 0.6 * noise(s, 5, t, 3600));
  const storm = wind > 17 || (temp > 24 && rain > 0.55) ? 1 : 0;
  const sea = 22.5 - 5.5 * Math.cos(TAU * (doy - 55) / 365) + 1 * mass;
  const sky = storm ? (temp > 18 ? (wind > 24 ? 'Typhoon' : 'Thunderstorms') : 'Storm') : rain > 0.12 ? (temp < 0.5 ? 'Snow' : rain > 0.5 ? 'Heavy rain' : 'Rain') : cloud > 0.75 ? 'Overcast' : cloud > 0.35 ? 'Cloudy' : sun > 0 ? 'Sunny' : 'Clear';
  return { temp, wind, cloud, rain, storm, sun, press, sea, sky };
}
export const season = (w, t) => ['Winter', 'Spring', 'Summer', 'Autumn'][Math.floor((((w.doy + t / DAY + 10) % 365 + 365) % 365) / 91.25) % 4];

// what weather does to the grid, MW
export const WIND_CAP = 2400, SOLAR_CAP = 2000;
export const windPower = (v) => (v < 3 || v > 25 ? 0 : WIND_CAP * Math.min(1, Math.pow((v - 2) / 10, 2.2)));
export const solarPower = (x) => SOLAR_CAP * x.sun * (1 - 0.8 * x.cloud * x.cloud);
export const comfortLoad = (x) => 115 * Math.max(0, 15 - x.temp + 0.15 * Math.max(0, x.wind - 5)) + 190 * Math.max(0, x.temp - 24) + 260 * x.cloud * (x.sun > 0 ? 1 : 0);
