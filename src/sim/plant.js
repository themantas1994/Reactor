// The plant: joins core, fluid network, electrical system and turbine, and runs the machinery, automatic controls,
// protection system and instruments. All persistent state outside the sub-models lives in `s`, a plain object.
import { buildNetwork, LOOPS, TRAINS } from './topology.js';
import { Core } from './core.js';
import { Elec } from './elec.js';
import { Turbine, RPM } from './turbine.js';
import { FAULTS } from './faults.js';
import { newGrid, stepGrid, capability, RAMP, clock } from './grid.js';
import { ACTIONS } from './actions.js';
import { newUpkeep, stepUpkeep, jobOn, wearOf, PARTS } from './maintenance.js';
import { CONTROLS, ALARMS, defaultCtl } from './catalog.js';
import { hf, hg, tsat, psat, rhof, expansionWork, CVA, PATM } from './steam.js';

const DT0 = 33, LOAD_P = 6.4e6, TNL = 303, TFL = 312.7; // full-power loop temperature rise, first-stage pressure at full load, average temperature at no and full load
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const MW = 1e6, UASG = 67e6, UAHP = 1.9e7; // W/K per half tube bundle; top feed heaters
const cpw = (T) => hf(Math.min(T, 365) + 1) - hf(Math.min(T, 365));

// id: [bus, kW, junctions driven, sequence delay after bus recovery, start time]
const MOTORS = {};
for (const k of LOOPS) {
  const es = 'ES' + TRAINS[k - 1], b = 'B' + k;
  Object.assign(MOTORS, { ['RCP' + k]: [b, 9500, ['RCP' + k], 0, 20], ['CWP' + k]: [b, 3900, ['CWP' + k], 0, 6], ['MFP' + k]: [b, 10800, ['MFP' + k], 0, 5], ['RCPOL' + k]: [b, 20, [], 0, 1],
    ['SWP' + k]: [es, 620, ['SWP' + k], 15, 3], ['CCP' + k]: [es, 380, ['CCP' + k], 10, 2], ['RHR' + k]: [es, 450, ['RHR' + k], 7, 2], ['SIP' + k]: [es, 700, ['SIP' + k], 4, 2], ['AFP' + k]: [es, 720, ['AFM' + k], 25, 2] });
  if (k < 4) MOTORS['CDP' + k] = [b, 5600, ['CDP' + k], 0, 3];
}
Object.assign(MOTORS, {
  CHP1: ['ESA', 1050, ['CHP1'], 1, 2], CHP2: ['ESD', 1050, ['CHP2'], 1, 2], CSP1: ['ESA', 400, ['CSP1'], 20, 2], CSP2: ['ESD', 400, ['CSP2'], 20, 2],
  IAC1: ['ESA', 110, [], 35, 2], IAC2: ['ESD', 110, [], 35, 2], IAC3: ['B1', 110, [], 0, 2], CTF1: ['ESB', 250, [], 30, 3], CTF2: ['ESC', 250, [], 30, 3],
  TLOP: ['B1', 220, [], 0, 1.5], EHC: ['B2', 90, [], 0, 1], TGR: ['B1', 80, [], 0, 2], VACP: ['B2', 500, [], 0, 2], TLOE: ['DCA', 40, [], 0, 1],
});
// valves: control id -> junctions with simple open/close action and stroke time (s)
const VALVES = { PBLK1: [[], 8], PBLK2: [[], 8], SEAL_INJ: [LOOPS.map((k) => 'SEAL' + k), 5], ACC_ISO: [LOOPS.map((k) => 'ACI' + k), 15], CW_VENT: [['CWV', 'CWOV'], 5], VACBRK: [['VBRK'], 10], SL_DRN: [LOOPS.map((k) => 'SLD' + k), 5], RV_VENT: [['RVV'], 5], EMER_BOR: [['EBOR'], 5] };
for (const k of LOOPS) for (const [v, t] of [['MSIV', 5], ['MSBV', 10], ['FWIV', 8], ['BLDN', 10]]) VALVES[v + k] = [[v + k], t];
const VENTED = ['CDH', 'FPS', 'FWH', ...LOOPS.flatMap((k) => ['FL' + k, 'AF' + k]), 'SID', 'CHD', 'CHS', 'RHS', 'RHD', 'CCD', 'SWD'];
// air compressors in AUTO: start below the first pressure, run until the second (bar). Without the gap a motor would start every second and burn out.
const AIR = [['IAC1', 6.5, 7.4], ['IAC2', 6.1, 7.3], ['IAC3', 5.8, 7.2]];
// pumps whose middle position keeps the last command. All but the coolant pumps also start by themselves as a spare, see spare().
const HOLDS = new Set([...LOOPS.flatMap((k) => ['RCP' + k, 'CWP' + k, 'MFP' + k]), 'CDP1', 'CDP2', 'CDP3']);
const four = (p) => LOOPS.map((k) => p + k), SPARES = { MFP: four('MFP'), CDP: ['CDP1', 'CDP2', 'CDP3'], CWP: four('CWP') }, SPARE_NAME = { MFP: 'Main feed pump', CDP: 'Condensate pump', CWP: 'Circulating pump' };

export class Plant {
  constructor() {
    this.net = buildNetwork(); this.core = new Core(); this.elec = new Elec(); this.turb = new Turbine();
    this.m = {}; this.ctl = defaultCtl(); this.tags = {}; this.alarms = {}; this.faults = {}; this.log = []; this.speed = 1; this.time = 0; this.n = 0;
    for (const p in ALARMS) for (const [id] of ALARMS[p]) this.alarms[id] = 0;
    for (const f of FAULTS) this.faults[f.id] = 0;
    for (const id in MOTORS) { const [bus, kW, , seq, ts] = MOTORS[id]; this.m[id] = this.elec.motor(id, bus, kW, { tStart: ts, ...(id.startsWith('RCP') && id.length === 4 ? { tCoast: 12 } : {}), ...(seq ? { tSeq: seq } : {}) }); }
    this.s = { act: {}, on: {}, pi: {}, lag: {}, rps: 0, tripCause: '', si: 0, siBlk: 0, cs: 0, ci: 0, msi: 0, fwi: 0, afw: 0, srBlk: 0, irBlk: 0, prlBlk: 0, ia: 7, seal: [40, 40, 40, 40], sealF: [0, 0, 0, 0],
      swell: [0, 0, 0, 0], mu: 0, muTot: 0, autoMu: 0, horn: 0, energy: 0, tHist: null, hr: 0, brkL: 0, flo: 0, lowSuct: 0, prtBurst: 0, ctFail: 0, h2burn: 0, wetT: 0, p: {}, stat: { trips: 0, maxT: 0 } };
    this.pressed = {}; this.pt = {};
  }

  // ---- operator interface
  set(id, v) { if (!(id in this.ctl)) return; const c = CONTROLS[id]; if (c && c.type === 'pb') { if (v) this.press(id); return; }
    const was = this.ctl[id]; this.ctl[id] = v; if (v > was) { const why = this.holding(id); if (why) this.say(`${c?.label ?? id} held: ${why}`, 2); } }
  /** Why a control set to open or start is not obeying, in plain words; '' when nothing overrides it. */
  holding(id) {
    const { s, ctl: c, m, net } = this, noAir = s.ia < 3 ? 'instrument air is lost' : ''; if (!(c[id] > 0)) return '';
    const job = s.mt && jobOn(this, id); if (job) return `a maintenance crew is working on it until ${clock(job.end)}`;
    const iso = s.fwi ? (s.si ? 'safety injection has isolated feedwater. Press SI RESET' : 'steam generator level is too high. It releases below 80%') : '';
    const msi = s.msi ? 'steam line isolation is active. Press CTMT ISOL RESET once containment pressure is below 60 kPa' : '';
    if (/^FWIV/.test(id)) return iso; if (/^(FCV|FBV)/.test(id)) return iso || noAir; if (/^MFP/.test(id) && iso) return iso;
    if (/^MSIV/.test(id)) return msi || noAir; if (/^MSBV/.test(id)) return msi;
    if (/^BLDN/.test(id)) return s.afw ? 'auxiliary feed is actuated' : s.ci ? 'containment isolation is active. Press CTMT ISOL RESET' : '';
    if (id === 'LTDN_ISO') return s.ci ? 'containment isolation is active. Press CTMT ISOL RESET' : s.ltLow ? 'pressurizer level is too low' : noAir;
    if (id === 'RHR_SRC' && c[id] === 1 && s.act.RHSH < 0.5 && net.N.HL1.P > 3.2 * MW) return 'reactor pressure is above 3.2 MPa';
    return m[id]?.trip ? `tripped on ${m[id].cause || 'a fault'}. Turn to STOP to reset` : '';
  }
  press(id) { this.pressed[id] = 1; }
  act(name, ...a) { return ACTIONS[name](this, ...a); }
  say(msg, pri = 3) { this.log.push({ t: this.time, msg, pri }); if (this.log.length > 400) this.log.splice(0, 100); }

  // ---- helpers
  slew(id, target, tStroke, dt) { const a = this.s.act, x = a[id] ?? target, d = dt / tStroke; return (a[id] = x + clamp(target - x, -d, d)); }
  lag(id, v, tau, dt) { const l = this.s.lag, x = l[id]; const y = x === undefined ? v : x + (v - x) * Math.min(1, dt / tau); return (l[id] = Math.abs(y) < 1e-6 ? 0 : y); }
  /** Velocity-limited PI controller, output 0..1, tracks the manual demand for bumpless transfer. */
  pi(id, err, kp, ki, dt, ff = 0) {
    const st = this.s.pi, raw = kp * err + ff + (st[id] ?? 0); const i = (st[id] ?? 0) + ki * err * dt;
    if ((raw < 1 || err < 0) && (raw > 0 || err > 0)) st[id] = clamp(i, -1, 1);
    return clamp(kp * err + ff + (st[id] ?? 0));
  }
  station(id, auto, dt, tStroke, failTo) { // M/A station: picks demand, moves the valve
    const c = this.ctl; let d = c[id + '.auto'] ? auto : c[id] / 100; if (c[id + '.auto']) c[id] = Math.round(d * 1000) / 10;
    if (failTo !== undefined && this.s.ia < 3) d = failTo; return this.slew(id, clamp(d), tStroke, dt);
  }
  heat(from, to, q, dt) { // heat exchanger duty, limited so neither side overshoots
    const C = 1 / (1 / Math.max(from.C, 1) + 1 / Math.max(to.C, 1)), mx = 0.4 * C * (from.T - to.T) / dt; if (Math.abs(q) > Math.abs(mx)) q = mx; from.Q -= q; to.Q += q; return q;
  }
  motorAuto(id, want) { // STOP / AUTO / START switch
    const p = this.ctl[id], on = this.s.on; if (p === 0) on[id] = 0; else if (p === 2) on[id] = 1; else if (!HOLDS.has(id)) on[id] = want ? 1 : 0; return (this.m[id].cmd = on[id] ? 1 : 0);
  }

  /** Pumps in AUTO start one at a time when fewer than `need` are working: more load, a trip, or one stopped by hand. Stopping is left to the operator. */
  spare(kind, need, ok, dt) {
    const { m, s, ctl: c, elec } = this, on = s.on, w = (s.spare ??= {}), ids = SPARES[kind], live = (id) => !m[id].trip && !jobOn(this, id) && elec.V[m[id].bus] > 0.7;
    if (!ok || ids.filter((id) => on[id] && live(id)).length >= need) { w[kind] = Math.min(w[kind] ?? 0, 0); if (w[kind] < 0) w[kind] = Math.min(0, w[kind] + dt); return; }
    w[kind] = (w[kind] ?? 0) + dt; if (w[kind] < 3) return;
    const id = ids.filter((q) => c[q] === 1 && !on[q] && live(q)).sort((a, b) => (m[a].wear || 0) - (m[b].wear || 0))[0]; if (!id) return;
    on[id] = m[id].cmd = 1; w[kind] = -8; this.say(`${SPARE_NAME[kind]} ${id.slice(-1)} started automatically`, 3);
  }

  step(dt) {
    const { net, core, elec, turb, m, ctl: c, s, faults: F } = this, N = net.N, J = net.J, pr = this.pressed; this.pressed = {};
    this.n++; this.time += dt;
    // ===== measurements (transmitter lag, channel faults)
    const pzrP = this.lag('pzrP', N.PZR.P - (F.PT_PZR ? Math.min(1.5 * MW, (s.pt1 = (s.pt1 || 0) + 4000 * dt)) : (s.pt1 = 0)), 0.5, dt), pzrPs = N.PZR.P, pzrL = this.lag('pzrL', N.PZR.lvl * 100, 1, dt);
    const Th = LOOPS.map((k) => this.lag('th' + k, N['HL' + k].T, 2, dt)), Tc = LOOPS.map((k) => this.lag('tc' + k, N['CL' + k].T, 2, dt));
    const tavg = (avg(Th) + avg(Tc)) / 2, nis = core.quad.reduce((a, b) => a + b, 0) / 4, ctP = N.CTMT.P - PATM, load = clamp(N.TC.P / LOAD_P, 0, 1.2) * (turb.bk ? 1 : 0), tref = TNL + (TFL - TNL) * Math.min(load, 1);
    const sgL = [0, 1, 2, 3].map((k) => { // narrow-range level: collapsed level plus bubble swell, so load and pressure swings shrink and swell it
      const g = N['SG' + (k + 1)], w = Math.max(0, J['SGS' + (k + 1)].w), sw = 4.7 * Math.pow(w / 650, 0.6) * Math.min(2.5, Math.sqrt(7.7e6 / g.P)); s.swell[k] += (sw - s.swell[k]) * Math.min(1, dt / 4);
      const h = g.lvl * g.H, mix = h + Math.min(s.swell[k], 0.75 * h); s['mix' + k] = mix; return clamp((mix - 9.4) / 3.6, 0, 1) * 100;
    });
    const sgLm = [F.LT_SG1 ? (s.lt1 ??= sgL[0]) : ((s.lt1 = undefined), sgL[0]), ...sgL.slice(1)].map((v, k) => this.lag('sgl' + k, v, 2, dt));
    const ms = LOOPS.map((k) => this.lag('ms' + k, J['SGS' + k].w, 1, dt)), fw = [0, 1, 2, 3].map((k) => this.lag('fw' + k, J['FCV' + (k + 1)].w + J['FBV' + (k + 1)].w, 1, dt));
    this.x = { pzrP, pzrL, Th, Tc, tavg, nis, ctP, load, tref, sgL, ms, fw };
    const P6 = core.irAmps > 1e-10, P10 = nis > 10, P7 = P10 || load > 0.1, P11 = pzrP < 13.6 * MW, dcOK = TRAINS.some((x) => elec.dc[x] > 90);

    this.protect(dt, pr, { P6, P10, P7, P11, dcOK, pzrPs, nis, sgL });

    // ===== wear and repair
    if (!s.mt) { s.mt = newUpkeep(); for (const id in PARTS) if (PARTS[id].kind === 'motor') m[id].wear = Math.max(m[id].wear || 0, s.mt.w[id]); }
    for (const id in PARTS) if (s.mt.k[id] === undefined) { s.mt.k[id] = 1; s.mt.w[id] = 0; } // equipment added since the save was made
    stepUpkeep(this, dt); const worn = s.mt.w, foul = (id, k) => 1 - k * worn[id];

    // ===== motors
    const running = (id) => m[id].n > 0.85, rhr = c.RHR_SRC === 1;
    // cooling water: trains 1 and 4 normally run, 2 and 3 take over for a missing one and join for safety injection or heat removal
    for (const q of ['SWP', 'CCP']) { this.motorAuto(q + 1, 1); this.motorAuto(q + 4, 1); this.motorAuto(q + 2, s.si || rhr || m[q + 1].n < 0.8); this.motorAuto(q + 3, s.si || rhr || m[q + 4].n < 0.8); }
    this.motorAuto('CHP1', 1); this.motorAuto('CHP2', s.si || m.CHP1.n < 0.8); for (const k of LOOPS) { this.motorAuto('RHR' + k, s.si); this.motorAuto('SIP' + k, s.si); this.motorAuto('AFP' + k, s.afw && !(F.AFW_F && k < 4)); }
    this.motorAuto('CSP1', s.cs); this.motorAuto('CSP2', s.cs);
    s.comp ??= {}; for (const [id, lo, hi] of AIR) { if (s.ia < lo) s.comp[id] = 1; else if (s.ia > hi) s.comp[id] = 0; this.motorAuto(id, s.comp[id]); }
    m.CTF1.cmd = m.CTF2.cmd = c.CTFAN ? 1 : 0; if (turb.rpm <= 1 || m.TLOP.n > 0.9) s.eop = 0; else if (turb.oilP < 1) s.eop = 1; this.motorAuto('TLOE', s.eop);
    for (const id of HOLDS) this.motorAuto(id, 0);
    // turbine auxiliaries: the shaft drives its own oil pump near full speed, the motor pump covers the rest
    const rpm = turb.rpm, was = s.on; this.motorAuto('TLOP', (c.TGR > 0 || rpm > 1) && (rpm < 1380 || (was.TLOP && rpm < 1470))); this.motorAuto('EHC', turb.oilP > 0.7); this.motorAuto('TGR', turb.oilP > 0.7 && rpm < (was.TGR ? 100 : 50));
    this.motorAuto('VACP', !c.VACBRK && c.GLAND && J.CWT.w > (was.VACP ? 5000 : 12000));
    for (const k of LOOPS) { // oil lift runs whenever its coolant pump is below speed, and in AUTO the pump waits for the oil
      const r = m['RCP' + k], ol = 'RCPOL' + k; this.motorAuto(ol, r.n < 0.9 && ((was['RCP' + k] && !r.trip) || r.n > 0.002)); if (c[ol] === 1 && r.cmd && !r.trip && r.n < 0.15 && m[ol].n < 0.8) r.cmd = 0;
    }
    const stm = ms.reduce((a, b) => a + Math.max(0, b), 0);
    this.spare('CWP', turb.latched || load > 0.02 ? (load < 0.35 ? 2 : load < 0.7 ? 3 : 4) : 0, N.CWI.lvl > 0.9 && !F.CW_F, dt); this.spare('CDP', stm < 40 ? 0 : stm < 1200 ? 1 : 2, N.COND.lev > 4.3, dt);
    this.spare('MFP', stm < 40 ? 0 : stm < 900 ? 1 : stm < 1900 ? 2 : 3, N.FPS.P > 1.2 * MW && !s.fwi && !F.MFW_T, dt);
    if (F.RCP1_T) m.RCP1.cmd = 0; for (const k of LOOPS) { if (F.MFW_T) m['MFP' + k].cmd = 0; if (F.CW_F) m['CWP' + k].cmd = 0; if (F.AFW_F && k < 4) m['AFP' + k].cmd = 0; if (F.SW_F) m['SWP' + k].cmd = 0; }
    for (const j of s.mt.jobs) if (m[j.id]) { m[j.id].cmd = 0; s.on[j.id] = 0; }
    const mfOff = () => { for (const k of LOOPS) { m['MFP' + k].cmd = 0; s.on['MFP' + k] = 0; } }; if (s.fwi) mfOff();
    if (LOOPS.some((k) => m['MFP' + k].cmd && running('MFP' + k)) && N.FPS.P < 0.8 * MW) { s.lowSuct += dt; if (s.lowSuct > 4) { mfOff(); (s.spare ??= {}).MFP = -60; this.say('Main feed pumps tripped: low suction pressure', 2); for (const k of LOOPS) if (c['MFP' + k] === 2) c['MFP' + k] = 1; } } else s.lowSuct = 0;
    const ccw = clamp(J.CCR.w / 700);
    for (const id in MOTORS) {
      const mo = m[id], js = MOTORS[id][2]; let W = 0.12 * MOTORS[id][1] * 1000 * mo.n ** 3;
      for (const jn of js) { const j = J[jn]; j.n = mo.n * (1 - 0.1 * (mo.wear || 0)); if (j.w > 0) W += j.w * j.dpp / Math.max(j.rho, 1) / j.pump.eta; } if (!js.length) W = 0.7 * MOTORS[id][1] * 1000 * mo.n ** 2;
      mo.load = W; mo.cool = id.startsWith('RCP') && id.length === 4 ? ccw : 1;
    }
    for (const k of LOOPS) { const r = m['RCP' + k]; if (r.n > 0.002 && r.n < 0.15 && r.cmd && m['RCPOL' + k].n < 0.8) r.wear = Math.min(1, (r.wear || 0) + 0.02 * dt); }
    const g = turb, swc = clamp(J.SWO.w / 900), bk = {}, dgCmd = {}, dgFail = {}, dgCool = {}, chgr = {};
    for (const k of LOOPS) { bk['SUT' + k] = c['BK_SUT' + k]; bk['UAT' + k] = c['BK_UAT' + k]; } for (const t of TRAINS) { bk['ES' + t] = c['BK_ES' + t]; bk['DG' + t] = c['BK_DG' + t]; chgr[t] = c['CHGR_' + t] && !(t === 'A' && F.DCA_F) ? 1 : 0; }
    for (const d in elec.dg) { dgCmd[d] = c['DG' + d]; dgFail[d] = F[`DG${d}_F`] || s.mt.fail['DG' + d] || jobOn(this, 'DG' + d) ? 1 : 0; dgCool[d] = d > 'D' ? 1 : swc; } // blackout diesels are cooled by air
    elec.step(dt, { offsite: F.LOOP ? 0 : 1, bk, dgCmd, dgSI: s.si, dgFail, dgCool, genOnline: g.bk, genKV: g.kv, genHz: g.hz, chgr });

    this.valves(dt, { pzrP, pzrL, tavg, tref, sgLm, ms, fw, load, running });

    // ===== heat sources and exchangers
    const flow = Math.abs(J.CORE1.w), C = ['C1', 'C2', 'C3'].map((k) => N[k]);
    const inp = this.ci ??= { cool: [{}, {}, {}] }; inp.Tin = J.CORE1.w >= 0 ? N.DC.T : N.UP.T; inp.flow = flow; inp.P = N.UP.P; inp.Tsat = tsat(N.UP.P); inp.boron = 1e6 * C[1].B / Math.max(C[1].Ml, 1);
    C.forEach((n, i) => { inp.cool[i].T = n.T; inp.cool[i].cov = clamp(n.lvl * 1.35); inp.cool[i].rho = (n.M) / n.V; });
    core.step(dt, inp); C.forEach((n, i) => (n.Q += core.Q[i]));
    if (core.h2 > 0) { const a = core.h2 * 14.4, n = N.UP; n.A += a; n.Y += a; n.U += a * CVA * n.T; n.M = Math.max(1e-6, n.M - core.h2 * 9); } if (core.rel > 0) N.C2.X += core.rel;
    // steam generators: tube bundle halves against the boiling side
    for (const k of LOOPS) {
      const sg = N['SG' + k], w = J['UBEND' + k].w, wet = clamp((s['mix' + (k - 1)] - 0.3) / 8.5), q0 = Math.abs(s['qsg' + k] || 0) / 1e9; let qt = 0;
      for (const n of [N['SGA' + k], N['SGB' + k]]) {
        const UA = UASG * foul('SG' + k, 0.3) * (0.4 + 0.6 * Math.min(1, Math.pow(q0, 0.35))) * wet * (1 - 0.95 * (n.A > 0 ? n.A / (n.A + n.Mv + 0.02 * n.Ml) : 0)), Cw = Math.abs(w) * cpw(n.T) * Math.min(1, J['UBEND' + k].ml + 0.5);
        const ue = Cw > 1e4 ? Cw * (Math.exp(Math.min(UA / Cw, 3)) - 1) : 0; // steam in the tubes condenses on them at full effect, with or without through-flow (reflux cooling)
        qt += this.heat(n, sg, Math.max(Math.min(ue, 4 * UA), 0.03 * UA, n.T > sg.T ? 0.6 * UA * (1 - n.lvl) : 0) * (n.T - sg.T), dt);
      }
      s['qsg' + k] = qt;
    }
    // condenser: steam side against circulating water, blanketed by air
    const cd = N.COND, wcw = Math.max(0, J.CWT.w * J.CWT.ml), fair = 1 / (1 + 4 * Math.max(0, cd.P - cd.pv) / cd.P), Cc = Math.max(wcw, 30) * 4186, UAc = 1.1e9 * foul('COND', 0.65) * (jobOn(this, 'COND') ? 0.5 : 1) * N.CWI.lvl * fair;
    this.qCond = this.heat(cd, N.CWO, Cc * (1 - Math.exp(-UAc / Cc)) * (cd.T - N.CWI.T), dt);
    // component cooling chain
    const hx = (h, cn, wh, wc, UA) => { const a = Math.max(wh, 0) * 4200, b = Math.max(wc, 0) * 4200, mn = Math.min(a, b); return mn < 1 ? 0 : mn * (1 - Math.exp(-UA / mn)) * 0.85 * (h.T - cn.T); };
    this.heat(N.CCD, N.SWD, hx(N.CCD, N.SWD, J.CCR.w, J.SWO.w, 9e6), dt); N.CCS.Q += 2.6e6 * clamp(J.CCR.w / 200) + 4e5 * LOOPS.reduce((a, k) => a + m['RCP' + k].n, 0) * ccw;
    const wr = LOOPS.reduce((a, k) => a + J['RHR' + k].w, 0); this.qRHR = this.heat(N.RHD, N.CCS, hx(N.RHD, N.CCD, wr * c.RHR_HX / 100, J.CCR.w, 6.5e6), dt);
    // letdown: regenerative exchanger warms charging, then component cooling
    const wl = Math.max(0, J.LTDN.w), wch = Math.max(0, J.CHG.w), qr = 0.8 * Math.min(wl, wch) * 4400 * Math.max(0, N.XL1.T - N.CHD.T); if (wl > 0.05) { N.LDL.Q -= qr; N.CL1.Q += qr; }
    if (N.LDL.T > 45 && ccw > 0) this.heat(N.LDL, N.CCS, Math.min(4.6e5 * ccw * (N.LDL.T - 40), 18e6), dt);
    // containment: ambient losses in, fan coolers out
    const fan = (m.CTF1.n + m.CTF2.n) / 2; N.CTMT.Q += 2.4e6 * clamp((tavg - 30) / 275); this.heat(N.CTMT, N.CCS, fan * (N.CTMT.T > 60 ? 2e6 : 2.8e5) * ccw * (N.CTMT.T - N.CCD.T), dt);
    // pressurizer heaters
    const uncov = N.PZR.lvl < 0.14, v1 = elec.V.B1 ** 2, v2 = Math.max(elec.V.B2, elec.V.ESB) ** 2; if (!uncov) N.PZR.Q += 1.0e6 * s.act.PZR_HTR * v1 + (s.bu ? 1.6e6 : 0) * v2;
    // feedwater heaters: extraction steam condenses on the feed side, only the coldest drains go back to the hotwell
    const ur0 = clamp(turb.rpm / RPM, 0, 1.15), urx = Math.max(0, 2 * ur0 - ur0 * ur0); let pExt = 0;
    // each heater group is fed from several taps along the expansion below `from`, so its steam has already done part of its work
    const ext = (from, cold, to, dr, UA, n, xl) => { const Tx = this.lag('x' + from.id, tsat(from.pv), 3, dt); if (!c.FW_HTR || to.lvl < 0.8 || from.T < to.T + 2 || from.Mv < 5) return; const q = UA * (Tx - 4 - to.T) * clamp(this.x.load * 4); if (!(q > 0)) return; let wk = 0; for (let i = 1; i <= n; i++) wk += expansionWork(from.P, from.T, 1 - xl, psat(cold.T + (to.T - cold.T) * i / n + 6), 0.91) / n; wk *= urx; pExt += net.bleed(from, to, dr, q, hf(to.T + 4), dt, wk) * wk; };
    const hf_ = foul('HTR', 0.92) * (jobOn(this, 'HTR') ? 0.4 : 1); ext(N.LPX, cd, N.CDH, cd, 1.4e8 * hf_, 3, J.LP2.ml); ext(N.MSR, N.CDH, N.FPS, N.CDH, 1.6e8 * hf_, 2, J.LP.ml); ext(N.TC, N.FPS, N.FWH, N.FPS, UAHP, 2, J.HP.ml); if (N.MSR.Ml > 300 && m.CDP1.n + m.CDP2.n + m.CDP3.n > 0.5) net.drain(N.MSR, N.FPS, (N.MSR.Ml - 300) / 8, dt); // drains are pumped or cascaded one heater back
    // vacuum pumps, steam traps
    if (m.VACP.n > 0.1 && cd.Vg > 1) { net._enth(cd); const f = 7 * m.VACP.n * dt / cd.Vg, dA = cd.A * f, dM = cd.Mv * f; cd.A -= dA; cd.M -= dM; cd.U -= dA * CVA * cd.T + dM * cd.hV; }
    J.INLK.x = F.VAC_L ? 1 : c.GLAND ? 0.012 : 0.6; J.GLS.x = c.GLAND ? 1 : 0;

    // ===== the grid outside, and its dispatcher
    let gd = s.grid; if (!gd?.wx) { const old = gd; gd = s.grid = newGrid(); gd.target = capability(gd, this.time); if (old) Object.assign(gd, { cash: old.cash, sold: old.sold, tOn: old.tOn, tOk: old.tOk, target: old.target, ref: old.ref, on: old.on, start: old.start }); } stepGrid(gd, dt, { t: this.time, mw: turb.mw, bk: turb.bk, connected: F.LOOP || F.GRID_R ? 0 : 1, house: (elec.totalLoad || 0) / MW }, (msg, pri) => this.say(msg, pri));
    N.SEA.T += (gd.now.sea - N.SEA.T) * Math.min(1, dt / 7200); s.sea = N.SEA.T; // the intake follows the season
    if (c.T_DISP === 1 && gd.on) { c.T_LOAD = gd.next && this.time > gd.next.at - 1 ? gd.next.mw : gd.target; c.T_RATE = RAMP; }

    // ===== turbine
    const r = clamp(turb.rpm / RPM, 0, 1.15), ur = Math.max(0, 2 * r - r * r), hpj = J.HP, lpj = J.LP, lp2 = J.LP2;
    hpj.wex = expansionWork(N.TC.P, N.TC.T, 1 - hpj.ml, N.MSR.P, 0.91 * foul('BLADE', 0.12)) * ur; lpj.wex = expansionWork(N.MSR.P, N.MSR.T, 1 - lpj.ml, N.LPX.P, 0.92 * foul('BLADE', 0.12)) * ur; lp2.wex = expansionWork(N.LPX.P, N.LPX.T, 1 - lp2.ml, cd.P, 0.935 * foul('BLADE', 0.12)) * ur; const pSh = Math.max(0, hpj.w) * hpj.wex + Math.max(0, lpj.w) * lpj.wex + Math.max(0, lp2.w) * lp2.wex + pExt;
    turb.step(dt, { pShaft: pSh, Psteam: N.TC.P, Tsteam: N.TC.T, Pexh: cd.P, wet: hpj.w > 1 ? hpj.ml : 0, oilAC: m.TLOP.n, oilDC: m.TLOE.n, ehc: m.EHC.n, tgear: m.TGR.n, coolT: N.CCD.T, latch: pr.T_LATCH ? 1 : 0, trip: pr.T_TRIP || s.ttReq || F.TT ? 1 : 0,
      spdTarget: c.T_SPD, acc: c.T_ACC, loadTarget: c.T_LOAD, loadRate: c.T_RATE, exc: c.EXC, gvolt: c.GEN_V, sync: c.SYNC, bkClose: c.GEN_BK === 2 ? 1 : 0, bkTrip: c.GEN_BK === 0 ? 1 : 0, gridUp: F.LOOP || F.GRID_R ? 0 : 1, gridHz: gd.hz, gvLimit: 0.06, wMin: 0.0015, islandLoad: elec.totalLoad || 7e7 });
    J.GOV.x = turb.gv * turb.sv; s.energy += turb.mw * dt / 3600;

    // ===== RCP seals, instrument air, containment events
    for (const k of [0, 1, 2, 3]) {
      const inj = J['SEAL' + (k + 1)].w, Tcl = N['CL' + (k + 1)].T, tgt = inj > 0.3 ? 45 : 45 + (Tcl - 45) * (1 - 0.88 * ccw); s.seal[k] += (tgt - s.seal[k]) * dt / 180; if (s.seal[k] > 150) s.sealF[k] = Math.min(1, s.sealF[k] + dt / 1200 * (s.seal[k] - 150) / 60);
      J['SLK' + (k + 1)].x = Math.max(0.0004, s.sealF[k] * 0.12, Math.max(0, worn['SEAL' + (k + 1)] - 0.3) * 0.04, k === 0 && F.SEALF ? 0.12 : 0);
    }
    s.ia = clamp(s.ia + dt * (0.03 * (m.IAC1.n + m.IAC2.n + m.IAC3.n) - 0.008 - (F.IA_L ? 0.15 : 0)) * (s.ia > 0 ? 1 : 0.5), 0, 8);
    this.accidents(dt, { ctP });

    for (const k of VENTED) net.vent(N[k], 3e-4, dt);
    net.step(dt);
    if (this.n % 4 === 0 || dt > 0.3) this.publish(dt * 4);
  }

  // ---- automatic valve and process control
  valves(dt, x) {
    const { net, ctl: c, s, m, elec, turb, core } = this, N = net.N, J = net.J, F = this.faults, air = s.ia > 3, P = x.pzrP;
    for (const id in VALVES) {
      const [js, t] = VALVES[id]; let v = c[id] ? 1 : 0;
      if (id.startsWith('MSIV') && (s.msi || !air)) v = 0; if (id.startsWith('FWIV') && s.fwi) v = 0; if (id.startsWith('BLDN') && (s.afw || s.ci)) v = 0; if (id.startsWith('MSBV') && s.msi) v = 0;
      const p = this.slew(id, v, t, dt); for (const j of js) J[j].x = p;
    }
    for (const k of LOOPS.map((q) => 'SEAL' + q)) J[k].x = s.act.SEAL_INJ * (s[k + 'x'] = clamp((s[k + 'x'] ?? 0.4) + (0.65 - J[k].w) * 0.3 * dt, 0.02, 1)); // seal flow regulators
    // --- pressurizer pressure
    const sp = c.PZR_SP * MW, e = (sp - P) / MW, k = Math.min(1, c.PZR_SP / 8), H = this.station('PZR_HTR', clamp(0.5 + e * 5 / k), dt, 1); void H;
    J.SPRAY.x = this.station('PZR_SPR', clamp((-e / k - 0.15) / 0.35), dt, 4, 0); s.bu = c.PZR_BU === 2 || (c.PZR_BU === 1 && (e / k > 0.17 || (s.bu && e / k > 0.1) || N.PZR.lvl * 100 > this.lvlProg(x.tavg) + 5));
    for (const i of [1, 2]) { let o = c['PORV' + i]; const po = 'po' + i; if (o === 1) { if (P > 16.2 * MW) s[po] = 1; else if (P < 15.9 * MW) s[po] = 0; o = s[po]; } else o = o === 2 ? 1 : 0; if (!air) o = 0; if (i === 1 && F.PORV_S) o = 1; J['PORV' + i].x = Math.max(this.slew('PORV' + i, o, 1, dt), Math.max(0, (s.mt?.w['PORV' + i] ?? 0) - 0.3) * 0.02) * s.act['PBLK' + i]; }
    if (N.PZR.P > 17.2 * MW) s.psv = 1; else if (N.PZR.P < 16.5 * MW) s.psv = 0; J.PSV.x = this.slew('PSV', s.psv ? 1 : 0, 0.5, dt);
    // --- letdown and charging
    const rhrIn = c.RHR_SRC === 1 && s.act.RHSH > 0.5, iso = !c.LTDN_ISO || s.ci || (s.ltLow = x.pzrL < 13.5 || (s.ltLow && x.pzrL < 18) ? 1 : 0) === 1 || !air;
    J.LTDN.x = this.slew('LTDN', iso ? 0 : [0.45, 0.75, 1][c.LTDN_ORF], 5, dt); J.LTRH.x = this.slew('LTRH', !iso && rhrIn && N.HL1.P < 4.5 * MW ? 0.25 : 0, 5, dt);
    const bp = this.lag('LPCV', this.pi('LPCV', (N.LDL.P - (rhrIn ? 0.6 : Math.min(2.2, 0.35 * N.HL1.P / MW)) * MW) / MW, 0.4, 0.15, dt), 3, dt), div = c.LTDN_DIV === 1 || N.VCT.lvl > 0.78; J.LPCV.x = div ? 0 : Math.max(bp, 0.01); J.LDIV.x = div ? Math.max(bp, 0.01) : 0;
    const wl = Math.max(0, J.LTDN.w) + Math.max(0, J.LTRH.w), seal = LOOPS.reduce((a, q) => a + J['SEAL' + q].w, 0), eL = this.lvlProg(x.tavg) - x.pzrL; s.lvI = clamp((s.lvI || 0) + eL * 0.0015 * dt, -6, 12); const tgt = Math.max(0.3, wl - seal + eL + s.lvI); const ca = clamp((s.act.CHG_FCV ?? 0.3) + (tgt - J.CHG.w) * 0.015); J.CHG.x = this.station('CHG_FCV', s.si ? 1 : ca, dt, 6, 1);
    const swap = s.si || N.VCT.lvl < 0.06; J.RWCH.x = this.slew('RWCH', swap ? 1 : 0, 8, dt); J.VCTO.x = this.slew('VCTO', swap ? 0 : 1, 8, dt); J.EBOR.n = J.MUB.n = elec.V.ESA > 0.7 || elec.V.ESB > 0.7 ? 1 : 0;
    // --- boron makeup: blends acid and pure water into the volume control tank
    const ppm = 1e6 * N.VCT.B / Math.max(N.VCT.Ml, 1), rcs = 1e6 * N.C2.B / Math.max(N.C2.Ml, 1); let wa = 0, ww = 0; void ppm;
    if (c.MU_MODE === 1) { if (N.VCT.lvl < 0.32) s.autoMu = 1; if (N.VCT.lvl > 0.5) s.autoMu = 0; if (s.autoMu) { const fr = clamp(rcs / 7000); wa = c.MU_RATE * fr; ww = c.MU_RATE - wa; } } else { s.autoMu = 0; if (c.MU_MODE === 2) ww = c.MU_RATE; if (c.MU_MODE === 3) wa = Math.min(c.MU_RATE, 12); }
    if (N.VCT.lvl > 0.93) wa = ww = 0;
    const fc = (j, w) => { j.x = w > 0 ? clamp(j.x + (w - j.w) * 0.02 * dt * 4, 0.01, 1) : 0; }; fc(J.MUB, wa); fc(J.MUW, ww); s.mu = J.MUB.w + J.MUW.w; if (c.MU_MODE !== s.lastMode) { s.muTot = 0; s.lastMode = c.MU_MODE; } s.muTot += s.mu * dt;
    J.VCTH.x = N.VCT.P > 0.45 * MW ? 1 : 0; if (N.VCT.P < 0.15 * MW) { const a = 0.05 * dt; N.VCT.A += a; N.VCT.U += a * CVA * 25; }
    // --- residual heat removal line-up (hot leg suction interlocked with RCS pressure)
    const ps = N.HL1.P; if (c.RHR_SRC === 1 && ps > 3.2 * MW && !(s.act.RHSH > 0.5)) { if (!s.rhLock) this.say('RHR hot leg suction blocked: RCS pressure above 3.2 MPa', 2); s.rhLock = 1; } else s.rhLock = 0;
    J.RHSH.x = this.slew('RHSH', c.RHR_SRC === 1 && !s.rhLock && ps < 4.2 * MW ? 1 : 0, 20, dt); J.RHSW.x = this.slew('RHSW', c.RHR_SRC === 0 ? 1 : 0, 10, dt); J.RHRV.x = N.RHS.P > 4.6 * MW ? 1 : N.RHS.P < 4.2 * MW ? 0 : J.RHRV.x;
    // --- steam generator level: flow demand = steam flow + level trim; bypass takes the first part, main valve the rest
    // after a safety injection signal the relief valves cool all four generators at 100 degC/h until 6.0 MPa, so that medium-head injection can reach the reactor
    if (s.si && x.tavg > 180) { const p0 = s.pcd ?? Math.min(c.ARV_SP * MW, Math.max(...LOOPS.map((q) => N['SL' + q].P))); s.pcd = Math.max(6 * MW, psat(tsat(p0) - dt / 36)); } else s.pcd = undefined;
    const arvSP = Math.min(c.ARV_SP * MW, s.pcd ?? 1e9);
    for (const i of [0, 1, 2, 3]) {
      const n = i + 1, err = 50 - x.sgLm[i], id = 'sgI' + i; s.pi[id] = clamp((s.pi[id] ?? 0) + err * 0.012 * dt * (N.FWH.P > N['SG' + n].P ? 1 : 0), -80, 80); const w = clamp(Math.max(0, x.ms[i]) + 4.2 * err + s.pi[id], 0, s.rps && x.tavg < TNL + 6 && x.tavg > 180 ? (s.afw ? 0 : 24) : 850), hiL = x.sgLm[i] > 85;
      const fb = s.act['FBV' + n] ?? 0, fm = s.act['FCV' + n] ?? 0, big = w > 90 ? 1 : w < 65 ? 0 : (s['big' + i] ?? 0), wb = J['FBV' + n].w, wm = J['FCV' + n].w; s['big' + i] = big;
      J['FBV' + n].x = this.station('FBV' + n, hiL || s.fwi ? 0 : clamp(fb + (Math.min(w, 78) - wb) * 0.012 * dt * 8), dt, 8, 0); J['FCV' + n].x = this.station('FCV' + n, hiL || s.fwi || !big ? 0 : clamp(fm + (w - wb - wm) * 0.0006 * dt * 8), dt, 12, 0); if (s.fwi) J['FBV' + n].x = J['FCV' + n].x = 0;
      J['AFI' + n].x = this.slew('AFV' + n, c['AFV' + n] / 100 * clamp((58 - x.sgLm[i]) / 15), 8, dt); // level override throttles as the generator refills
      // atmospheric relief and code safeties
      const pg = N['SL' + n].P; J['ARV' + n].x = this.station('ARV' + n, this.pi('ARV' + n, (pg - arvSP) / MW, 2.5, 0.05, dt), dt, 6, 0); if (pg > 10.5 * MW) s['mv' + n] = 1; else if (pg < 10.1 * MW) s['mv' + n] = 0; J['MSSV' + n].x = this.slew('MSSV' + n, s['mv' + n] ? clamp((pg / MW - 10) / 0.6, 0.2, 1) : 0, 0.5, dt);
    }
    // --- steam dump to condenser
    const avail = N.COND.P < 28e3 && J.CWT.w > 14000 && air; let d = 0; const tr = s.rps;
    if (c.DUMP_MODE === 1) d = tr ? clamp((x.tavg - TNL) / 9) : clamp((x.tavg - x.tref - 3) / 7); else if (c.DUMP_MODE === 2) d = this.pi('DUMP', (N.SH.P - c.DUMP_SP * MW) / MW, 0.7, 0.03, dt); if (!avail || x.tavg < 180 && c.DUMP_MODE === 1) d = 0; J.DUMP.x = this.slew('DUMP', d, 3, dt); this.dumpAvail = avail;
    // --- condensate and feed auxiliaries
    const hw = (N.COND.lev - 4) / 2; J.HWMU.x = this.slew('HWMU', c.HW_MU === 2 ? 1 : c.HW_MU === 1 ? clamp((0.48 - hw) * 8) : 0, 5, dt); J.HWRJ.x = this.slew('HWRJ', c.HW_MU && hw > 0.6 ? clamp((hw - 0.6) * 6) : 0, 5, dt);
    const cdr = [1, 2, 3].some((q) => x.running('CDP' + q)), mfr = LOOPS.some((q) => x.running('MFP' + q)); J.CDRC.x = this.slew('CDRC', cdr && J.CDX.w < 350 ? 1 : 0, 6, dt); J.MFRC.x = this.slew('MFRC', mfr && x.fw.reduce((a, b) => a + b, 0) < 280 ? 1 : 0, 6, dt); J.MSRD.x = clamp(N.MSR.lvl * 25); J.LPXD.x = clamp(N.LPX.lvl * 25); J.TCD.x = clamp(N.TC.lvl * 25 - 0.1); J.SHD.x = clamp(N.SH.lvl * 25 - 0.1); this.hw = hw * 100;
    // --- component cooling makeup
    const cl = N.CCS.lvl; J.CCMU.x = c.CCW_MU === 2 || (c.CCW_MU === 1 && (cl < 0.4 || (J.CCMU.x > 0 && cl < 0.5))) ? 1 : 0;
    // --- rods
    const sel = c.ROD_SEL, mv = c.ROD_MOVE - 1; if (sel === 7) { const er = x.tref - x.tavg, ab = Math.abs(er); if (this.x.nis > 15 && ab > 0.8 && !s.rps) core.moveControl(Math.sign(er), clamp(8 + (ab - 1.5) * 20, 8, 72) / 60, dt); } else if (mv) { if (sel === 6) core.moveControl(mv, 0.8, dt); else core.moveBank(['SA', 'SB', 'CA', 'CB', 'CC', 'CD'][sel], mv, sel < 2 ? 1.07 : 0.8, dt); }
    void m; void turb;
  }
  lvlProg(tavg) { return clamp(32 + (tavg - TNL) / (TFL - TNL) * 22, 32, 54); }

  // ---- reactor protection and safeguards actuation
  protect(dt, pr, x) {
    const { net, core, ctl: c, s, turb, elec, m, faults: F } = this, N = net.N, J = net.J, t = this.x, trip = [];
    if (pr.SR_BLOCK) { if (x.P6) s.srBlk = 1; else this.say('Source range block needs P-6', 2); } if (pr.IR_BLOCK) { if (x.P10) s.irBlk = 1; else this.say('Block needs P-10 (10% power)', 2); } if (pr.PRL_BLOCK) { if (x.P10) s.prlBlk = 1; else this.say('Block needs P-10 (10% power)', 2); } if (!x.P6) s.srBlk = 0; if (t.nis < 8) s.irBlk = s.prlBlk = 0;
    if (pr.SI_BLOCK) { if (x.P11) s.siBlk = 1; else this.say('SI block needs P-11 (pressure below 13.6 MPa)', 2); } if (!x.P11) s.siBlk = 0;
    const P = x.pzrPs / MW, dT = (avg(t.Th) - avg(t.Tc)) / DT0, ot = 1.24 - 0.018 * (t.tavg - TFL) + 0.1 * (P - 15.5), fl = LOOPS.map((q) => J['RCP' + q].w / 5850); this.otMargin = ot - dT;
    if (pr.RX_TRIP) trip.push('manual'); if (s.si) trip.push('safety injection'); if (core.cps > 1e5 && !s.srBlk) trip.push('source range high flux'); if (t.nis > 25 && !s.prlBlk) trip.push('power range high flux (low setpoint)'); if (t.nis > 109) trip.push('power range high flux'); if (core.irAmps > 2.5e-4 && !s.irBlk && t.nis > 20) trip.push('intermediate range high flux');
    if (P > 16.55) trip.push('pressurizer pressure high'); if (dT > ot && t.nis > 20) trip.push('overtemperature ΔT'); if (dT > 1.12) trip.push('overpower ΔT');
    if (x.P7) { if (P < 13.5) trip.push('pressurizer pressure low'); if (t.pzrL > 92) trip.push('pressurizer level high'); if (Math.min(...fl) < 0.87) trip.push('reactor coolant flow low'); if (Math.min(...x.sgL) < 17) trip.push('steam generator level low-low'); if (turb.tripCause && !turb.latched && t.nis > 50) trip.push('turbine trip'); }
    if (!x.dcOK) trip.push('loss of DC power');
    if (trip.length && core.latched) { if (!F.ATWS) { core.trip(); s.rps = 1; s.tripCause = trip[0]; s.stat.trips++; this.say('REACTOR TRIP: ' + trip[0], 1); s.klaxon = (s.klaxon || 0) + 1; } else if (!s.atws) { s.atws = 1; s.rps = 1; this.say('REACTOR TRIP DEMANDED, RODS DID NOT DROP: ' + trip[0], 1); } }
    if (!trip.length) s.atws = 0;
    if (s.mt?.jobs.some((j) => j.id === 'CORE')) trip.push('fuel repair in progress');
    if (pr.RX_RESET) { if (trip.length) this.say('Trip breakers will not close: ' + trip.join(', '), 2); else { core.latch(); s.rps = 0; s.tripCause = ''; this.say('Reactor trip breakers closed', 3); } }
    if (!core.latched) s.rps = 1;
    if (F.ROD_S && !s.rodS) { s.rodS = 1; for (const i of [4, 14, 26]) core.rods[i].stuck = true; } if (!F.ROD_S && s.rodS) { s.rodS = 0; for (const i of [4, 14, 26]) core.rods[i].stuck = false; }
    if (F.ROD_D && !s.rodD) { s.rodD = 1; const r = core.rods.find((q) => q.bank === 'CD' && q.asm !== 120); r.dropped = true; } if (!F.ROD_D) s.rodD = 0;
    // safeguards
    const slp = Math.min(...LOOPS.map((q) => N['SL' + q].P)) / MW, why = pr.SI_ACT ? 'manual' : !s.siBlk && P < 11.5 ? 'pressurizer pressure low' : !s.siBlk && slp < 4.5 ? 'steam line pressure low' : t.ctP > 28e3 ? 'containment pressure high' : '';
    if (why && !s.si && !(s.siRst && why !== 'manual')) { s.si = 1; s.ci = 1; s.fwi = 1; s.afw = 1; this.say('SAFETY INJECTION: ' + why, 1); if (why.startsWith('steam')) s.msi = 1; } if (!why) s.siRst = 0;
    if (pr.SI_RESET && s.si) { s.si = 0; s.siRst = 1; s.fwi = 0; this.say('Safety injection reset', 2); }
    if (t.ctP > 110e3) s.msi = 1; if (!s.cs && (pr.CS_ACT || t.ctP > 350e3)) { s.cs = 1; this.say('CONTAINMENT SPRAY ACTUATED', 1); } if (pr.CI_RESET) { s.ci = 0; if (t.ctP < 60e3) s.cs = 0; if (t.ctP < 60e3) s.msi = 0; this.say('Containment isolation reset', 3); }
    // aux feed, feed isolation
    const lolo = Math.min(...x.sgL) < 17 && t.tavg > 150, noMain = t.tavg > 200 && LOOPS.every((q) => m['MFP' + q].n < 0.3) && t.nis > 10; if (this.n > 100 && (lolo || noMain || (s.rps && TRAINS.some((q) => elec.V['ES' + q] < 0.5) && t.tavg > 150)) && !s.afw) { s.afw = 1; this.say('AUXILIARY FEEDWATER ACTUATED', 2); } if (s.afw && !s.si && Math.min(...x.sgL) > 45 && t.nis < 5) s.afwOk = (s.afwOk || 0) + dt; else s.afwOk = 0; if (s.afwOk > 60) { s.afw = 0; s.afwOk = 0; }
    if (Math.max(...x.sgL) > 90 && LOOPS.some((q) => m['MFP' + q].n > 0.5) && !s.fwi) { s.fwi = 1; s.hihi = 1; this.say('FEEDWATER ISOLATION: steam generator level high-high', 1); } if (s.hihi && Math.max(...x.sgL) < 80) { s.hihi = 0; if (!s.si) s.fwi = 0; }
    s.ttReq = s.rps || s.hihi ? 1 : 0;
    if (s.ttReq && turb.latched && !s.ttSaid) { s.ttSaid = 1; this.say('Turbine trip: ' + (s.rps ? 'reactor tripped' : 'SG level high-high'), 1); } if (!turb.latched) s.ttSaid = 0;
    // operator acknowledge
    if (pr.ALM_SIL || pr.ALM_ACK) s.horn = 0; if (pr.ALM_ACK) for (const k in this.alarms) if (this.alarms[k] === 1) this.alarms[k] = 2; if (pr.ALM_RESET) for (const k in this.alarms) if (this.alarms[k] === 3) this.alarms[k] = 0; void c;
  }

  // ---- breaks, relief tank disc, hydrogen
  accidents(dt, { ctP }) {
    const { net, s, faults: F, core } = this, N = net.N, J = net.J;
    // activity: decays (about 3 days for the mix), letdown resin takes most of what passes, fan coolers filter the containment air
    s.xt = (s.xt || 0) + dt; if (s.xt >= 5) { const d = Math.exp(-2.7e-6 * s.xt); for (const n of net.nodes) if (n.X) n.X *= d; N.LDL.X *= Math.exp(-9 * Math.max(0, J.LPCV.w + J.LDIV.w) * s.xt / Math.max(N.LDL.M, 1)); N.CTMT.X *= Math.exp(-(this.m.CTF1.n + this.m.CTF2.n) / 2 * s.xt / 43200); s.xt = 0; }
    J.BRKL.x = F.LOCA_L ? this.slew('BRKL', 1, 0.5, dt) : F.LOCA_M ? 0.022 : F.LOCA_S ? 0.0022 : ((s.act.BRKL = 0), 0); J.SGTR.x = F.SGTR ? 1 : Math.max(0, s.mt.w.SG1 - 0.75) * 0.2; J.MSLB.x = F.MSLB ? 1 : 0; J.FWLB.x = F.FWLB ? 1 : 0;
    if (N.PRT.P > 0.8 * MW && !s.prtBurst) { s.prtBurst = 1; this.say('Pressurizer relief tank rupture disc burst', 1); } J.PRTD.x = s.prtBurst ? 1 : 0;
    const ct = N.CTMT, h2 = ct.Y / 28.8 * 1000 * 1, nAir = ct.A / 0.02896, nSt = ct.Mv / 0.018; this.h2pc = 100 * (ct.Y / 0.02896) / Math.max(nAir + nSt, 1); void h2;
    if (this.ctl.H2REC && this.elec.V.ESA > 0.7) { const b = ct.Y * dt / 2e5; ct.Y -= b; ct.A -= b; ct.U += b / 14.4 * 1.2e8; }
    if (this.h2pc > 8 && nSt / (nAir + nSt) < 0.5 && !s.burning) { s.burning = 1; this.say('HYDROGEN BURN IN CONTAINMENT', 1); } if (s.burning) { const b = ct.Y * dt / 4; ct.Y -= b; ct.A -= b; ct.U += b / 14.4 * 1.2e8; if (this.h2pc < 1) s.burning = 0; }
    if (ctP > 0.95 * MW && !s.ctFail) { s.ctFail = 1; this.say('CONTAINMENT FAILURE', 1); } J.CTLK.x = s.ctFail ? 1 : 1e-3; if (s.ctFail) J.CTLK.Cv = 0.05;
    if (core.failed > 0.01 && !s.fuelSaid) { s.fuelSaid = 1; this.say('FUEL CLADDING FAILURE', 1); } if (core.melted > 0.01 && !s.meltSaid) { s.meltSaid = 1; this.say('CORE MELTING', 1); }
  }

  alarm(id, on) {
    const a = this.alarms, v = a[id]; if (on) { if (v === 0 || v === 3) { a[id] = 1; this.s.horn = 1; const d = Plant.names[id]; this.say(d[0], d[1] === 1 ? 1 : 2); } } else if (v === 2) a[id] = 3;
  }

  // ---- everything the control room can see
  publish(dt) {
    const { net, core, elec, turb: g, m, ctl: c, s, tags: T, x } = this, N = net.N, J = net.J, MPa = 1e-6; if (!x) return;
    for (const n of net.nodes) { const k = this.keys ??= {}, q = k[n.id] ??= [n.id + '.p', n.id + '.t', n.id + '.lvl', n.id + '.air', n.id + '.mass']; T[q[0]] = n.P * MPa; T[q[1]] = n.T; T[q[2]] = n.lvl * 100; T[q[3]] = n.A / Math.max(1e-9, n.A + n.Mv); T[q[4]] = n.M; }
    for (const j of net.juncs) T[(this.jk ??= {})[j.id] ??= 'j.' + j.id] = j.w;
    const noise = (v, a) => v * (1 + a * (Math.random() - 0.5));
    // electrical
    T['grid.kv'] = this.faults.LOOP ? 0 : 500 + 2 * Math.sin(this.time / 90); for (const k of LOOPS) { T[`bus${k}.kv`] = elec.V['B' + k] * 10; T[`es${'abcd'[k - 1]}.kv`] = elec.V['ES' + TRAINS[k - 1]] * 10; } for (const d in elec.dg) { const q = d.toLowerCase(), G = elec.dg[d]; T[`dg${q}.rpm`] = G.rpm; T[`dg${q}.mw`] = G.mw; if (d < 'E') T[`dc${q}.v`] = elec.dc[d]; T['DG' + d + '.st'] = G.fault ? 3 : G.rpm > 700 ? 1 : G.rpm > 20 ? 2 : 0; }
    for (const k in elec.bkst) T['BK_' + k + '.st'] = elec.bkst[k] ? 1 : 0; T['ia.p'] = s.ia; T.lights = TRAINS.some((q) => elec.V['ES' + q] > 0.6) || elec.V.B1 > 0.6 ? 1 : 0; for (const q of TRAINS) T[`CHGR_${q}.st`] = c['CHGR_' + q] && elec.V['ES' + q] > 0.5 && !(q === 'A' && this.faults.DCA_F) ? 1 : 0; T['house.mw'] = elec.totalLoad / MW;
    for (const id in m) { const o = m[id]; T[id + '.st'] = o.trip ? 3 : o.n > 0.85 ? 1 : o.n > 0.03 ? 2 : 0; T[id + '.n'] = o.n; T[id + '.amps'] = o.amps; T[id + '.vib'] = o.vib; }
    for (const id in s.act) if (CONTROLS[id]) { const p = s.act[id]; if (CONTROLS[id].type === 'ma') T[id + '.out'] = p * 100; T[id + '.st'] = p > 0.98 ? 1 : p < 0.02 ? 0 : 2; }
    for (const k of ['PORV1', 'PORV2']) T[k + '.st'] = J[k].x > 0.5 ? 1 : 0; T['PZR_BU.st'] = s.bu ? 1 : 0; T['CTFAN.st'] = m.CTF1.n > 0.8 ? 1 : 0; T['H2REC.st'] = c.H2REC; T['HW_MU.st'] = J.HWMU.x > 0.05 ? 1 : 0; T['CCW_MU.st'] = J.CCMU.x > 0.05 ? 1 : 0; T['GLAND.st'] = c.GLAND; T['EXC.st'] = c.EXC; T['SYNC.st'] = c.SYNC; T['GEN_BK.st'] = g.bk; T['LTDN_ISO.st'] = J.LTDN.x > 0.02 ? 1 : 0; T['DUMP_MODE.st'] = J.DUMP.x > 0.02 ? 1 : 0; T['RHR_SRC.st'] = s.act.RHSH > 0.9 || s.act.RHSW > 0.9 ? 1 : 2; T['FW_HTR.st'] = c.FW_HTR; T['MU_MODE.st'] = s.mu > 0.1 ? 1 : 0; T['LTDN_DIV.st'] = J.LDIV.x > 0 ? 1 : 0; T['LTDN_ORF.st'] = T['LTDN_ISO.st'];
    // cooling water
    T['cw.flow'] = J.CWT.w * J.CWT.ml; T['cw.dt'] = Math.max(0, N.CWO.T - N.CWI.T) * (T['cw.flow'] > 100 ? 1 : 0); T['sw.flow'] = J.SWO.w; T['ccw.flow'] = J.CCR.w; T['ccw.t'] = N.CCD.T; T['ccw.lvl'] = N.CCS.lvl * 100;
    // CVCS, ECCS, containment
    T['chg.flow'] = J.CHG.w; T['ltdn.flow'] = J.LPCV.w + J.LDIV.w; T['ltdn.t'] = N.LDL.T; T['seal.flow'] = LOOPS.reduce((a, q) => a + J['SEAL' + q].w, 0); T.boron = 1e6 * N.C2.B / Math.max(N.C2.Ml, 1); T['mu.flow'] = s.mu; T['mu.total'] = s.muTot; T['rhr.flow'] = LOOPS.reduce((a, q) => a + Math.max(0, J['RHR' + q].w), 0); T['rhr.tout'] = N.RHD.T; T['si.flow'] = LOOPS.reduce((a, q) => a + Math.max(0, J['SII' + q].w), 0); T['ACC1.p'] = N.ACC1.P * MPa; T['cs.flow'] = J.CSO.w * J.CSO.ml;
    T['ctmt.p'] = (N.CTMT.P - PATM) / 1e3; T['ctmt.t'] = N.CTMT.T; T['ctmt.sump'] = N.CTMT.lvl * 58; const rad = 0.02 + N.CTMT.X * 2e6 + (N.C2.X + N.HL1.X) * 200; T['ctmt.rad'] = noise(rad, 0.05); T['ctmt.h2'] = this.h2pc || 0;
    // reactor coolant
    T['pzr.p'] = x.pzrP * MPa; T['pzr.lvl'] = x.pzrL; T['pzr.t'] = N.PZR.T; T['surge.flow'] = J.SURGE.w; T['PRT.p'] = Math.max(0, N.PRT.P - PATM) / 1e3; for (const q of LOOPS) { T[`loop${q}.flow`] = J['RCP' + q].w; T[`RCP${q}.sealt`] = s.seal[q - 1]; T['th' + q] = x.Th[q - 1]; T['tc' + q] = x.Tc[q - 1]; } T.tavg = x.tavg; T.tref = x.tref;
    const cet = Math.max(core.cet || 0, N.C3.T); T.cet = cet; T.subcool = tsat(N.UP.P) - Math.max(cet, ...x.Th); s.hr += ((s.tHist === null ? 0 : (x.tavg - s.tHist) / dt * 3600) - s.hr) * Math.min(1, dt / 40); s.tHist = x.tavg; T.heatrate = s.hr;
    const vl = ['UH', 'UP', 'C3', 'C2', 'C1'].reduce((a, k) => a + N[k].lvl * N[k].H, 0) / 10.6 * 100; T['rv.lvl'] = vl > 99.5 ? 100 : vl;
    // nuclear
    T.rtb = core.latched ? 1 : 0; T['rps.trip'] = s.rps; const nis = x.nis; T.p6 = core.irAmps > 1e-10 ? 1 : 0; T.p10 = nis > 10 ? 1 : 0; T.p7 = T.p10 || x.load > 0.1 ? 1 : 0; T.p11 = x.pzrP < 13.6 * MW ? 1 : 0; T['si.on'] = s.si; for (const b of ['SA', 'SB', 'CA', 'CB', 'CC', 'CD']) T['bank.' + b] = core.banks[b];
    T['nis.sr'] = s.srBlk ? 1 : Math.max(1, noise(core.cps, 0.6 / Math.sqrt(Math.max(1, core.cps / 10)))); T['nis.ir'] = core.irAmps; T['nis.pr'] = nis; T['nis.sur'] = core.sur; T.period = clamp(core.period, -999, 999); T['pwr.th'] = core.pth / MW; T['axial.offset'] = core.power > 0.005 ? core.ao : 0; T.reactivity = clamp(core.rho * 1e5, -9999, 9999); T['xenon'] = core.xenon; T.dnbr = core.dnbr;
    // steam and feed
    for (const k of LOOPS) { T[`sg${k}.lvl`] = x.sgL[k - 1]; T[`sg${k}.p`] = N['SG' + k].P * MPa; T[`fw${k}.flow`] = x.fw[k - 1]; T[`ms${k}.flow`] = x.ms[k - 1]; T[`af${k}.flow`] = Math.max(0, J['AFI' + k].w * J['AFI' + k].ml); } T['fwh.p'] = N.FWH.P * MPa; T['fw.t'] = N.FWH.T; T['dump.pos'] = J.DUMP.x * 100; T['sgr.rad'] = N.SG1.X * 1e6;
    T['cond.p'] = N.COND.P / 1e3; T['cond.lvl'] = clamp(this.hw, 0, 100); T['cd.flow'] = J.CDX.w * J.CDX.ml;
    // turbine generator
    T['turb.rpm'] = g.rpm; T['turb.gv'] = g.gv * g.sv * 100; T['turb.vib'] = g.vib; T['turb.brgt'] = g.brgT; T['turb.oilp'] = g.oilP; T['turb.ecc'] = g.ecc; T['turb.diffx'] = g.diffx; T['gen.mw'] = Math.max(0, g.mw); T['gen.mvar'] = g.mvar; T['gen.kv'] = g.kv; T['gen.hz'] = g.hz; T['gen.sync'] = c.SYNC ? g.angle : 0; T['gen.bk'] = g.bk; T['gen.temp'] = g.statorT; T['turb.latched'] = g.latched ? 1 : 0; T['T_LATCH.st'] = T['turb.latched']; T['ROD_SEL.st'] = core.latched ? 1 : 0; T['ROD_MOVE.st'] = c.ROD_MOVE !== 1 ? 1 : 0; T['energy.mwh'] = s.energy;
    const G = s.grid; if (G) { T['grid.hz'] = this.faults.LOOP ? 0 : G.hz; T['grid.load'] = G.load; T['grid.ref'] = G.ref; T['grid.target'] = G.target; T['grid.dev'] = G.dev || 0; T['grid.price'] = G.price || 0; T['sea.t'] = N.SEA.T; if (G.now) { T['wx.temp'] = G.now.temp; T['wx.wind'] = G.now.wind; } T['grid.cash'] = G.cash; T['grid.score'] = G.tOn > 0 ? 100 * G.tOk / G.tOn : 0; T['T_DISP.st'] = c.T_DISP; }
    if (s.mt) { let lo = 0; for (const id in PARTS) if (!/^(DISC|CORE|CTMT|RWST)$/.test(id)) lo = Math.max(lo, wearOf(this, id)); T['upkeep.worst'] = 100 * (1 - lo); }
    // annunciators
    const A = (id, v) => this.alarm(id, v), t = this.time, hot = x.tavg > 180, lowest = Math.min(...Object.values(elec.dc)), mot = Object.values(m);
    A('A_GRID', this.faults.LOOP); for (const q of LOOPS) { A('A_ES' + TRAINS[q - 1], elec.V['ES' + TRAINS[q - 1]] < 0.8); A('A_BUS' + q, elec.V['B' + q] < 0.8); } A('A_DG', Object.values(elec.dg).some((q) => q.fault)); A('A_DC', lowest < 118); A('A_IA', s.ia < 5.5); A('A_MOTOR', mot.some((o) => o.trip));
    A('A_CW', T['cw.flow'] < 20000 && N.COND.P < 9e4); A('A_CWAIR', J.CWT.w > 5000 && N.CWI.lvl < 0.9); A('A_CCWF', J.CCR.w < 450); A('A_CCWT', N.CCD.T > 42); A('A_CCWL', N.CCS.lvl < 0.25 || N.CCS.lvl > 0.8); A('A_SW', J.SWO.w < 900); A('A_WEAR', T['upkeep.worst'] < 65);
    A('A_SI', s.si); A('A_CTP', x.ctP > 15e3); A('A_CS', s.cs); A('A_CTR', rad > 5); A('A_H2', this.h2pc > 3); A('A_RWST', N.RWST.lvl < 0.3); A('A_VCT', N.VCT.lvl < 0.2 || N.VCT.lvl > 0.85); A('A_LTDT', N.LDL.T > 65); A('A_CHG', J.CHG.w + T['seal.flow'] < 1.2); A('A_ACC', hot && x.pzrP > 7e6 && (!c.ACC_ISO || LOOPS.some((q) => N['ACC' + q].P < 4e6 || N['ACC' + q].lvl < 0.55))); A('A_SUMP', T['ctmt.sump'] > 0.15);
    A('A_PZPH', x.pzrP > 15.95e6); A('A_PZPL', x.pzrP < 14.9e6 && x.pzrP < c.PZR_SP * 1e6 - 0.5e6 && hot); A('A_PZLH', x.pzrL > 70); A('A_PZLL', x.pzrL < 16); A('A_PORV', J.PORV1.x > 0.1 || J.PORV2.x > 0.1 || J.PSV.x > 0.1); A('A_PRT', N.PRT.lvl > 0.88 || N.PRT.lvl < 0.5 || N.PRT.P > 2.5e5); A('A_FLOW', nis > 5 && LOOPS.some((q) => J['RCP' + q].w < 5200)); A('A_RCPV', LOOPS.some((q) => m['RCP' + q].vib > 180)); A('A_SEAL', Math.max(...s.seal) > 95); A('A_SUBC', T.subcool < 9); A('A_HTUP', Math.abs(s.hr) > 56 && nis < 5 && t > 120); A('A_VLVL', T['rv.lvl'] < 97);
    A('A_TRIP', s.rps); A('A_SRHI', core.cps > 5e4 && !s.srBlk); A('A_PRHI', nis > 103); A('A_OTDT', this.otMargin < 0.05); A('A_SUR', core.sur > 1.2); const up = !s.rps; A('A_TILT', up && nis > 20 && core.tilt > 1.04); A('A_AO', up && nis > 40 && Math.abs(core.ao) > 15); A('A_RIL', up && nis > 20 && core.banks.CD < 20 + 1.3 * nis - 30); A('A_RODDEV', core.rods.some((r) => !s.rps && Math.abs(r.pos - core.banks[r.bank]) > 12)); A('A_TAVG', up && nis > 15 && g.bk && Math.abs(x.tavg - x.tref) > 3); A('A_FUEL', core.failed > 0.005); A('A_CET', cet > 345);
    for (const k of LOOPS) { A(`A_SG${k}L`, x.sgL[k - 1] < 25); A(`A_SG${k}H`, x.sgL[k - 1] > 72 && hot); } A('A_SGP', LOOPS.some((q) => N['SG' + q].P > 9.9e6)); A('A_SLP', hot && !s.siBlk && LOOPS.some((q) => N['SL' + q].P < 4.9e6)); A('A_SLW', Math.max(...LOOPS.map((q) => N['SL' + q].lvl), N.SH.lvl) > 0.06); A('A_FWP', nis > 8 && LOOPS.every((q) => m['MFP' + q].n < 0.5)); A('A_AFW', s.afw); A('A_SGR', N.SG1.X > 3e-7); A('A_CST', N.CST.lvl < 0.25);
    A('A_TT', !g.latched && !!g.tripCause); A('A_VAC', N.COND.P > 18e3 && g.rpm > 100); A('A_HWL', this.hw < 20 || this.hw > 85); A('A_TVIB', g.vib > 150); A('A_TOIL', g.oilP < 0.8 && g.rpm > 1); A('A_TBRG', g.brgT > 100); A('A_OVSP', g.rpm > 1575); A('A_WATER', J.HP.w > 5 && J.HP.ml > 0.03); A('A_GEN', !g.bk && s.wasBk); s.wasBk = g.bk || (s.wasBk && this.alarms.A_GEN !== 0 && this.alarms.A_GEN !== 3); A('A_SCHED', G && G.on && G.target > 0 && (s.offSched = Math.abs(G.dev) > 100 ? (s.offSched || 0) + dt : 0) > 300); A('A_CAV', [...LOOPS.flatMap((q) => [J['RCP' + q], J['MFP' + q], J['RHR' + q]]), J.CDP1, J.CDP2, J.CDP3].some((j) => j.n > 0.8 && j.cav < 0.7));
    T['alm.horn'] = s.horn; T['trip.count'] = s.stat.trips;
  }

  save() { return JSON.parse(JSON.stringify({ v: 2, time: this.time, ctl: this.ctl, s: this.s, faults: this.faults, alarms: this.alarms, log: this.log.slice(-60), net: this.net.save(), core: this.core.save(), elec: this.elec.save(), turb: this.turb.save() })); }
  load(o) {
    o = JSON.parse(JSON.stringify(o)); this.time = o.time; Object.assign(this.ctl, defaultCtl(), o.ctl); this.ctl.CTFAN = this.ctl.CTFAN ? 1 : 0; this.s = o.s; this.net.N.SEA.T = o.s.sea ?? 16; this.faults = { ...this.faults, ...o.faults }; this.alarms = { ...this.alarms, ...o.alarms }; this.log = o.log || []; this.net.load(o.net); this.core.load(o.core); this.elec.load(o.elec); this.m = this.elec.motors; for (const id in MOTORS) this.m[id].kW = MOTORS[id][1]; this.turb.load(o.turb); this.pressed = {}; this.x = null;
  }
}
Plant.names = {}; for (const p in ALARMS) for (const [id, t, pri] of ALARMS[p]) Plant.names[id] = [t, pri];
void hg; void psat; void rhof;
