// Plant piping of a four-loop EPR: every volume and connection. Elevations in metres, 0 = bottom of the active core.
// Known design values: 28 330 m3/h per loop, 295.6 / 328 degC, steam 7.7 MPa and 2554 kg/s, feed 230 degC, medium-head
// injection shut-off near 9.7 MPa, accumulators, water storage tank inside the containment. The rest is estimated.
import { Network } from './network.js';

export const LOOPS = [1, 2, 3, 4], TRAINS = ['A', 'B', 'C', 'D'];

export function buildNetwork() {
  const n = new Network(), N = (id, o) => n.node(id, o), J = (id, a, b, o) => n.junc(id, a, b, o);
  const water = (T, P, ppm = 0) => ({ fill: 1, T, P, ppm }), wet = { T: 25 };
  const p0 = 2.6e6, T0 = 60, b0 = 2200, rcs = water(T0, p0, b0);
  // boundaries
  N('ATM', { V: 1e9, zb: -1000, H: 1, T: 25, fixed: 1 }); N('SEA', { V: 1e9, zb: -10, H: 20, T: 16, fill: 0.5, fixed: 1 });
  N('PMW', { V: 1e6, zb: 14, H: 6, T: 25, fill: 0.9, P: 9e5, fixed: 1 }); N('HUT', { V: 1e6, zb: 0, H: 6, T: 30, fixed: 1 });
  // --- reactor coolant system
  N('DC', { V: 78, zb: -2, H: 9.2, ...rcs, metal: 2.4e8, ua: 2.2e6, loss: 1200 });
  for (const k of [1, 2, 3]) N('C' + k, { V: 9.6, zb: 1.4 * (k - 1), H: 1.4, ...rcs, metal: 1.2e7, ua: 1.2e6 });
  N('UP', { V: 48, zb: 4.2, H: 3.4, ...rcs, metal: 9.5e7, ua: 1.5e6, loss: 500 });
  N('UH', { V: 28, zb: 7.6, H: 3, ...rcs, metal: 9e7, ua: 5e5, loss: 700 });
  for (const k of LOOPS) {
    N('HL' + k, { V: 5, zb: 6.2, H: 0.78, ...rcs, metal: 1.2e7, ua: 3.6e5, loss: 150, pipe: 1 });
    N('SGA' + k, { V: 21, zb: 7.2, H: 11.5, ...rcs, metal: 2.2e7, ua: 1.5e6 }); N('SGB' + k, { V: 21, zb: 7.2, H: 11.5, ...rcs, metal: 2.2e7, ua: 1.5e6 });
    N('XL' + k, { V: 5.4, zb: 3, H: 4.4, ...rcs, metal: 1.2e7, ua: 3.6e5, loss: 150 });
    N('CL' + k, { V: 5, zb: 6.2, H: 0.78, ...rcs, metal: 1.2e7, ua: 3.6e5, loss: 150, pipe: 1 });
  }
  N('PZR', { V: 75, zb: 9.6, H: 14, fill: 0.3, T: 226, air: 0, ppm: b0, metal: 7.5e7, ua: 3.5e5, loss: 200 });
  N('PRT', { V: 80, zb: -6, H: 3.4, fill: 0.7, T: 35, P: 1.2e5 });
  for (const k of LOOPS) N('ACC' + k, { V: 47, zb: 9.6, H: 7, fill: 0.7, T: 35, P: 4.5e6, ppm: 2400, metal: 3e7, ua: 1.8e5 });
  N('RWST', { V: 1950, zb: -14, H: 5.8, fill: 0.95, T: 32, ppm: 2400, metal: 1e8, ua: 5e4 });
  N('CTMT', { V: 80000, zb: -8, H: 58, T: 35, metal: 1.5e9, ua: 7.5e5 });
  // --- chemical & volume control, safeguards
  N('LDL', { V: 1.4, zb: 4, H: 0.15, ...water(40, 2.0e6, b0), pipe: 1 });
  N('VCT', { V: 15, zb: 12, H: 3.4, fill: 0.5, T: 40, P: 2.2e5, ppm: b0 }); N('BAT', { V: 180, zb: 12, H: 6, fill: 0.9, T: 30, ppm: 7000 });
  N('CHS', { V: 1.4, zb: -16, H: 0.25, ...water(40, 4.5e5, b0), pipe: 1 }); N('CHD', { V: 1.6, zb: 5, H: 0.15, ...water(40, 1e6, b0), pipe: 1 });
  N('SID', { V: 4, zb: 5, H: 0.25, ...water(25, 2e5, 2400), pipe: 1 });
  N('RHS', { V: 7, zb: -17, H: 0.45, ...water(T0, 6e5, b0), pipe: 1 }); N('RHD', { V: 9, zb: -15, H: 0.4, ...water(45, 9e5, b0), pipe: 1 });
  N('CSD', { V: 12, zb: 0, H: 40, fill: 0.1, T: 25, ppm: 2400 });
  // --- steam and feed
  for (const k of LOOPS) {
    N('SG' + k, { V: 222, zb: 7.8, H: 18, fill: 0.6, T: T0, metal: 8e7, ua: 6.5e5, loss: 450 });
    N('SL' + k, { V: 34, zb: 27, H: 0.75, T: 30, metal: 3.5e7, ua: 1.4e5, loss: 250, pipe: 1 });
    N('FL' + k, { V: 9.5, zb: 14, H: 0.45, ...wet, metal: 9.5e6, ua: 6e4, loss: 60, pipe: 1 }); N('AF' + k, { V: 1.4, zb: 12, H: 0.15, ...wet, pipe: 1 });
  }
  N('SH', { V: 110, zb: 20, H: 1.3, T: 30, metal: 7e7, ua: 3.5e5, loss: 500, pipe: 1 });
  N('TC', { V: 42, zb: 16, H: 1, T: 30, metal: 1.9e7, ua: 1.2e5, loss: 250 }); N('MSR', { V: 380, zb: 12, H: 4, T: 30, metal: 1.4e8, ua: 2.8e5, loss: 700 });
  N('LPX', { V: 900, zb: 13, H: 4, T: 30, metal: 5e7, ua: 1.5e5, loss: 300 });
  N('COND', { V: 3000, zb: 4, H: 10, fill: 0.1, T: 25, metal: 2.4e8, ua: 5e6 });
  N('CDH', { V: 105, zb: 1, H: 1.5, ...wet, metal: 7e7, ua: 7e5, loss: 150, pipe: 1 }); N('FPS', { V: 28, zb: 3, H: 0.9, ...wet, metal: 1.9e7, ua: 2.3e5, loss: 80, pipe: 1 });
  N('FWH', { V: 75, zb: 5, H: 1.2, ...wet, metal: 7e7, ua: 7e5, loss: 150, pipe: 1 }); N('CST', { V: 1900, zb: 1, H: 12, fill: 0.92, T: 25 });
  // --- cooling water
  N('CWI', { V: 980, zb: -1.2, H: 4, T: 20 }); N('CWO', { V: 750, zb: -1.5, H: 4, T: 20, pipe: 1 });
  N('CCS', { V: 80, zb: 8, H: 5, fill: 0.5, T: 25 }); N('CCD', { V: 36, zb: 0, H: 0.7, ...water(25, 4e5), pipe: 1 }); N('SWD', { V: 55, zb: 0, H: 1.1, ...water(16, 3e5), pipe: 1 });

  // === connections
  const V = { x: 0 }; // starts closed
  J('CORE0', 'DC', 'C1', { D: 3, dz: 0.15, za: 0, K: 5, L: 3, ex: 2 });
  J('CORE1', 'C1', 'C2', { D: 3, dz: 0.15, za: 1, zb: 0, K: 4.5, L: 1.4, ex: 5 }); J('CORE2', 'C2', 'C3', { D: 3, dz: 0.15, za: 1, zb: 0, K: 4.5, L: 1.4, ex: 5 });
  J('CORE3', 'C3', 'UP', { D: 3, dz: 0.15, za: 1, zb: 0, K: 6, L: 2, ex: 5 });
  J('HEAD', 'UP', 'UH', { D: 0.8, dz: 0.2, za: 1, zb: 0, K: 5, L: 2, ex: 0.4 }); J('HEADSP', 'DC', 'UH', { D: 0.22, za: 1, zb: 0.1, K: 3, L: 3 });
  for (const k of LOOPS) {
    J('HLN' + k, 'UP', 'HL' + k, { D: 0.78, za: 0.8, K: 0.35, L: 3 }); J('SGI' + k, 'HL' + k, 'SGA' + k, { D: 0.78, za: 1, zb: 0, K: 0.45, L: 4, ex: 0.45 });
    J('UBEND' + k, 'SGA' + k, 'SGB' + k, { D: 1.38, dz: 0.8, za: 1, zb: 1, K: 7.2, L: 18 }); J('SGO' + k, 'SGB' + k, 'XL' + k, { D: 0.85, za: 0, zb: 1, K: 0.45, L: 5, ex: 0.45 });
    J('RCP' + k, 'XL' + k, 'CL' + k, { D: 0.78, za: 0, zb: 0, K: 0.3, L: 7, pump: { h0: 132, hr: 100, q0: 7.87, eta: 0.84, npsh: 60 } });
    J('CLN' + k, 'CL' + k, 'DC', { D: 0.78, zb: 1, K: 0.5, L: 4 });
    J('ACI' + k, 'ACC' + k, 'CL' + k, { D: 0.25, za: 0, zb: 0.5, K: 6, L: 30, check: 1, ...V });
    J('SEAL' + k, 'CHD', 'CL' + k, { D: 0.05, K: 2, L: 20, Cv: 1.0e-5, check: 1, ...V }); J('SLK' + k, 'CL' + k, 'CTMT', { D: 0.05, K: 1, L: 1, Cv: 1.2e-3, zb: 0.2, choke: 1, ...V });
    J('RHI' + k, 'RHD', 'CL' + k, { D: 0.22, zb: 0.5, K: 6, L: 60, check: 1 }); J('SII' + k, 'SID', 'CL' + k, { D: 0.11, zb: 0.5, K: 25, L: 40, check: 1 });
    // secondary, per loop
    J('SGS' + k, 'SG' + k, 'SL' + k, { D: 0.76, za: 1, K: 3, L: 25 }); J('MSIV' + k, 'SL' + k, 'SH', { D: 0.76, K: 1.5, L: 40, Cv: 0.36, ...V }); J('MSBV' + k, 'SL' + k, 'SH', { D: 0.08, L: 40, Cv: 0.0018, ...V });
    J('ARV' + k, 'SL' + k, 'ATM', { D: 0.35, za: 1, L: 5, Cv: 0.022, choke: 1, ...V }); J('MSSV' + k, 'SL' + k, 'ATM', { D: 0.4, za: 1, L: 5, Cv: 0.026, choke: 1, ...V });
    J('SLD' + k, 'SL' + k, 'COND', { D: 0.05, za: 0, zb: 0.5, L: 40, Cv: 2e-4, choke: 1, ...V });
    J('FWIV' + k, 'FL' + k, 'SG' + k, { D: 0.45, za: 0, zb: 0.52, dz: 0.3, K: 4, L: 30, Cv: 0.12, check: 1, ...V });
    J('FCV' + k, 'FWH', 'FL' + k, { D: 0.45, K: 3, L: 40, Cv: 0.026, ...V }); J('FBV' + k, 'FWH', 'FL' + k, { D: 0.17, K: 3, L: 40, Cv: 0.0034, ...V });
    J('AFI' + k, 'AF' + k, 'SG' + k, { D: 0.1, zb: 0.52, L: 30, Cv: 0.0003, check: 1 }); J('AFM' + k, 'CST', 'AF' + k, { D: 0.15, L: 40, check: 1, pump: { h0: 1300, hr: 1080, q0: 0.032, eta: 0.7, npsh: 5 } });
    J('BLDN' + k, 'SG' + k, 'COND', { D: 0.06, za: 0, zb: 0.4, L: 60, Cv: 9e-5, choke: 1, ...V });
    // four identical trains or parallel pumps
    J('CWP' + k, 'SEA', 'CWI', { D: 2.2, za: 0.35, zb: 0, dz: 1.2, K: 3, L: 60, check: 1, pump: { h0: 24, hr: 15, q0: 17, eta: 0.85, npsh: 6 } });
    J('MFP' + k, 'FPS', 'FWH', { D: 0.55, K: 3, L: 30, check: 1, pump: { h0: 920, hr: 770, q0: 1.0, eta: 0.84, npsh: 40, zs: 0 } });
    J('CCP' + k, 'CCS', 'CCD', { D: 0.4, K: 5, L: 60, check: 1, pump: { h0: 62, hr: 45, q0: 0.42, eta: 0.8, npsh: 5 } }); J('SWP' + k, 'SEA', 'SWD', { D: 0.6, za: 0.35, dz: 1, K: 5, L: 80, check: 1, pump: { h0: 48, hr: 34, q0: 0.95, eta: 0.8, npsh: 6 } });
    J('SIP' + k, 'RWST', 'SID', { D: 0.2, za: 0, K: 5, L: 40, check: 1, pump: { h0: 985, hr: 700, q0: 0.045, eta: 0.7, npsh: 5, zs: -18 } });
    J('RHR' + k, 'RHS', 'RHD', { D: 0.3, K: 5, L: 15, check: 1, pump: { h0: 215, hr: 160, q0: 0.14, eta: 0.75, npsh: 4 } });
  }
  for (const k of [1, 2, 3]) J('CDP' + k, 'COND', 'CDH', { D: 0.9, za: 0, dz: 0.3, K: 4, L: 40, check: 1, pump: { h0: 330, hr: 275, q0: 1.35, eta: 0.82, npsh: 3, zs: -3 } });
  for (const k of [1, 2]) {
    J('CHP' + k, 'CHS', 'CHD', { D: 0.12, K: 5, L: 15, check: 1, pump: { h0: 1950, hr: 1760, q0: 0.034, eta: 0.7, npsh: 4 } });
    J('CSP' + k, 'RWST', 'CSD', { D: 0.25, za: 0, K: 5, L: 40, check: 1, pump: { h0: 190, hr: 140, q0: 0.12, eta: 0.75, npsh: 5, zs: -18 } });
    // relief paths
    J('PORV' + k, 'PZR', 'PRT', { D: 0.12, za: 1, zb: 0.1, L: 10, Cv: 2.7e-3, choke: 1, ...V });
  }
  J('PSV', 'PZR', 'PRT', { D: 0.2, za: 1, zb: 0.1, L: 10, Cv: 8e-3, choke: 1, ...V }); J('PRTD', 'PRT', 'CTMT', { D: 0.5, za: 1, zb: 0.2, L: 2, ...V }); J('RVV', 'UH', 'PRT', { D: 0.04, za: 1, zb: 0.1, L: 20, Cv: 2e-4, choke: 1, ...V });
  J('SURGE', 'HL1', 'PZR', { D: 0.33, za: 1, zb: 0, K: 3, L: 25, ex: 0.04 }); J('SPRAY', 'CL1', 'PZR', { D: 0.15, za: 0.5, zb: 1, K: 3, L: 30, Cv: 4e-3, check: 1, ...V });
  // letdown, makeup, charging
  J('LTDN', 'XL1', 'LDL', { D: 0.09, za: 0.3, L: 20, Cv: 1.7e-4, choke: 1, ...V }); J('LTRH', 'RHD', 'LDL', { D: 0.09, L: 20, Cv: 8e-4, check: 1, ...V });
  J('LPCV', 'LDL', 'VCT', { D: 0.09, zb: 1, L: 30, Cv: 1.3e-3, ...V }); J('LDIV', 'LDL', 'HUT', { D: 0.09, L: 30, Cv: 1.3e-3, ...V });
  J('VCTO', 'VCT', 'CHS', { D: 0.2, za: 0, L: 30, check: 1 }); J('VCTH', 'VCT', 'ATM', { D: 0.03, za: 1, L: 5, ...V });
  J('RWCH', 'RWST', 'CHS', { D: 0.2, za: 0, L: 40, check: 1, ...V });
  J('EBOR', 'BAT', 'CHS', { D: 0.1, za: 0, L: 30, Cv: 3e-3, check: 1, ...V, pump: { h0: 100, hr: 75, q0: 0.011, eta: 0.5, npsh: 1 } });
  J('MUB', 'BAT', 'VCT', { D: 0.07, za: 0, zb: 0.7, L: 30, Cv: 1.5e-3, check: 1, ...V, pump: { h0: 100, hr: 75, q0: 0.011, eta: 0.5, npsh: 1 } }); J('MUW', 'PMW', 'VCT', { D: 0.09, za: 0, zb: 0.7, L: 30, Cv: 2.1e-3, check: 1, ...V });
  J('CHG', 'CHD', 'CL1', { D: 0.12, L: 60, Cv: 1.1e-3, check: 1, ...V }); J('CHMF', 'CHD', 'VCT', { D: 0.03, zb: 1, L: 20, Cv: 7e-6 }); J('AUXSP', 'CHD', 'PZR', { D: 0.05, zb: 1, L: 60, Cv: 6e-5, check: 1, ...V });
  // residual heat removal, water storage tank inside the containment
  J('RHSH', 'HL1', 'RHS', { D: 0.42, za: 0, L: 40, ...V }); J('RHSW', 'RWST', 'RHS', { D: 0.42, za: 0, L: 40, check: 1, ...V }); J('RHMF', 'RHD', 'RHS', { D: 0.06, L: 10 });
  J('SUMP', 'CTMT', 'RWST', { D: 1.2, za: 0, dz: 0.3, zb: 1, K: 4, L: 3, check: 1 }); // spilled water runs back into the tank
  J('RHRV', 'RHS', 'PRT', { D: 0.12, zb: 0.1, L: 20, ...V }); J('CSO', 'CSD', 'CTMT', { D: 0.2, za: 1, zb: 0.95, dz: 0.3, K: 20, L: 5 });
  // main steam, turbine, condenser
  J('GOV', 'SH', 'TC', { D: 1.4, za: 1, K: 1, L: 20, Cv: 0.3, choke: 1, ...V }); J('HP', 'TC', 'MSR', { D: 1.5, za: 1, zb: 0.5, dz: 0.4, turb: 0.15 }); J('LP', 'MSR', 'LPX', { D: 2.4, za: 1, zb: 0.8, dz: 0.6, turb: 0.85 }); J('LP2', 'LPX', 'COND', { D: 3.5, za: 1, zb: 0.8, dz: 0.6, turb: 4.4 });
  J('TCD', 'TC', 'COND', { D: 0.15, za: 0, zb: 0.5, L: 20, Cv: 0.007, choke: 1, ...V }); J('SHD', 'SH', 'COND', { D: 0.07, za: 0, zb: 0.5, L: 40, Cv: 1.4e-3, choke: 1, ...V });
  J('MSRD', 'MSR', 'COND', { D: 0.45, dz: 0.08, za: 0, zb: 0.5, L: 20, Cv: 0.05, choke: 1, ...V }); J('LPXD', 'LPX', 'COND', { D: 0.3, dz: 0.08, za: 0, zb: 0.5, L: 20, Cv: 0.05, ...V }); J('DUMP', 'SH', 'COND', { D: 0.9, za: 1, zb: 0.6, L: 20, Cv: 0.115, choke: 1, ...V });
  J('GLS', 'SH', 'COND', { D: 0.07, za: 1, zb: 0.6, L: 30, Cv: 2.4e-4, choke: 1, ...V }); J('VBRK', 'ATM', 'COND', { D: 0.6, zb: 1, L: 5, choke: 1, x: 1 }); J('INLK', 'ATM', 'COND', { D: 0.15, zb: 1, L: 1, Cv: 0.014, choke: 1 });
  J('CDX', 'CDH', 'FPS', { D: 0.95, za: 1, zb: 0, K: 6, L: 50 }); J('CDRC', 'CDH', 'COND', { D: 0.3, za: 1, zb: 0.4, L: 40, Cv: 0.009, ...V }); J('MFRC', 'FWH', 'COND', { D: 0.2, za: 1, zb: 0.4, L: 40, Cv: 0.0028, choke: 1, ...V });
  J('HWMU', 'CST', 'COND', { D: 0.25, za: 0, zb: 0.4, L: 40, Cv: 0.018, ...V }); J('HWRJ', 'CDH', 'CST', { D: 0.2, zb: 0.95, L: 40, Cv: 0.0045, check: 1, ...V }); J('CSTV', 'CST', 'ATM', { D: 0.4, za: 1, L: 5 });
  J('RWV', 'RWST', 'CTMT', { D: 0.6, za: 1, zb: 0.3, L: 5 }); J('BATV', 'BAT', 'ATM', { D: 0.1, za: 1, L: 5 });
  // circulating, service, component cooling
  J('CWT', 'CWI', 'CWO', { D: 3.8, dz: 1.5, za: 0.2, zb: 0.2, K: 11, L: 12 }); J('CWD', 'CWO', 'SEA', { D: 4, dz: 1.5, za: 0.6, zb: 0.45, K: 3, L: 120 }); J('CWV', 'CWI', 'ATM', { D: 0.6, za: 1, L: 5, ...V }); J('CWOV', 'CWO', 'ATM', { D: 0.6, za: 1, L: 5, ...V });
  J('CCR', 'CCD', 'CCS', { D: 0.56, zb: 0.1, K: 30, L: 120 }); J('CCV', 'CCS', 'ATM', { D: 0.15, za: 1, L: 5 }); J('CCMU', 'PMW', 'CCS', { D: 0.09, za: 0, zb: 0.8, L: 30, Cv: 2.7e-3, check: 1, ...V });
  J('SWO', 'SWD', 'SEA', { D: 0.85, zb: 0.45, K: 25, L: 200 });
  // break locations used by malfunctions
  J('BRKL', 'CL1', 'CTMT', { D: 0.78, L: 1, zb: 0.2, dz: 0.5, choke: 1, Cv: 0.43, ...V }); J('BRKP', 'PZR', 'CTMT', { D: 0.1, za: 1, zb: 0.3, L: 1, choke: 1, Cv: 1.5e-3, ...V });
  J('SGTR', 'SGA1', 'SG1', { D: 0.03, za: 0.1, zb: 0.1, L: 3, choke: 1, Cv: 5e-4, ...V }); J('MSLB', 'SL1', 'CTMT', { D: 0.76, za: 0.5, zb: 0.5, dz: 0.5, L: 1, choke: 1, Cv: 0.14, ...V }); J('FWLB', 'FL2', 'CTMT', { D: 0.45, zb: 0.2, L: 1, choke: 1, Cv: 0.06, ...V });
  J('CTLK', 'CTMT', 'ATM', { D: 0.5, za: 0.8, L: 2, choke: 1, Cv: 5e-7 });
  return n;
}
