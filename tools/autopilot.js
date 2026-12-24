// Scripted operator: runs the real procedures headlessly. Used to build starting states and as the full startup test.
import { Plant } from '../src/sim/plant.js';
export const DT = 0.1;
const L = [1, 2, 3, 4], per = (...n) => n.flatMap((x) => L.map((k) => x + k)), all = (n, v) => Object.fromEntries(L.map((k) => [n + k, v]));
export function run(p, sec, each) { const n = Math.round(sec / DT); for (let i = 0; i < n; i++) { p.step(DT); if (each && i % 4 === 0 && each(p) === true) return true; } return false; }
export function until(p, cond, max, what, each) { const t0 = p.time; const ok = run(p, max, (q) => { each?.(q); return cond(q); }); if (!ok) throw new Error(`timeout after ${max}s waiting for: ${what}\n${status(p)}`); return p.time - t0; }
export const status = (p) => { const T = p.tags, f = (k, d = 1) => `${k}=${(+T[k]).toFixed(d)}`; return [`t=${p.time.toFixed(0)}`, f('pzr.p', 2), f('pzr.lvl'), f('tavg'), f('tref'), f('nis.pr', 2), f('pwr.th', 0), f('boron', 0), f('sg1.p', 2), f('sg1.lvl'), f('sg2.lvl'), f('ms1.flow', 0), f('fw1.flow', 0), f('fw.t'), f('cond.p'), f('cond.lvl', 0), f('turb.rpm', 0), f('gen.mw', 0), f('turb.gv', 0), f('bank.CD', 0), f('loop1.flow', 0), f('VCT.lvl', 0), 'rps=' + p.s.rps + ' ' + p.s.tripCause, 'it' + p.net.iters].join(' '); };
export const press = (p, id) => { p.press(id); p.step(DT); };

export function coldShutdown() {
  const p = new Plant(), c = p.ctl, s = p.s; s.siBlk = 1;
  Object.assign(c, { ACC_ISO: 0, RHR_SRC: 1, RHR1: 2, PZR_SP: 2.6, RHR_HX: 25, CW_VENT: 0 }); s.act.RHSH = 1; p.net.J.RHSH.x = 1;
  p.core.settle(0, { Tin: 60, flow: 300, P: 2.6e6, Tsat: 226, boron: 2200, cool: [0, 1, 2].map(() => ({ T: 60, cov: 1, rho: 983 })) });
  run(p, 900); clean(p); return p;
}
export function clean(p) { press(p, 'ALM_ACK'); run(p, 1); press(p, 'ALM_RESET'); run(p, 1); p.log.length = 0; p.time = 0; p.s.stat = { trips: 0, maxT: 0 }; p.s.muTot = 0; p.s.energy = 0; delete p.s.grid; delete p.s.mt; for (const id in p.m) p.m[id].wear = 0; p.turb.wear = 0; }

export function hotStandby() {
  const p = new Plant(), c = p.ctl, n = p.net, N = n.N, set = (id, o) => n.fill(N[id], o), w = (T, P, ppm = 0) => ({ fill: 1, T, P, ppm }), B = 1900;
  for (const id of ['DC', 'C1', 'C2', 'C3', 'UP', 'UH', ...per('HL', 'SGA', 'SGB', 'XL', 'CL')]) set(id, w(302.5, 15.5e6, B));
  set('PZR', { fill: 0.32, T: 344.8, air: 0, ppm: B }); for (const k of L) { set('SG' + k, { fill: 0.635, T: 301.5, air: 0 }); set('SL' + k, { fill: 0, T: 301.5, air: 0 }); }
  set('LDL', w(45, 2.2e6, B)); set('VCT', { fill: 0.45, T: 45, P: 2.2e5, ppm: B }); set('CHS', w(45, 2.5e5, B)); set('CHD', w(45, 16e6, B)); set('RHS', w(35, 2e5, 2400)); set('RHD', w(35, 2e5, 2400));
  Object.assign(c, { PZR_SP: 15.5, RHR_SRC: 0, ACC_ISO: 1 }); for (const k of per('RCP')) c[k] = 2; for (const k of per('RCP')) { const m = p.m[k]; p.s.on[k] = 1; m.cmd = 1; m.n = 0.985; m.on = 1; }
  for (const j of per('RCP', 'HLN', 'SGI', 'UBEND', 'SGO', 'CLN')) n.J[j].w = 5700; for (const j of ['CORE0', 'CORE1', 'CORE2', 'CORE3']) n.J[j].w = 22800; for (const j of per('RCP')) n.J[j].n = 0.985;
  p.core.settle(0.3, { Tin: 302.5, flow: 22800, P: 15.5e6, Tsat: 345, boron: B, cool: [0, 1, 2].map(() => ({ T: 302.5, cov: 1, rho: 720 })) }); p.core.setPoisons('clean');
  Object.assign(c, { ARV_SP: 9.55, DUMP_SP: 9 });
  return p;
}

/** Hot standby to full power, the way the procedure binder tells the player to do it. */
export function startup(p, note = () => {}, from = 0) { STAGES.forEach((f, i) => { if (i >= from) { f(p, p.ctl, p.tags, (m) => note(`${m}  ${status(p)}`, i)); } }); return p; }
const hold = (p, pw, sur) => (q) => { const T = p.tags, n = q.x.nis, want = Math.min(sur, Math.max(-0.4, Math.log10(pw / Math.max(n, 1e-6)) * 2)); p.ctl.ROD_MOVE = T['nis.sur'] < want - 0.1 && q.core.banks.CD < 226 ? 2 : T['nis.sur'] > want + 0.15 ? 0 : 1; };
export const STAGES = [(p, c, T, say) => {
  // support systems, condenser, condensate
  Object.assign(c, { TLOP: 2, EHC: 2, TGR: 2, CW_VENT: 1, CWP1: 2 }); until(p, () => T['CWI.lvl'] > 50, 900, 'waterbox half full'); c.CWP2 = c.CWP3 = c.CWP4 = 2; until(p, () => T['CWI.lvl'] > 97, 900, 'waterbox full'); c.CW_VENT = 0; say('circ water');
  Object.assign(c, { VACBRK: 0, GLAND: 1, VACP: 2, HW_MU: 1, CDP1: 2 }); until(p, () => T['cond.p'] < 12, 3600, 'vacuum'); say('vacuum');
  until(p, () => T['FWH.lvl'] > 98 && T['CDH.lvl'] > 98, 3600, 'feed train full'); c.MFP1 = 2; for (const k of L) c['FWIV' + k] = 1; run(p, 120); say('feed');
}, (p, c, T, say) => {
  // warm steam lines through the bypasses
  Object.assign(c, { SL_DRN: 1, ...all('MSBV', 1) }); until(p, () => T['SH.p'] > T['sg1.p'] - 0.4, 7200, 'steam header warm'); Object.assign(c, all('MSIV', 1)); run(p, 60); Object.assign(c, all('MSBV', 0)); c.DUMP_MODE = 2; say('steam lines');
}, (p, c, T, say) => {
  // rods and criticality
  press(p, 'RX_RESET'); if (p.s.rps) throw new Error('trip did not reset: ' + p.log.slice(-3).map((l) => l.msg)); c.ROD_MOVE = 2;
  for (let i = 0; i < 2; i++) { c.ROD_SEL = i; until(p, () => T['bank.' + ['SA', 'SB'][i]] >= 227.9, 600, 'shutdown bank out'); } c.ROD_MOVE = 1; c.ROD_SEL = 6; say('shutdown banks out');
}, (p, c, T, say) => {
  // dilute to the estimated critical boron while rods hold it down
  if (p.targetB) { c.MU_MODE = 2; c.MU_RATE = 20; c.LTDN_ORF = 2; until(p, () => T.boron < p.targetB, 60000, 'dilution'); c.MU_MODE = 1; c.LTDN_ORF = 1; run(p, 300); say('diluted'); }
}, (p, c, T, say) => {
  const pull = (lim) => (q) => { c.ROD_MOVE = T['nis.sur'] < lim && q.core.banks.CD < 200 ? 2 : 1; };
  until(p, () => p.core.irAmps > 2e-10, 7200, 'P-6', pull(0.8)); press(p, 'SR_BLOCK'); say('critical');
  until(p, () => p.x.nis > 3, 7200, '3% power', hold(p, 4, 0.7)); say('3%'); until(p, () => p.x.nis > 11, 7200, '11%', hold(p, 14, 0.3)); press(p, 'IR_BLOCK'); press(p, 'PRL_BLOCK'); run(p, 300, hold(p, 14, 0.2)); say('14%');
}, (p, c, T, say) => {
  // turbine roll and synchronise
  c.SL_DRN = 0; c.T_LOAD = 0; c.T_SPD = 1500; c.T_ACC = 1; press(p, 'T_LATCH'); until(p, () => T['turb.rpm'] > 1492, 3600, '1500 rpm', hold(p, 14, 0.2)); c.EXC = 1; c.SYNC = 1; run(p, 60, hold(p, 14, 0.2)); say('rolled');
  c.T_SPD = 1501.6; until(p, () => Math.abs(T['gen.sync']) < 6 && Math.abs(p.turb.hz - 50) < 0.12, 1800, 'sync', hold(p, 14, 0.2)); c.GEN_BK = 2; run(p, 0.5); c.GEN_BK = 1; if (!p.turb.bk) throw new Error('breaker did not hold'); say('synchronised');
  c.T_LOAD = 230; c.T_RATE = 30; c.CDP2 = 2; run(p, 600, hold(p, 18, 0.2)); c.MFP2 = c.MFP3 = 2; c.MFP4 = c.CDP3 = 1; Object.assign(c, all('BK_UAT', 1)); c.DUMP_MODE = 1; say('on line');
}, (p, c, T, say) => {
  // follow turbine with rods on auto, dilution for the slow part
  c.ROD_SEL = 7; c.ROD_MOVE = 1; c.T_RATE = p.rate || 15; c.T_LOAD = p.fullMW || 1750;
  let dil = 0; until(p, () => p.core.pth > 4.55e9 || T['gen.mw'] > (p.fullMW || 1750) - 15, 40000, 'full power', (q) => { const cd = q.core.banks.CD; dil = cd > 200 ? 1 : cd < 175 ? 0 : dil; c.MU_MODE = dil ? 2 : 1; c.MU_RATE = 16; c.LTDN_ORF = 2; q.stepLog?.(q); }); c.MU_MODE = 1; c.T_LOAD = Math.round(T['gen.mw']); say('full power reached'); run(p, 900); say('full power');
}];
