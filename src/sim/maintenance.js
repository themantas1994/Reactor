// Wear and repair. Wear grows with real duty (hours, starts, bubbles, heat, moisture, fouling water) and acts through the
// physics: pump head and bearing friction, heat exchange, turbine efficiency, leaks, diesel reliability.
const P = (name, group, rate, idle, cost, big) => ({ name, group, kind: 'motor', rate, idle, jobs: { service: [cost, 2.5, 0.12], replace: [big, 8, 0] } });
const pumps = {
  RCP: P('Reactor coolant pump', 'Reactor side', 0.06, 0, 120e3, 600e3), CHP: P('Charging pump', 'Reactor side', 0.08, 0.008, 18e3, 85e3), RHR: P('RHR pump', 'Safety pumps', 0.06, 0.01, 16e3, 80e3), SIP: P('SI pump', 'Safety pumps', 0.08, 0.01, 20e3, 110e3), CSP: P('Spray pump', 'Safety pumps', 0.08, 0.01, 14e3, 70e3), AFP: P('Aux feed pump', 'Safety pumps', 0.08, 0.01, 15e3, 75e3),
  MFP: P('Main feed pump', 'Steam side', 0.10, 0, 45e3, 220e3), CDP: P('Condensate pump', 'Steam side', 0.09, 0, 30e3, 140e3), CWP: P('Circulating pump', 'Cooling water', 0.09, 0, 35e3, 160e3), SWP: P('Service water pump', 'Cooling water', 0.08, 0.01, 14e3, 70e3), CCP: P('Component cooling pump', 'Cooling water', 0.07, 0.01, 12e3, 60e3), IAC: P('Air compressor', 'Cooling water', 0.09, 0.01, 6e3, 30e3),
};
export const PARTS = {};
for (const k in pumps) for (const n of k === 'IAC' ? [1, 2, 3] : [1, 2]) PARTS[k + n] = { ...pumps[k], id: k + n, name: `${pumps[k].name} ${n}`, effect: 'Worn: less pressure, more vibration and heat, then it seizes.' };
const add = (id, name, group, effect, need, jobs) => (PARTS[id] = { id, name, group, kind: 'part', effect, need, jobs });
add('COND', 'Condenser tubes', 'Steam side', 'Slime and shells from the sea: worse vacuum, less electricity. Works at half capacity while being cleaned.', '', { service: [30e3, 3, 0.02] });
add('BLADE', 'Turbine blades', 'Steam side', 'Erosion from wet steam: fewer megawatts from the same heat.', 'turbine', { service: [160e3, 5, 0.3], replace: [850e3, 14, 0] });
add('TBRG', 'Turbine bearings', 'Steam side', 'Worn: hot bearings, vibration, then a trip.', 'turbine', { replace: [180e3, 6, 0] });
add('HTR', 'Feedwater heaters', 'Steam side', 'Scale: colder feedwater, so more heat is needed for each megawatt.', '', { service: [40e3, 4, 0.05] });
for (const n of [1, 2]) {
  add('SG' + n, `Steam generator ${n} tubes`, 'Reactor side', 'Deposits: lower steam pressure. Badly worn tubes start to leak. Running blowdown slows this.', 'cold', { service: [420e3, 12, 0.03] });
  add('SEAL' + n, `Coolant pump ${n} seal`, 'Reactor side', 'Worn: reactor water leaks into the containment.', 'pump' + n, { replace: [240e3, 6, 0] });
  add('PORV' + n, `Pressurizer relief valve ${n}`, 'Reactor side', 'Every opening scores the seat, then it seeps. Close its block valve to stop the seep.', 'block' + n, { service: [55e3, 3, 0] });
}
for (const n of ['A', 'B']) add('DG' + n, `Emergency diesel ${n}`, 'Safety pumps', 'Stale and dirty: below 40% it may refuse to start when you need it.', '', { service: [22e3, 3, 0.03], replace: [260e3, 10, 0] });
add('DISC', 'Pressurizer relief tank', 'Reactor side', 'Fills up when relief valves open, then its disc bursts. This drains and cools it and fits a new disc.', 'burst', { replace: [35e3, 3, 0] });
add('RWST', 'Emergency water tank (RWST)', 'Safety pumps', 'Emptied by safety injection and spray. This refills it with borated water.', 'tank', { service: [60e3, 4, 0] });
add('SUMP', 'Containment floor', 'Safety pumps', 'Leaked water on the floor. This pumps it out and cleans it.', 'tank', { service: [40e3, 3, 0] });
add('CORE', 'Reactor fuel', 'Reactor side', 'Cracked fuel rods leak radioactivity into the water. The reactor can still run, but it will not heal. Damaged fuel is swapped and the water cleaned.', 'open', { replace: [0, 30, 0] });
add('CTMT', 'Containment building', 'Reactor side', 'Sealed. After a failure it leaks to the outside until it is repaired.', 'open', { replace: [1200e3, 24, 0] });

/** Price now. Fuel depends on how much is damaged; insurance caps the bill. */
export const costOf = (p, id, type) => (id === 'CORE' ? Math.round(Math.min(3e6, 400e3 + 5e6 * p.core.failed + 20e6 * p.core.melted) / 1e4) * 1e4 : PARTS[id].jobs[type][0]);
const creditFor = (id) => (id === 'CORE' || id === 'CTMT' ? 3.5e6 : CREDIT); // the insurer lends for the big ones
export const CREWS = 3, CREDIT = 500e3, DAY = 86400;
export const RATES = { off: 0, real: 0.05, game: 1, hard: 2.5 };
export const newUpkeep = () => { const w = {}, k = {}; for (const id in PARTS) { k[id] = 0.6 + Math.random(); w[id] = /^(DISC|CORE|CTMT|RWST|SUMP)$/.test(id) ? 0 : Math.random() * 0.1; } return { w, k, jobs: [], spent: 0, rate: 'game', acc: 0, was: {}, fail: {} }; };
export const wearOf = (p, id) => (PARTS[id].kind === 'motor' ? p.m[id].wear : id === 'TBRG' ? p.turb.wear : id === 'DISC' ? (p.s.prtBurst ? 1 : p.net.N.PRT.lvl > 0.86 || p.net.N.PRT.T > 80 ? 0.5 : 0) : id === 'RWST' ? Math.max(0, 1 - p.net.N.RWST.lvl / 0.94) : id === 'SUMP' ? Math.min(1, p.net.N.CTMT.lvl * 45 / 1.5) : id === 'CTMT' ? (p.s.ctFail ? 1 : 0) : id === 'CORE' ? (p.core.failed > 0 ? Math.max(0.3, p.core.failed) : 0) : id.startsWith('SEAL') ? Math.max(p.s.mt.w[id], p.s.sealF[id[4] - 1]) : p.s.mt.w[id]) || 0;
/** Take the standing water out of a node and leave its air and vapour. */
function pumpOut(n) { const d = n.Ml * 0.995, k = n.M > 0 ? d / n.M : 0; n.M -= d; n.U -= d * n.uL; n.B *= 1 - k; n.X *= 1 - k; }
function setWear(p, id, v) {
  if (PARTS[id].kind === 'motor') { p.m[id].wear = v; return; }
  if (id === 'TBRG') p.turb.wear = v; else if (id === 'DISC') { p.s.prtBurst = 0; p.net.fill(p.net.N.PRT, { fill: 0.7, T: 35, P: 1.2e5 }); } else if (id === 'RWST') p.net.fill(p.net.N.RWST, { fill: 0.95, T: 25, ppm: 2400 }); else if (id === 'SUMP') pumpOut(p.net.N.CTMT); else if (id === 'CTMT') { p.s.ctFail = 0; p.net.J.CTLK.Cv = 5e-7; } else if (id === 'CORE') { p.core.repair(); for (const n of p.net.nodes) n.X = 0; p.s.fuelSaid = p.s.meltSaid = 0; } else if (id.startsWith('SEAL')) p.s.sealF[id[4] - 1] = 0; if (id === 'BLADE' && v === 0) p.turb.damaged = 0; p.s.mt.w[id] = v;
}
export const jobOn = (p, id) => p.s.mt?.jobs.find((j) => j.id === id);
/** '' if the job may start, otherwise what stands in the way. */
export function blocker(p, id, type) {
  const c = PARTS[id], cost = costOf(p, id, type), u = p.s.mt; if (jobOn(p, id)) return 'work is under way';
  if (u.jobs.length >= CREWS) return `all ${CREWS} crews are busy`; if (p.s.grid.cash - cost < -creditFor(id)) return 'not enough money, even with credit';
  if (id === 'RWST' && p.net.N.RWST.lvl > 0.9 || id === 'SUMP' && p.net.N.CTMT.lvl * 45 < 0.05) return 'nothing to do'; if (c.need === 'tank' && (p.s.si || p.s.cs)) return 'reset safety injection and spray first'; if (id === 'SUMP' && p.net.N.CTMT.P > 1.3e5) return 'containment pressure is still too high';
  if (id === 'DISC' && !wearOf(p, id) || id === 'CTMT' && !p.s.ctFail || id === 'CORE' && !p.core.failed) return 'it is intact';
  if (c.need === 'open') { if (p.core.latched) return 'trip the reactor first'; if (p.net.N.HL1.T > 95 || p.net.N.PZR.P > 3.5e6) return 'cool the reactor below 95 °C and bring pressure below 3.5 MPa'; if (p.net.N.UP.lvl < 0.5) return 'refill the reactor vessel first'; } if (c.need === 'cold' && p.net.N.HL1.T > 95) return 'cool the reactor below 95 °C first'; if (c.need === 'turbine' && (p.turb.rpm > 10 || p.turb.bk)) return 'stop the turbine first (turning gear is fine)';
  if (/^pump/.test(c.need) && (p.m['RCP' + c.need[4]].n > 0.05 || p.net.N.PZR.P > 3.5e6)) return `stop coolant pump ${c.need[4]} and bring pressure below 3.5 MPa`; if (/^block/.test(c.need) && p.s.act['PBLK' + c.need[5]] > 0.02) return `close PORV block valve ${c.need[5]} first`;
  if (c.kind === 'motor' && p.m[id].cmd) return 'stop it first'; if (c.kind === 'motor' && p.m[id].n > 0.3) return 'let it coast down'; return '';
}
export function startJob(p, id, type) {
  const why = blocker(p, id, type); if (why) return why; const [, h, to] = PARTS[id].jobs[type], cost = costOf(p, id, type), u = p.s.mt;
  p.s.grid.cash -= cost; u.spent += cost; u.jobs.push({ id, type, from: p.time, end: p.time + h * 3600, to }); p.say(`Maintenance: ${type === 'service' ? 'servicing' : 'replacing'} ${PARTS[id].name.toLowerCase()}, ${h} hours, $${cost.toLocaleString('en-US')}`, 3); return '';
}

export function stepUpkeep(p, dt) {
  const u = p.s.mt, { m, net, turb, s } = p, J = net.J;
  for (const j of u.jobs) if (p.time >= j.end) { setWear(p, j.id, Math.min(j.to, wearOf(p, j.id))); if (j.id[0] === 'D' && j.id[1] === 'G') u.fail[j.id] = 0; p.say(`Maintenance finished: ${PARTS[j.id].name.toLowerCase()}. It is ready for service.`, 3); j.done = 1; }
  if (u.jobs.some((j) => j.done)) u.jobs = u.jobs.filter((j) => !j.done);
  u.acc += dt; if (u.acc < 5) return; const d = u.acc / DAY * (RATES[u.rate] ?? 1), load = Math.max(0, turb.mw) / 600; u.acc = 0; if (!d) return;
  const grow = (id, perDay) => { if (!jobOn(p, id)) u.w[id] = Math.min(1, u.w[id] + perDay * u.k[id] * d); };
  for (const id in PARTS) {
    const c = PARTS[id]; if (c.kind !== 'motor') continue; const o = m[id], on = o.n > 0.5, q = J[id === 'AFP1' ? 'AFM1' : id === 'AFP2' ? 'AFM2' : id]; if (jobOn(p, id)) continue;
    o.wear = Math.min(1, (o.wear || 0) + ((on ? c.rate * (q && q.cav < 0.7 ? 12 : 1) : c.idle) * d + (on && !u.was[id] && !id.startsWith('IAC') ? 0.004 * Math.min(1, RATES[u.rate]) : 0)) * u.k[id]); u.was[id] = on ? 1 : 0;
  }
  const sea = net.N.SEA.T; if (J.CWT.w > 2000) grow('COND', 0.14 * (0.5 + sea / 16)); grow('BLADE', 0.035 * load + (J.HP.w > 5 ? 0.6 * Math.max(0, J.HP.ml - 0.02) : 0)); grow('HTR', 0.05 * load); if (turb.rpm > 100) turb.wear = Math.min(1, (turb.wear || 0) + 0.012 * u.k.TBRG * d);
  for (const n of [1, 2]) { grow('SG' + n, 0.03 * load * (p.ctl['BLDN' + n] ? 0.35 : 1)); if (m['RCP' + n].n > 0.5) grow('SEAL' + n, 0.03); const open = J['PORV' + n].x > 0.5; if (open && !u.was['PORV' + n]) u.w['PORV' + n] = Math.min(1, u.w['PORV' + n] + 0.12 * Math.min(1, RATES[u.rate])); u.was['PORV' + n] = open ? 1 : 0; grow('PORV' + n, 0.004); }
  for (const n of ['A', 'B']) { const g = p.elec.dg[n], on = g.rpm > 300; grow('DG' + n, on ? 0.12 : 0.05); if (on && !u.was['DG' + n]) u.w['DG' + n] = Math.min(1, u.w['DG' + n] + 0.01); if (!on && u.was['DG' + n]) u.fail['DG' + n] = 0; u.was['DG' + n] = on ? 1 : 0; const w = u.w['DG' + n]; if (!on && w > 0.6 && u.fail['DG' + n] === undefined || w > 0.6 && Math.random() < 0.002) u.fail['DG' + n] = Math.random() < (w - 0.6) * 2 ? 1 : 0; if (w <= 0.6) u.fail['DG' + n] = 0; }
}
