// Wiring: simulation + screens + audio + 3D room + HUD, the physics loop, saves and rewind.
// displays.js, audio.js, plant.js and ics.js are optional at build time (tools/build.js substitutes empty modules).
import * as plantMod from '../sim/plant.js';
import { makePlant } from './threaded.js';
import * as icsMod from '../sim/ics.js';
import * as displays from './displays.js';
import * as audioMod from './audio.js';
import { Room } from './room.js';
import { MockSim, MOCK_SCREENS } from './mock-sim.js';
import { PROCEDURES } from './procedures.js';
import { createHud } from './hud.js';
import { store } from './store.js';

const AUTO_EVERY = 300, AUTO_KEEP = 12; // sim seconds, entries
const BUDGET = 14; // ms of physics per frame at 60 fps; slower displays get up to half of each frame

const loading = document.getElementById('loading');
function fail(msg) {
  loading.style.display = 'flex';
  loading.classList.add('error');
  document.getElementById('loading-msg').textContent = msg;
}

const copy = o => JSON.parse(JSON.stringify(o));

/** What is broken right now; keys are the outcome report's sections. */
function damage(sim) {
  const d = {};
  if (sim.core?.failed > 0.01) d.fuel = sim.core.failed;
  if (sim.core?.melted > 0.01) d.melt = sim.core.melted;
  if (sim.s?.ctFail) d.ctmt = 1;
  if (sim.turb?.damaged > 0.5) d.turb = sim.turb.damaged;
  return d;
}

async function boot(data = {}) {
  const params = new URLSearchParams(location.search);
  const canvas = document.getElementById('view');
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) return fail('WebGL 2 is not available. Enable hardware acceleration or use a current browser.');
  probe.getExtension('WEBGL_lose_context')?.loseContext();

  const sim = params.has('mock') || !plantMod.Plant ? new MockSim() : params.has('onethread') ? new plantMod.Plant() : await makePlant();
  if (params.has('dark')) sim.dark = true;
  const fresh = copy(sim.save());
  const screens = { ...MOCK_SCREENS, ...(displays.SCREENS || {}) };
  const AudioClass = audioMod.Audio;
  let audio = null;
  try { audio = AudioClass ? new AudioClass() : null; } catch (e) { console.warn('audio', e); }
  // browsers only allow sound after a user gesture
  if (audio) for (const ev of ['pointerdown', 'pointerup', 'keydown']) window.addEventListener(ev, () => audio.unlock());

  const room = new Room(canvas, sim, { screens, audio });

  const game = {
    sim, room, audio, procedures: PROCEDURES,
    started: false, paused: true, actual: 1, ring: [], seen: {}, random: null,

    /** A save wrapper: the plant plus what the operator has ticked off. */
    snapshot() { return { game: 'unit1', v: 2, sim: sim.save(), ticks: copy(hud.ticks()) }; },

    /** Load a plant state; restores the old one and throws if it cannot be run. */
    restore(state) {
      const before = copy(sim.save()), speed = sim.speed;
      try {
        sim.load(copy(state));
        sim.step(0.05); // refresh every instrument
      } catch (e) {
        sim.load(before);
        sim.speed = speed;
        throw e;
      }
      sim.speed = 1;
      game.random = null;
      game.seen = damage(sim);
      hud.reset();
    },

    startNew(kind) {
      let state = icsMod.default?.[kind];
      let missing = false;
      if (!state) { state = fresh; missing = true; }
      try { game.restore(state); }
      catch (e) { console.error('initial condition', kind, e); missing = true; game.restore(fresh); }
      sim.act('clearFaults');
      hud.setTicks({});
      game.ring = [];
      game.begin();
      game.autosave();
      if (missing) hud.notice('That starting point is not available in this build. The plant is in its default state.');
    },

    /** Load a save wrapper (slot, autosave, pasted text). */
    loadWrapper(w) {
      if (!w?.sim?.ctl) throw new Error('This is not a Unit 1 save.');
      if (!w.sim.net?.n?.SG4) throw new Error('This save is from the old 600 MW plant. Its pipes and core do not fit the new one.');
      game.restore(w.sim);
      hud.setTicks(w.ticks || {});
      game.ring = [];
      game.begin();
      game.autosave();
    },

    begin() { game.started = true; game.paused = false; hud.begin(); },

    autosave() {
      if (!game.started) return;
      const w = game.snapshot();
      const prev = game.ring.at(-1);
      // bursts (menu, fault switches) keep the earlier point rather than crowding out the history
      if (!prev || sim.time - prev.time >= 30 || sim.time < prev.time) {
        game.ring.push({ time: sim.time, data: w, bad: damage(sim) });
        while (game.ring.length > AUTO_KEEP) game.ring.shift();
      }
      game.lastAuto = sim.time;
      store.set('auto', w);
    },

    /** Autosaves usable as a way back from the damage listed in `bad`, newest first. */
    rewindPoints(bad = []) {
      return game.ring.filter(e => bad.every(k => !e.bad[k])).reverse();
    },

    rewind(entry) {
      game.restore(entry.data.sim);
      hud.setTicks(entry.data.ticks || {});
      game.ring = game.ring.filter(e => e.time <= entry.time);
      game.lastAuto = sim.time;
      game.paused = true;
    },
  };
  const hud = createHud(game);

  sim.onCrash = e => { console.warn('physics step failed', e); game.paused = true; hud.crash(e); };
  let seenT;
  let last = performance.now(), acc = 0, winReal = 0, winSim = 0, sinceHud = 1;
  function frame(now) {
    const real = Math.max(0, (now - last) / 1000), dt = Math.min(0.25, real);
    last = now;
    sim.drive?.(game.started && !game.paused);
    if (game.started && !game.paused) {
      const speed = sim.speed || 1, h = speed <= 10 ? 0.05 : speed <= 120 ? 0.1 : 0.2, t0 = performance.now(), simT0 = sim.time, budget = Math.max(BUDGET, Math.min(80, real * 500));
      if (!sim.threaded) acc += dt * speed; // otherwise the plant keeps its own time
      try {
        while (acc >= h && performance.now() - t0 < budget) { sim.step(h); acc -= h; }
      } catch (e) {
        console.warn('physics step failed', e);
        acc = 0;
        game.paused = true;
        hud.crash(e);
      }
      acc = Math.min(acc, h); // never build up a backlog
      winReal += Math.min(real, 1); winSim += sim.threaded ? Math.max(0, sim.time - (seenT ?? sim.time)) : sim.time - simT0; seenT = sim.time;
      if (winReal > 1.5) { game.actual = winSim / winReal; winReal = winSim = 0; }
      const r = game.random;
      if (r && sim.time >= r.at) { sim.act('fault', r.id, 1); game.random = null; hud.faultsChanged(); }
      for (const k in damage(sim)) if (!(k in game.seen)) { game.seen[k] = 1; hud.report(k); }
      if (sim.time - game.lastAuto >= AUTO_EVERY) game.autosave();
    } else { winReal = winSim = acc = 0; seenT = undefined; game.actual = sim.speed || 1; }
    sinceHud += real;
    if (sinceHud >= 0.25) { sinceHud = 0; hud.tick(); }
    hud.frame(now / 1000);
    audio?.update(sim, Math.min(dt, 0.1));
    room.update(Math.min(dt, 0.1));
    requestAnimationFrame(frame);
  }

  // tags must be filled before the room is first seen
  try { sim.step(0.05); } catch (e) { console.warn(e); }
  room.update(0);
  loading.style.display = 'none';

  window.claude?.hot?.snapshot?.(() => (game.started ? { save: game.snapshot() } : {}));
  let resumed = false;
  if (data.save) {
    try { game.loadWrapper(data.save); resumed = true; } catch (e) { console.warn('hot restore', e); }
  }
  if (!resumed) hud.menu();
  window.addEventListener('pagehide', () => game.autosave());
  requestAnimationFrame(frame);
  window.__app = { room, sim, audio, game, hud };
}

// let the loading overlay paint before the heavy build
function start(data) {
  requestAnimationFrame(() => setTimeout(() => {
    boot(data).catch(e => { console.error(e); fail('The control room failed to start: ' + e.message); });
  }, 0));
}
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
