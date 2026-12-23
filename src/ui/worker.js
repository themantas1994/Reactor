// The plant's own thread: steps the physics as fast as asked and posts what the control room needs about 20 times a second.
import { Plant } from '../sim/plant.js';
import { ACTIONS } from '../sim/actions.js';

const p = new Plant(), chan = new MessageChannel();
let epoch = 0, ack = 0, run = false, speed = 1, beat = 0, acc = 0, last = performance.now(), sent = 0, saved = 0, keys = [], fresh = [], queued = false, dirty = false;
const say = p.say; p.say = function (msg, pri) { say.call(p, msg, pri); fresh.push(p.log[p.log.length - 1]); };
const CORE = ['asm', 'asmXY', 'axial', 'power', 'pth', 'decay', 'ao', 'tilt', 'fq', 'dnbr', 'tFuelAvg', 'tFuelMax', 'tClad', 'cet', 'xenon', 'rho', 'quad', 'failed', 'melted', 'rods', 'banks', 'latched', 'cps', 'sur', 'period', 'irAmps'];

function post(now) {
  const k = Object.keys(p.tags), f = { k: 'frame', epoch, ack, time: p.time, ctl: p.ctl, alarms: p.alarms, faults: p.faults, s: p.s, log: fresh, core: {}, turb: {}, m: {} };
  if (k.length !== keys.length) { keys = k; f.keys = k; }
  const v = f.vals = new Float64Array(keys.length); for (let i = 0; i < keys.length; i++) v[i] = p.tags[keys[i]];
  const n = f.nodes = new Float64Array(p.net.nodes.length * 3); p.net.nodes.forEach((x, i) => { n[i * 3] = x.P; n[i * 3 + 1] = x.T; n[i * 3 + 2] = x.lvl; });
  for (const c of CORE) f.core[c] = p.core[c];
  for (const c in p.turb) if (typeof p.turb[c] !== 'object') f.turb[c] = p.turb[c];
  for (const id in p.m) { const o = p.m[id]; f.m[id] = [o.n, o.wear, o.cmd, o.trip, o.cause]; }
  if (now - saved > 1000) { f.save = JSON.stringify(p.save()); saved = now; }
  fresh = []; sent = now; postMessage(f, [v.buffer, n.buffer]);
}
function loop() {
  queued = false; const now = performance.now(), real = Math.min(0.25, (now - last) / 1000); last = now;
  if (!run || now - beat > 1500) { acc = 0; if (dirty && epoch) { dirty = false; saved = 0; post(now); } return again(30); } // no word from the page: it is hidden or busy, so wait for it
  const h = speed <= 10 ? 0.05 : speed <= 120 ? 0.1 : 0.2; acc = Math.min(acc + real * speed, 0.25 * speed + h);
  try { while (acc >= h && performance.now() - now < 20) { p.step(h); acc -= h; } } catch (e) { run = false; postMessage({ k: 'crash', epoch, msg: String(e?.stack || e) }); return again(30); }
  if (performance.now() - sent >= 50) post(performance.now());
  again(acc >= h ? 0 : 6);
}
/** 0 = straight away, but only after waiting messages have been read. */
function again(ms) { if (queued) return; queued = true; if (ms) setTimeout(loop, ms); else chan.port2.postMessage(0); }
chan.port1.onmessage = loop;

onmessage = ({ data: d }) => {
  if (d.k === 'drive') { if (run && !d.run) dirty = true; run = d.run; speed = d.speed; beat = performance.now(); return; }
  if (d.k === 'load') { epoch = d.epoch; p.load(d.state); p.step(0.05); fresh = []; acc = 0; saved = 0; dirty = true; return; }
  dirty = true; ack = d.seq;
  if (d.k === 'set') p.set(...d.a); else if (d.k === 'press') p.press(...d.a); else if (d.k === 'act') ACTIONS[d.a[0]](p, ...d.a.slice(1));
};
postMessage({ k: 'ready' }); loop();
