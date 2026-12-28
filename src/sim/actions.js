// Everything the menus may do to a plant besides switches and buttons. Plain names and arguments, so the same call can be
// carried out here or sent to the thread that runs the plant.
import { startJob } from './maintenance.js';
import { setSeason } from './grid.js';
export const ACTIONS = {
  fault: (p, id, on) => { p.faults[id] = on; },
  clearFaults: (p) => { for (const id in p.faults) p.faults[id] = 0; },
  job: (p, id, type) => startJob(p, id, type),
  wearRate: (p, rate) => { if (p.s.mt) p.s.mt.rate = rate; },
  season: (p, name) => { if (p.s.grid) setSeason(p.s.grid, name, p.time); },
};
