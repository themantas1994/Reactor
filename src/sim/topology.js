// Plant piping: every volume and connection. Elevations in metres, 0 = bottom of the active core.
import { Network } from './network.js';

export function buildNetwork() {
  const n = new Network(), N = (id, o) => n.node(id, o), J = (id, a, b, o) => n.junc(id, a, b, o);
  const water = (T, P, ppm = 0) => ({ fill: 1, T, P, ppm }), wet = { T: 25 };
  const p0 = 2.6e6, T0 = 60, b0 = 2200, rcs = water(T0, p0, b0);
  // boundaries
  N('ATM', { V: 1e9, zb: -1000, H: 1, T: 25, fixed: 1 }); N('SEA', { V: 1e9, zb: -10, H: 20, T: 16, fill: 0.5, fixed: 1 });
  N('PMW', { V: 1e6, zb: 14, H: 6, T: 25, fill: 0.9, P: 9e5, fixed: 1 }); N('HUT', { V: 1e6, zb: 0, H: 6, T: 30, fixed: 1 });
  // --- reactor coolant system
  N('DC', { V: 45, zb: -2, H: 8.5, ...rcs, metal: 1.3e8, ua: 1.2e6, loss: 700 });
  for (const k of [1, 2, 3]) N('C' + k, { V: 5.2, zb: 1.22 * (k - 1), H: 1.22, ...rcs, metal: 6e6, ua: 6e5 });
  N('UP', { V: 25, zb: 3.66, H: 3.2, ...rcs, metal: 5e7, ua: 8e5, loss: 300 });
  N('UH', { V: 15, zb: 6.86, H: 2.7, ...rcs, metal: 5e7, ua: 3e5, loss: 400 });
  for (const k of [1, 2]) {
    N('HL' + k, { V: 4.2, zb: 5.63, H: 0.74, ...rcs, metal: 1e7, ua: 3e5, loss: 150, pipe: 1 });
    N('SGA' + k, { V: 14, zb: 6.6, H: 11, ...rcs, metal: 1.5e7, ua: 1e6 }); N('SGB' + k, { V: 14, zb: 6.6, H: 11, ...rcs, metal: 1.5e7, ua: 1e6 });
    N('XL' + k, { V: 4.5, zb: 2.4, H: 4.4, ...rcs, metal: 1e7, ua: 3e5, loss: 150 });
    N('CL' + k, { V: 4.2, zb: 5.65, H: 0.7, ...rcs, metal: 1e7, ua: 3e5, loss: 150, pipe: 1 });
  }
  N('PZR', { V: 28.3, zb: 9, H: 12.5, fill: 0.3, T: 226, air: 0, ppm: b0, metal: 3e7, ua: 1.5e5, loss: 90 });
  N('PRT', { V: 36, zb: -6, H: 3, fill: 0.7, T: 35, P: 1.2e5 });
  for (const k of [1, 2]) N('ACC' + k, { V: 38, zb: 9, H: 6, fill: 0.65, T: 35, P: 4.5e6, ppm: 2400, metal: 2.5e7, ua: 1.5e5 });
  N('RWST', { V: 1300, zb: 2, H: 14, fill: 0.95, T: 25, ppm: 2400 });
  N('CTMT', { V: 37000, zb: -8, H: 45, T: 35, metal: 6e8, ua: 3e5 });
  // --- chemical & volume control, safeguards
  N('LDL', { V: 0.7, zb: 4, H: 0.1, ...water(40, 2.0e6, b0), pipe: 1 });
  N('VCT', { V: 8.5, zb: 12, H: 3, fill: 0.5, T: 40, P: 2.2e5, ppm: b0 }); N('BAT', { V: 80, zb: 12, H: 5, fill: 0.9, T: 30, ppm: 7000 });
  N('CHS', { V: 0.8, zb: 4, H: 0.2, ...water(40, 2.5e5, b0), pipe: 1 }); N('CHD', { V: 0.9, zb: 5, H: 0.1, ...water(40, 1e6, b0), pipe: 1 });
  N('SID', { V: 2, zb: 5, H: 0.2, ...water(25, 2e5, 2400), pipe: 1 });
  N('RHS', { V: 3, zb: -7, H: 0.35, ...water(T0, 5e5, b0), pipe: 1 }); N('RHD', { V: 4, zb: -5, H: 0.3, ...water(45, 8e5, b0), pipe: 1 });
  N('CSD', { V: 6, zb: 0, H: 34, fill: 0.2, T: 25, ppm: 2400 });
  // --- steam and feed
  for (const k of [1, 2]) {
    N('SG' + k, { V: 165, zb: 7.2, H: 18, fill: 0.6, T: T0, metal: 6e7, ua: 5e5, loss: 400 });
    N('SL' + k, { V: 28, zb: 26, H: 0.8, T: 30, metal: 3e7, ua: 1.2e5, loss: 250, pipe: 1 });
    N('FL' + k, { V: 8, zb: 14, H: 0.4, ...wet, metal: 8e6, ua: 5e4, loss: 60, pipe: 1 }); N('AF' + k, { V: 1.4, zb: 12, H: 0.15, ...wet, pipe: 1 });
  }
  N('SH', { V: 45, zb: 20, H: 0.9, T: 30, metal: 3e7, ua: 1.5e5, loss: 300, pipe: 1 });
  N('TC', { V: 18, zb: 16, H: 0.8, T: 30, metal: 8e6, ua: 5e4, loss: 150 }); N('MSR', { V: 160, zb: 12, H: 4, T: 30, metal: 6e7, ua: 1.2e5, loss: 400 });
  N('COND', { V: 1300, zb: 4, H: 10, fill: 0.1, T: 25, metal: 1e8, ua: 2e6 });
  N('CDH', { V: 45, zb: 1, H: 1, ...wet, metal: 3e7, ua: 3e5, loss: 100, pipe: 1 }); N('FPS', { V: 12, zb: 3, H: 0.6, ...wet, metal: 8e6, ua: 1e5, loss: 50, pipe: 1 });
  N('FWH', { V: 32, zb: 5, H: 0.8, ...wet, metal: 3e7, ua: 3e5, loss: 100, pipe: 1 }); N('CST', { V: 900, zb: 1, H: 11, fill: 0.92, T: 25 });
  // --- cooling water
  N('CWI', { V: 420, zb: -1.2, H: 4, T: 20 }); N('CWO', { V: 320, zb: -1.5, H: 4, T: 20, pipe: 1 });
  N('CCS', { V: 34, zb: 8, H: 5, fill: 0.5, T: 25 }); N('CCD', { V: 16, zb: 0, H: 0.5, ...water(25, 4e5), pipe: 1 }); N('SWD', { V: 25, zb: 0, H: 0.8, ...water(16, 3e5), pipe: 1 });

  // === connections
  const V = { x: 0 }; // starts closed
  J('CORE0', 'DC', 'C1', { D: 1.9, dz: 0.15, za: 0, K: 5, L: 3, ex: 1 });
  J('CORE1', 'C1', 'C2', { D: 1.9, dz: 0.15, za: 1, zb: 0, K: 4, L: 1.2, ex: 2.5 }); J('CORE2', 'C2', 'C3', { D: 1.9, dz: 0.15, za: 1, zb: 0, K: 4, L: 1.2, ex: 2.5 });
  J('CORE3', 'C3', 'UP', { D: 1.9, dz: 0.15, za: 1, zb: 0, K: 6, L: 2, ex: 2.5 });
  J('HEAD', 'UP', 'UH', { D: 0.5, dz: 0.2, za: 1, zb: 0, K: 5, L: 2, ex: 0.2 }); J('HEADSP', 'DC', 'UH', { D: 0.14, za: 1, zb: 0.1, K: 3, L: 3 });
  for (const k of [1, 2]) {
    J('HLN' + k, 'UP', 'HL' + k, { D: 0.74, za: 0.8, K: 0.4, L: 3 }); J('SGI' + k, 'HL' + k, 'SGA' + k, { D: 0.74, za: 1, zb: 0, K: 0.5, L: 4, ex: 0.4 });
    J('UBEND' + k, 'SGA' + k, 'SGB' + k, { D: 1.13, dz: 0.8, za: 1, zb: 1, K: 6, L: 18 }); J('SGO' + k, 'SGB' + k, 'XL' + k, { D: 0.79, za: 0, zb: 1, K: 0.5, L: 5, ex: 0.4 });
    J('RCP' + k, 'XL' + k, 'CL' + k, { D: 0.72, za: 0, zb: 0, K: 0.3, L: 7, pump: { h0: 125, hr: 92, q0: 6.1, eta: 0.82, npsh: 60 } });
    J('CLN' + k, 'CL' + k, 'DC', { D: 0.7, zb: 1, K: 0.6, L: 4 });
    J('ACI' + k, 'ACC' + k, 'CL' + k, { D: 0.2, za: 0, zb: 0.5, K: 6, L: 30, check: 1, ...V });
    J('SEAL' + k, 'CHD', 'CL' + k, { D: 0.05, K: 2, L: 20, Cv: 1.0e-5, check: 1, ...V }); J('SLK' + k, 'CL' + k, 'CTMT', { D: 0.05, K: 1, L: 1, Cv: 1.2e-3, zb: 0.2, choke: 1, ...V });
    J('RHI' + k, 'RHD', 'CL' + k, { D: 0.2, zb: 0.5, K: 6, L: 40, check: 1 }); J('SII' + k, 'SID', 'CL' + k, { D: 0.1, zb: 0.5, K: 25, L: 40, check: 1 });
    // secondary, per loop
    J('SGS' + k, 'SG' + k, 'SL' + k, { D: 0.72, za: 1, K: 3, L: 25 }); J('MSIV' + k, 'SL' + k, 'SH', { D: 0.72, K: 1.5, L: 40, Cv: 0.3, ...V }); J('MSBV' + k, 'SL' + k, 'SH', { D: 0.08, L: 40, Cv: 0.0015, ...V });
    J('ARV' + k, 'SL' + k, 'ATM', { D: 0.2, za: 1, L: 5, Cv: 0.006, choke: 1, ...V }); J('MSSV' + k, 'SL' + k, 'ATM', { D: 0.5, za: 1, L: 5, Cv: 0.06, choke: 1, ...V });
    J('SLD' + k, 'SL' + k, 'COND', { D: 0.05, za: 0, zb: 0.5, L: 40, Cv: 2e-4, choke: 1, ...V });
    J('FWIV' + k, 'FL' + k, 'SG' + k, { D: 0.4, za: 0, zb: 0.52, dz: 0.3, K: 4, L: 30, Cv: 0.09, check: 1, ...V });
    J('FCV' + k, 'FWH', 'FL' + k, { D: 0.4, K: 3, L: 40, Cv: 0.02, ...V }); J('FBV' + k, 'FWH', 'FL' + k, { D: 0.15, K: 3, L: 40, Cv: 0.0028, ...V });
    J('AFI' + k, 'AF' + k, 'SG' + k, { D: 0.1, zb: 0.52, L: 30, Cv: 0.0003, check: 1 }); J('AFM' + k, 'CST', 'AF' + k, { D: 0.15, L: 40, check: 1, pump: { h0: 1000, hr: 850, q0: 0.03, eta: 0.7, npsh: 5 } });
    J('AFT' + k, 'CST', 'AF' + k, { D: 0.15, L: 40, check: 1, pump: { h0: 1050, hr: 880, q0: 0.03, eta: 0.65, npsh: 5 } });
    J('BLDN' + k, 'SG' + k, 'COND', { D: 0.06, za: 0, zb: 0.4, L: 60, Cv: 8e-5, choke: 1, ...V });
    // pumps in parallel
    J('CWP' + k, 'SEA', 'CWI', { D: 2.2, za: 0.35, zb: 0, dz: 1.2, K: 3, L: 60, check: 1, pump: { h0: 24, hr: 15, q0: 17, eta: 0.85, npsh: 6 } });
    J('CDP' + k, 'COND', 'CDH', { D: 0.6, za: 0, dz: 0.3, K: 4, L: 40, check: 1, pump: { h0: 330, hr: 275, q0: 0.58, eta: 0.8, npsh: 3, zs: -3 } });
    J('MFP' + k, 'FPS', 'FWH', { D: 0.45, K: 3, L: 30, check: 1, pump: { h0: 830, hr: 680, q0: 0.62, eta: 0.83, npsh: 40, zs: 0 } });
    J('CCP' + k, 'CCS', 'CCD', { D: 0.4, K: 5, L: 60, check: 1, pump: { h0: 62, hr: 45, q0: 0.4, eta: 0.8, npsh: 5 } }); J('SWP' + k, 'SEA', 'SWD', { D: 0.6, za: 0.35, dz: 1, K: 5, L: 80, check: 1, pump: { h0: 48, hr: 34, q0: 0.9, eta: 0.8, npsh: 6 } });
    J('CHP' + k, 'CHS', 'CHD', { D: 0.1, K: 5, L: 15, check: 1, pump: { h0: 1850, hr: 1650, q0: 0.011, eta: 0.6, npsh: 4 } });
    J('SIP' + k, 'RWST', 'SID', { D: 0.2, K: 5, L: 40, check: 1, pump: { h0: 1150, hr: 820, q0: 0.045, eta: 0.7, npsh: 5 } }); J('SIPR' + k, 'RHD', 'SID', { D: 0.2, K: 5, L: 40, check: 1, ...V, pump: { h0: 1150, hr: 820, q0: 0.045, eta: 0.7, npsh: 5 } });
    J('RHR' + k, 'RHS', 'RHD', { D: 0.3, K: 5, L: 15, check: 1, pump: { h0: 130, hr: 98, q0: 0.12, eta: 0.75, npsh: 4 } });
    J('CSP' + k, 'RWST', 'CSD', { D: 0.25, K: 5, L: 40, check: 1, pump: { h0: 165, hr: 125, q0: 0.11, eta: 0.75, npsh: 5 } }); J('CSPR' + k, 'CTMT', 'CSD', { D: 0.25, za: 0, K: 5, L: 40, check: 1, ...V, pump: { h0: 165, hr: 125, q0: 0.11, eta: 0.75, npsh: 4, zs: -14 } });
    // relief paths
    J('PORV' + k, 'PZR', 'PRT', { D: 0.08, za: 1, zb: 0.1, L: 10, Cv: 1.1e-3, choke: 1, ...V });
  }
  J('PSV', 'PZR', 'PRT', { D: 0.15, za: 1, zb: 0.1, L: 10, Cv: 6e-3, choke: 1, ...V }); J('PRTD', 'PRT', 'CTMT', { D: 0.4, za: 1, zb: 0.2, L: 2, ...V }); J('RVV', 'UH', 'PRT', { D: 0.03, za: 1, zb: 0.1, L: 20, Cv: 1e-4, choke: 1, ...V });
  J('SURGE', 'HL1', 'PZR', { D: 0.28, za: 1, zb: 0, K: 3, L: 20, ex: 0.03 }); J('SPRAY', 'CL1', 'PZR', { D: 0.1, za: 0.5, zb: 1, K: 3, L: 30, Cv: 1.6e-3, check: 1, ...V });
  // letdown, makeup, charging
  J('LTDN', 'XL1', 'LDL', { D: 0.06, za: 0.3, L: 20, Cv: 8e-5, choke: 1, ...V }); J('LTRH', 'RHD', 'LDL', { D: 0.06, L: 20, Cv: 4e-4, check: 1, ...V });
  J('LPCV', 'LDL', 'VCT', { D: 0.06, zb: 1, L: 30, Cv: 6e-4, ...V }); J('LDIV', 'LDL', 'HUT', { D: 0.06, L: 30, Cv: 6e-4, ...V });
  J('VCTO', 'VCT', 'CHS', { D: 0.15, za: 0, L: 20, check: 1 }); J('VCTH', 'VCT', 'ATM', { D: 0.03, za: 1, L: 5, ...V });
  J('RWCH', 'RWST', 'CHS', { D: 0.15, za: 0, L: 40, check: 1, ...V });
  J('EBOR', 'BAT', 'CHS', { D: 0.08, za: 0, L: 30, Cv: 1.5e-3, check: 1, ...V, pump: { h0: 100, hr: 75, q0: 0.005, eta: 0.5, npsh: 1 } });
  J('MUB', 'BAT', 'VCT', { D: 0.05, za: 0, zb: 0.7, L: 30, Cv: 7e-4, check: 1, ...V, pump: { h0: 100, hr: 75, q0: 0.005, eta: 0.5, npsh: 1 } }); J('MUW', 'PMW', 'VCT', { D: 0.06, za: 0, zb: 0.7, L: 30, Cv: 1.0e-3, check: 1, ...V });
  J('CHG', 'CHD', 'CL1', { D: 0.08, L: 60, Cv: 3e-4, check: 1, ...V }); J('CHMF', 'CHD', 'VCT', { D: 0.03, zb: 1, L: 20, Cv: 4e-6 }); J('AUXSP', 'CHD', 'PZR', { D: 0.05, zb: 1, L: 60, Cv: 3e-5, check: 1, ...V });
  // residual heat removal, sump
  J('RHSH', 'HL1', 'RHS', { D: 0.3, za: 0, L: 40, ...V }); J('RHSW', 'RWST', 'RHS', { D: 0.3, za: 0, L: 40, check: 1, ...V }); J('RHSS', 'CTMT', 'RHS', { D: 0.3, za: 0, L: 40, check: 1, ...V }); J('RHMF', 'RHD', 'RHS', { D: 0.05, L: 10 });
  J('RHRV', 'RHS', 'PRT', { D: 0.1, zb: 0.1, L: 20, ...V }); J('CSO', 'CSD', 'CTMT', { D: 0.2, za: 1, zb: 0.95, dz: 0.3, K: 20, L: 5 });
  // main steam, turbine, condenser
  J('GOV', 'SH', 'TC', { D: 0.9, za: 1, K: 1, L: 20, Cv: 0.22, choke: 1, ...V }); J('HP', 'TC', 'MSR', { D: 1, za: 1, zb: 0.5, dz: 0.4, turb: 0.108 }); J('LP', 'MSR', 'COND', { D: 2, za: 1, zb: 0.8, dz: 0.6, turb: 0.5 });
  J('TCD', 'TC', 'COND', { D: 0.1, za: 0, zb: 0.5, L: 20, Cv: 0.003, choke: 1, ...V }); J('SHD', 'SH', 'COND', { D: 0.05, za: 0, zb: 0.5, L: 40, Cv: 6e-4, choke: 1, ...V });
  J('MSRD', 'MSR', 'COND', { D: 0.3, dz: 0.08, za: 0, zb: 0.5, L: 20, Cv: 0.022, choke: 1, ...V }); J('DUMP', 'SH', 'COND', { D: 0.6, za: 1, zb: 0.6, L: 20, Cv: 0.055, choke: 1, ...V });
  J('GLS', 'SH', 'COND', { D: 0.05, za: 1, zb: 0.6, L: 30, Cv: 1.2e-4, choke: 1, ...V }); J('VBRK', 'ATM', 'COND', { D: 0.4, zb: 1, L: 5, choke: 1, x: 1 }); J('INLK', 'ATM', 'COND', { D: 0.1, zb: 1, L: 1, Cv: 0.006, choke: 1 });
  J('AFST', 'SL1', 'ATM', { D: 0.08, za: 1, L: 30, Cv: 7e-4, choke: 1, ...V });
  J('CDX', 'CDH', 'FPS', { D: 0.6, za: 1, zb: 0, K: 6, L: 50 }); J('CDRC', 'CDH', 'COND', { D: 0.2, za: 1, zb: 0.4, L: 40, Cv: 0.004, ...V }); J('MFRC', 'FWH', 'COND', { D: 0.15, za: 1, zb: 0.4, L: 40, Cv: 0.0012, choke: 1, ...V });
  J('HWMU', 'CST', 'COND', { D: 0.15, za: 0, zb: 0.4, L: 40, Cv: 0.008, ...V }); J('HWRJ', 'CDH', 'CST', { D: 0.15, zb: 0.95, L: 40, Cv: 0.002, check: 1, ...V }); J('CSTV', 'CST', 'ATM', { D: 0.3, za: 1, L: 5 });
  J('RWV', 'RWST', 'ATM', { D: 0.3, za: 1, L: 5 }); J('BATV', 'BAT', 'ATM', { D: 0.1, za: 1, L: 5 });
  // circulating, service, component cooling
  J('CWT', 'CWI', 'CWO', { D: 2.7, dz: 1.5, za: 0.2, zb: 0.2, K: 11, L: 12 }); J('CWD', 'CWO', 'SEA', { D: 2.8, dz: 1.5, za: 0.6, zb: 0.45, K: 3, L: 120 }); J('CWV', 'CWI', 'ATM', { D: 0.4, za: 1, L: 5, ...V }); J('CWOV', 'CWO', 'ATM', { D: 0.4, za: 1, L: 5, ...V });
  J('CCR', 'CCD', 'CCS', { D: 0.4, zb: 0.1, K: 30, L: 120 }); J('CCV', 'CCS', 'ATM', { D: 0.1, za: 1, L: 5 }); J('CCMU', 'PMW', 'CCS', { D: 0.06, za: 0, zb: 0.8, L: 30, Cv: 1.2e-3, check: 1, ...V });
  J('SWO', 'SWD', 'SEA', { D: 0.6, zb: 0.45, K: 25, L: 200 });
  // break locations used by malfunctions
  J('BRKL', 'CL1', 'CTMT', { D: 0.7, L: 1, zb: 0.2, dz: 0.5, choke: 1, Cv: 0.35, ...V }); J('BRKP', 'PZR', 'CTMT', { D: 0.1, za: 1, zb: 0.3, L: 1, choke: 1, Cv: 1.5e-3, ...V });
  J('SGTR', 'SGA1', 'SG1', { D: 0.03, za: 0.1, zb: 0.1, L: 3, choke: 1, Cv: 5e-4, ...V }); J('MSLB', 'SL1', 'CTMT', { D: 0.7, za: 0.5, zb: 0.5, dz: 0.5, L: 1, choke: 1, Cv: 0.12, ...V }); J('FWLB', 'FL2', 'CTMT', { D: 0.4, zb: 0.2, L: 1, choke: 1, Cv: 0.05, ...V });
  J('CTLK', 'CTMT', 'ATM', { D: 0.5, za: 0.8, L: 2, choke: 1, Cv: 5e-7 });
  return n;
}
