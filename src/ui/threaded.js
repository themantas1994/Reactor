// A plant that lives in another thread. It is still a Plant, so everything that reads one works; it is never stepped to make
// time pass, only refreshed from the frames the worker posts. Changes are applied here at once and sent across.
import { Plant } from '../sim/plant.js';
import source from 'sim-worker';

export class ThreadedPlant extends Plant {
  constructor(worker) { super(); this.threaded = true; this.w = worker; this.epoch = 0; this.seq = 0; this.keys = []; this.driven = ''; this.quiet = false; this.latest = null; worker.onmessage = (e) => this.receive(e.data); }
  say(msg, pri) { if (!this.quiet) super.say(msg, pri); }
  hush(f) { this.quiet = true; try { return f(); } finally { this.quiet = false; } } // the real plant writes the log
  send(k, a) { this.w.postMessage({ k, seq: ++this.seq, a }); }
  set(...a) { this.hush(() => super.set(...a)); this.send('set', a); }
  press(...a) { super.press(...a); this.send('press', a); }
  act(...a) { const r = this.hush(() => super.act(...a)); this.send('act', a); return r; }
  step(dt) { this.hush(() => super.step(dt)); }
  load(o) { super.load(o); this.latest = o; this.w.postMessage({ k: 'load', epoch: ++this.epoch, state: o }); }
  save() { if (!this.latest) return super.save(); if (typeof this.latest === 'string') this.latest = JSON.parse(this.latest); return { ...this.latest, ctl: { ...this.ctl } }; } // at most a second old; the switches are always current
  /** Called every frame: also tells the worker that the page is alive. */
  drive(run) { const now = performance.now(), key = run + '|' + this.speed; if (key === this.driven && now - (this.beat || 0) < 250) return; this.driven = key; this.beat = now; this.w.postMessage({ k: 'drive', run, speed: this.speed || 1 }); }
  record(list) { for (const e of list) { this.log.push(e); if (this.log.length > 400) this.log.splice(0, 100); } }
  receive(f) {
    if (f.epoch !== this.epoch) return; // left over from before a load
    if (f.k === 'crash') { this.onCrash?.(new Error(f.msg)); return; } if (f.k !== 'frame') return;
    if (f.keys) this.keys = f.keys; for (let i = 0; i < this.keys.length; i++) this.tags[this.keys[i]] = f.vals[i];
    this.time = f.time; this.record(f.log); if (f.save) this.latest = f.save;
    if (f.ack === this.seq) { Object.assign(this.ctl, f.ctl); Object.assign(this.alarms, f.alarms); Object.assign(this.faults, f.faults); this.s = f.s; } // otherwise a change of ours is still on its way
    Object.assign(this.core, f.core); Object.assign(this.turb, f.turb);
    for (const id in f.m) { const o = this.m[id], v = f.m[id]; o.n = v[0]; o.wear = v[1]; o.cmd = v[2]; o.trip = v[3]; o.cause = v[4]; }
    this.net.nodes.forEach((n, i) => { n.P = f.nodes[i * 3]; n.T = f.nodes[i * 3 + 1]; n.lvl = f.nodes[i * 3 + 2]; });
  }
}
/** A threaded plant, or an ordinary one where the browser will not start a worker. */
export function makePlant() {
  return new Promise((done) => {
    let w; const plain = (why) => { clearTimeout(t); w?.terminate(); console.info('plant runs on the page thread:', why); done(new Plant()); }, t = setTimeout(() => plain('worker did not answer'), 4000);
    try { w = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))); } catch (e) { return plain(e.message); }
    w.onerror = (e) => plain(e.message || 'worker error'); w.onmessage = () => { clearTimeout(t); w.onerror = null; done(new ThreadedPlant(w)); };
  });
}
