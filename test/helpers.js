import ics from '../src/sim/ics.js';
import { Plant } from '../src/sim/plant.js';
export const from = (id, faults = [], ctl = {}) => { const p = new Plant(); p.load(ics[id]); for (const f of faults) p.faults[f] = 1; Object.assign(p.ctl, ctl); return p; };
export const run = (p, sec, each) => { for (let i = 0; i < sec * 10; i++) { p.step(0.1); each?.(p); } return p; };
export const finite = (p) => Object.entries(p.tags).filter(([, v]) => !Number.isFinite(v)).map(([k]) => k);
