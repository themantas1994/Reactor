// Single source of truth for every operator control, instrument and alarm.
// The control room lays itself out from this file; the plant model reads/writes the same ids.
//
// control: [id, type, label, positions|range, default]
//   sw     maintained rotary switch, value = position index
//   spring spring-return switch, value = position index, returns to `default` when released
//   pb     momentary pushbutton, value 1 while pressed
//   knob   continuous, range [min,max,unit]
//   ma     auto/manual station: ctl[id] = manual demand 0-100, ctl[id+'.auto'] = 0|1; tag `${id}.out` = actual output %
// meter: [tag, style, label, unit, min, max, (optional) {lo,hi,dec,log}]   lo/hi = normal band (green)
//   v = vertical edge meter, h = horizontal edge meter, dial = round dial, led = 7-segment, lamp = status lamp
// A control with an equipment state has tag `${id}.st`: 0 stopped/closed, 1 running/open, 2 in between, 3 fault/tripped.
const CAO = ['CLOSE', 'AUTO', 'OPEN'], CO = ['CLOSE', 'OPEN'], SAS = ['STOP', 'AUTO', 'START'], OO = ['OFF', 'ON'], TC = ['TRIP', 'CLOSE'];
const sw = (id, label, pos, def = 0) => [id, 'sw', label, pos, def];
const pump = (id, label, def = 0) => [id, 'sw', label, SAS, def];
const pb = (id, label) => [id, 'pb', label, null, 0];
const ma = (id, label, def = 0) => [id, 'ma', label, [0, 100, '%'], def];
const knob = (id, label, min, max, unit, def) => [id, 'knob', label, [min, max, unit], def];

const L = [1, 2, 3, 4], T = ['A', 'B', 'C', 'D'];
const per = (list, ...f) => f.flatMap((g) => list.map(g)); // one item per loop, train or pump

export const PANELS = [
  { id: 'ELEC', title: 'ELECTRICAL', groups: [
    { title: 'SWITCHYARD & TRANSFORMERS', controls: per(L, (k) => sw('BK_SUT' + k, `BUS ${k} STARTUP XFMR`, TC, 1), (k) => sw('BK_UAT' + k, `BUS ${k} UNIT AUX XFMR`, TC)).concat(per(T, (x) => sw('BK_ES' + x, `ESF BUS ${x} OFFSITE`, TC, 1))),
      meters: [['grid.kv', 'dial', 'GRID', 'kV', 0, 600, { lo: 475, hi: 525 }], ...L.map((k) => [`bus${k}.kv`, 'dial', 'BUS ' + k, 'kV', 0, 12, { lo: 9.3, hi: 10.7 }]), ...T.map((x) => [`es${x.toLowerCase()}.kv`, 'dial', 'ESF BUS ' + x, 'kV', 0, 12, { lo: 9.3, hi: 10.7 }])] },
    { title: 'EMERGENCY DIESELS', controls: [...per(T, (x) => pump('DG' + x, 'DIESEL ' + x, 1), (x) => sw('BK_DG' + x, `DG ${x} BREAKER`, ['TRIP', 'AUTO', 'CLOSE'], 1)), sw('DGE', 'BLACKOUT DIESEL 1', ['STOP', 'READY', 'START']), sw('DGF', 'BLACKOUT DIESEL 2', ['STOP', 'READY', 'START'])],
      meters: [...per(T, (x) => [`dg${x.toLowerCase()}.rpm`, 'dial', `DG ${x} SPEED`, 'rpm', 0, 1000, { lo: 735, hi: 765 }], (x) => [`dg${x.toLowerCase()}.mw`, 'dial', `DG ${x} LOAD`, 'MW', 0, 12]), ['dge.mw', 'dial', 'BLACKOUT 1 LOAD', 'MW', 0, 4], ['dgf.mw', 'dial', 'BLACKOUT 2 LOAD', 'MW', 0, 4]] },
    { title: 'DC & INSTRUMENT AIR', controls: [...T.map((x) => sw('CHGR_' + x, 'BATTERY CHARGER ' + x, OO, 1)), pump('IAC1', 'AIR COMPRESSOR 1', 1), pump('IAC2', 'AIR COMPRESSOR 2', 1), pump('IAC3', 'AIR COMPRESSOR 3', 1)],
      meters: [...T.map((x) => [`dc${x.toLowerCase()}.v`, 'dial', 'DC BUS ' + x, 'V', 0, 150, { lo: 120, hi: 140 }]), ['ia.p', 'dial', 'INSTRUMENT AIR', 'bar', 0, 10, { lo: 6, hi: 8 }]] },
  ] },
  { id: 'AUX', title: 'COOLING WATER', groups: [
    { title: 'CIRCULATING WATER', controls: [...L.map((k) => pump('CWP' + k, 'CIRC PUMP ' + k)), sw('CW_VENT', 'WATERBOX VENT', CO, 0)],
      meters: [['cw.flow', 'v', 'CIRC FLOW', 'kg/s', 0, 90000], ['CWI.lvl', 'v', 'WATERBOX FILL', '%', 0, 100], ['cw.dt', 'v', 'COND ΔT', '°C', 0, 20], ['sea.t', 'v', 'SEA TEMP', '°C', 0, 40]] },
    { title: 'SERVICE & COMPONENT COOLING', controls: [...per(L, (k) => pump('SWP' + k, 'SERVICE WATER ' + k, 1), (k) => pump('CCP' + k, 'CCW PUMP ' + k, 1)), sw('CCW_MU', 'CCW SURGE MAKEUP', CAO, 1)],
      meters: [['sw.flow', 'v', 'SERVICE FLOW', 'kg/s', 0, 4500], ['ccw.flow', 'v', 'CCW FLOW', 'kg/s', 0, 2000], ['ccw.t', 'v', 'CCW SUPPLY', '°C', 0, 80, { lo: 15, hi: 40 }], ['ccw.lvl', 'v', 'SURGE TANK', '%', 0, 100, { lo: 40, hi: 60 }]] },
  ] },
  { id: 'ECCS', title: 'SAFEGUARDS & CVCS', groups: [
    { title: 'CHARGING & LETDOWN', controls: [pump('CHP1', 'CHARGING PUMP 1', 1), pump('CHP2', 'CHARGING PUMP 2', 1), ma('CHG_FCV', 'CHARGING FLOW', 40), sw('LTDN_ISO', 'LETDOWN ISOLATION', CO, 1), sw('LTDN_ORF', 'LETDOWN ORIFICE', ['LOW', 'MED', 'HIGH'], 1), sw('SEAL_INJ', 'RCP SEAL INJECTION', CO, 1), sw('LTDN_DIV', 'LETDOWN DIVERT', ['VCT', 'HOLDUP'], 0)],
      meters: [['chg.flow', 'v', 'CHARGING', 'kg/s', 0, 30], ['ltdn.flow', 'v', 'LETDOWN', 'kg/s', 0, 30], ['ltdn.t', 'v', 'LETDOWN TEMP', '°C', 0, 150, { hi: 60, lo: 20 }], ['VCT.lvl', 'v', 'VCT LEVEL', '%', 0, 100, { lo: 30, hi: 70 }], ['seal.flow', 'v', 'SEAL INJ', 'kg/s', 0, 6]] },
    { title: 'REACTOR MAKEUP / BORON', controls: [sw('MU_MODE', 'MAKEUP MODE', ['OFF', 'AUTO', 'DILUTE', 'BORATE'], 1), knob('MU_RATE', 'MAKEUP RATE', 0, 20, 'kg/s', 8), sw('EMER_BOR', 'EMERGENCY BORATE', CO)],
      meters: [['boron', 'led', 'RCS BORON', 'ppm', 0, 4000, { dec: 0 }], ['mu.flow', 'v', 'MAKEUP FLOW', 'kg/s', 0, 25], ['mu.total', 'led', 'BATCH TOTAL', 'kg', 0, 99999, { dec: 0 }], ['BAT.lvl', 'v', 'BORIC ACID TK', '%', 0, 100]] },
    { title: 'RESIDUAL HEAT REMOVAL', controls: [...L.map((k) => pump('RHR' + k, 'RHR PUMP ' + k, 1)), sw('RHR_SRC', 'RHR SUCTION', ['WATER TANK', 'HOT LEG'], 0), knob('RHR_HX', 'HX FLOW', 0, 100, '%', 50)],
      meters: [['rhr.flow', 'v', 'RHR FLOW', 'kg/s', 0, 800], ['rhr.tout', 'v', 'RHR HX OUT', '°C', 0, 200], ['RWST.lvl', 'v', 'CTMT WATER TANK', '%', 0, 100, { lo: 90, hi: 100 }]] },
    { title: 'SAFETY INJECTION', controls: [pb('SI_ACT', 'SI ACTUATE'), pb('SI_RESET', 'SI RESET'), pb('SI_BLOCK', 'SI BLOCK'), ...L.map((k) => pump('SIP' + k, 'SI PUMP ' + k, 1)), sw('ACC_ISO', 'ACCUMULATOR ISOL', CO, 1)],
      meters: [['si.flow', 'v', 'SI FLOW', 'kg/s', 0, 250], ...L.map((k) => [`ACC${k}.lvl`, 'v', 'ACCUM ' + k, '%', 0, 100]), ['ACC1.p', 'v', 'ACCUM PRESS', 'MPa', 0, 6, { lo: 4, hi: 5 }]] },
    { title: 'CONTAINMENT', controls: [pb('CS_ACT', 'SPRAY ACTUATE'), pb('CI_RESET', 'CTMT ISOL RESET'), pump('CSP1', 'SPRAY PUMP 1', 1), pump('CSP2', 'SPRAY PUMP 2', 1), sw('CTFAN', 'FAN COOLERS', OO, 1), sw('H2REC', 'H2 RECOMBINER', OO)],
      meters: [['ctmt.p', 'v', 'CTMT PRESS', 'kPa g', -10, 500, { lo: -5, hi: 10 }], ['ctmt.t', 'v', 'CTMT TEMP', '°C', 0, 180, { lo: 20, hi: 50 }], ['ctmt.sump', 'v', 'SUMP LEVEL', 'm', 0, 5], ['ctmt.rad', 'v', 'CTMT RADIATION', 'mSv/h', 0.001, 1e6, { log: 1 }], ['ctmt.h2', 'v', 'HYDROGEN', '%', 0, 10]] },
  ] },
  { id: 'RCS', title: 'REACTOR COOLANT', groups: [
    { title: 'PRESSURIZER', controls: [ma('PZR_HTR', 'PROP HEATERS', 0), sw('PZR_BU', 'BACKUP HEATERS', ['OFF', 'AUTO', 'ON'], 1), ma('PZR_SPR', 'SPRAY VALVE', 0), sw('PORV1', 'PRESSURIZER PORV 1', CAO, 1), sw('PORV2', 'PRESSURIZER PORV 2', CAO, 1), sw('PBLK1', 'PORV BLOCK 1', CO, 1), sw('PBLK2', 'PORV BLOCK 2', CO, 1), sw('RV_VENT', 'REACTOR HEAD VENT', CO), knob('PZR_SP', 'PRESSURE SETPOINT', 1, 16, 'MPa', 15.5)],
      meters: [['pzr.p', 'v', 'PZR PRESSURE', 'MPa', 0, 20, { lo: 15.3, hi: 15.7 }], ['pzr.lvl', 'v', 'PZR LEVEL', '%', 0, 100, { lo: 20, hi: 65 }], ['pzr.t', 'v', 'PZR LIQUID', '°C', 0, 400], ['surge.flow', 'v', 'SURGE FLOW', 'kg/s', -50, 50], ['PRT.lvl', 'v', 'RELIEF TANK', '%', 0, 100, { lo: 60, hi: 80 }], ['PRT.p', 'v', 'RELIEF TK PRESS', 'kPa g', 0, 800]] },
    { title: 'COOLANT PUMPS', controls: [...per(L, (k) => pump('RCPOL' + k, `RCP ${k} OIL LIFT`, 0), (k) => sw('RCP' + k, 'COOLANT PUMP ' + k, ['STOP', 'NORMAL', 'START'], 0))],
      meters: [...per(L, (k) => [`loop${k}.flow`, 'h', `LOOP ${k} FLOW`, 'kg/s', 0, 7500], (k) => [`RCP${k}.amps`, 'dial', 'RCP ' + k, 'A', 0, 2000], (k) => [`RCP${k}.vib`, 'dial', `RCP ${k} VIB`, 'µm', 0, 500, { lo: 0, hi: 180 }], (k) => [`RCP${k}.sealt`, 'dial', `SEAL ${k} TEMP`, '°C', 0, 300, { lo: 20, hi: 80 }])] },
    { title: 'LOOP TEMPERATURES', controls: [],
      meters: [...L.flatMap((k) => [['th' + k, 'h', 'T HOT ' + k, '°C', 0, 400], ['tc' + k, 'h', 'T COLD ' + k, '°C', 0, 400]]), ['tavg', 'led', 'T AVERAGE', '°C', 0, 400, { dec: 1 }], ['subcool', 'led', 'SUBCOOLING', '°C', -50, 200, { dec: 1 }], ['heatrate', 'dial', 'HEATUP RATE', '°C/h', -100, 100, { lo: -28, hi: 28 }], ['rv.lvl', 'v', 'VESSEL LEVEL', '%', 0, 100, { lo: 99, hi: 100 }]] },
  ] },
  { id: 'RX', title: 'REACTOR', groups: [
    { title: 'REACTOR TRIP', controls: [pb('RX_TRIP', 'REACTOR TRIP'), pb('RX_RESET', 'TRIP BKR RESET'), pb('ALM_ACK', 'ALARM ACK'), pb('ALM_SIL', 'ALARM SILENCE'), pb('ALM_RESET', 'ALARM RESET')],
      meters: [['rtb', 'lamp', 'TRIP BREAKERS CLOSED'], ['rps.trip', 'lamp', 'REACTOR TRIPPED'], ['p6', 'lamp', 'P-6'], ['p7', 'lamp', 'P-7'], ['p10', 'lamp', 'P-10'], ['p11', 'lamp', 'P-11'], ['si.on', 'lamp', 'SAFETY INJECTION']] },
    { title: 'ROD CONTROL', controls: [sw('ROD_SEL', 'BANK SELECT', ['SA', 'SB', 'CA', 'CB', 'CC', 'CD', 'MANUAL', 'AUTO'], 0), ['ROD_MOVE', 'spring', 'ROD MOTION', ['IN', 'HOLD', 'OUT'], 1]],
      meters: [['bank.SA', 'led', 'SHUTDOWN A', 'steps', 0, 228, { dec: 0 }], ['bank.SB', 'led', 'SHUTDOWN B', 'steps', 0, 228, { dec: 0 }], ['bank.CA', 'led', 'CONTROL A', 'steps', 0, 228, { dec: 0 }], ['bank.CB', 'led', 'CONTROL B', 'steps', 0, 228, { dec: 0 }], ['bank.CC', 'led', 'CONTROL C', 'steps', 0, 228, { dec: 0 }], ['bank.CD', 'led', 'CONTROL D', 'steps', 0, 228, { dec: 0 }]] },
    { title: 'NUCLEAR INSTRUMENTS', controls: [pb('SR_BLOCK', 'BLOCK SOURCE RANGE'), pb('IR_BLOCK', 'BLOCK INTERM RANGE'), pb('PRL_BLOCK', 'BLOCK LOW PWR TRIP')],
      meters: [['nis.sr', 'v', 'SOURCE RANGE', 'cps', 1, 1e6, { log: 1 }], ['nis.ir', 'v', 'INTERM RANGE', 'A', 1e-11, 1e-3, { log: 1 }], ['nis.pr', 'led', 'POWER RANGE', '%', 0, 125, { dec: 1 }], ['nis.sur', 'dial', 'STARTUP RATE', 'dpm', -1, 5, { lo: -0.5, hi: 1 }], ['period', 'led', 'REACTOR PERIOD', 's', -999, 999, { dec: 0 }], ['pwr.th', 'led', 'THERMAL POWER', 'MW', 0, 5500, { dec: 0 }], ['axial.offset', 'dial', 'AXIAL OFFSET', '%', -50, 50, { lo: -10, hi: 10 }], ['reactivity', 'dial', 'REACTIVITY', 'pcm', -500, 500]] },
  ] },
  { id: 'SG', title: 'STEAM & FEEDWATER', groups: [
    { title: 'STEAM GENERATORS', controls: per(L, (k) => ma('FCV' + k, 'FEED REG VALVE ' + k), (k) => ma('FBV' + k, 'FEED BYPASS ' + k), (k) => sw('FWIV' + k, 'FEED ISOLATION ' + k, CO), (k) => sw('BLDN' + k, 'BLOWDOWN ' + k, CO)),
      meters: per(L, (k) => [`sg${k}.lvl`, 'v', `SG ${k} LEVEL NR`, '%', 0, 100, { lo: 40, hi: 60 }], (k) => [`sg${k}.p`, 'v', `SG ${k} PRESS`, 'MPa', 0, 12], (k) => [`fw${k}.flow`, 'v', 'FEED FLOW ' + k, 'kg/s', 0, 900], (k) => [`ms${k}.flow`, 'v', 'STEAM FLOW ' + k, 'kg/s', 0, 900]) },
    { title: 'MAIN STEAM', controls: [...per(L, (k) => sw('MSIV' + k, 'MSIV ' + k, CO), (k) => sw('MSBV' + k, 'MSIV BYPASS ' + k, CO)), sw('SL_DRN', 'STEAM LINE DRAINS', CO), ...L.map((k) => ma('ARV' + k, 'ATMOS RELIEF ' + k)), knob('ARV_SP', 'RELIEF SETPOINT', 0.1, 10, 'MPa', 9.55), sw('DUMP_MODE', 'STEAM DUMP MODE', ['OFF', 'T-AVG', 'PRESS'], 0), knob('DUMP_SP', 'DUMP SETPOINT', 0.1, 10, 'MPa', 9)],
      meters: [['SH.p', 'v', 'STEAM HEADER', 'MPa', 0, 12], ['SH.t', 'v', 'HEADER TEMP', '°C', 0, 350], ['dump.pos', 'v', 'STEAM DUMP', '%', 0, 100]] },
    { title: 'FEED & AUXILIARY FEED', controls: [...per(L, (k) => pump('MFP' + k, 'MAIN FEED PUMP ' + k), (k) => pump('AFP' + k, 'AUX FEED PUMP ' + k, 1), (k) => knob('AFV' + k, 'AUX FEED VALVE ' + k, 0, 100, '%', 100)), sw('FW_HTR', 'FEED HEATERS', ['OUT', 'IN'], 1)],
      meters: [['fwh.p', 'v', 'FEED HEADER', 'MPa', 0, 16], ['fw.t', 'v', 'FEED TEMP', '°C', 0, 250], ...L.map((k) => [`af${k}.flow`, 'v', 'AUX FEED ' + k, 'kg/s', 0, 60]), ['CST.lvl', 'v', 'COND STORAGE', '%', 0, 100]] },
  ] },
  { id: 'TURB', title: 'TURBINE & CONDENSER', groups: [
    { title: 'CONDENSATE & VACUUM', controls: [...[1, 2, 3].map((k) => pump('CDP' + k, 'CONDENSATE PUMP ' + k)), sw('HW_MU', 'HOTWELL MAKEUP', CAO, 1), pump('VACP', 'VACUUM PUMPS'), sw('GLAND', 'GLAND SEAL STEAM', OO), sw('VACBRK', 'VACUUM BREAKER', CO, 1)],
      meters: [['cond.p', 'v', 'COND PRESSURE', 'kPa a', 0, 110, { lo: 3, hi: 12 }], ['cond.lvl', 'v', 'HOTWELL LEVEL', '%', 0, 100, { lo: 40, hi: 60 }], ['cd.flow', 'v', 'CONDENSATE', 'kg/s', 0, 3500]] },
    { title: 'TURBINE CONTROL', controls: [pump('TLOP', 'LUBE OIL PUMP'), pump('TLOE', 'EMERG OIL PUMP DC', 1), pump('EHC', 'HYDRAULIC PUMP'), pump('TGR', 'TURNING GEAR'), pb('T_LATCH', 'TURBINE LATCH'), pb('T_TRIP', 'TURBINE TRIP'), knob('T_SPD', 'SPEED TARGET', 0, 1550, 'rpm', 0), sw('T_ACC', 'ACCELERATION', ['SLOW', 'MEDIUM', 'FAST'], 1), knob('T_LOAD', 'LOAD TARGET', 0, 1850, 'MW', 0), knob('T_RATE', 'LOAD RATE', 1, 90, 'MW/min', 20), sw('T_DISP', 'LOAD DISPATCH', ['LOCAL', 'REMOTE'])],
      meters: [['turb.rpm', 'led', 'TURBINE SPEED', 'rpm', 0, 1800, { dec: 0 }], ['turb.gv', 'v', 'GOVERNOR VALVES', '%', 0, 100], ['turb.vib', 'v', 'VIBRATION', 'µm', 0, 350, { lo: 0, hi: 125 }], ['turb.brgt', 'v', 'BEARING TEMP', '°C', 0, 150, { lo: 30, hi: 95 }], ['turb.oilp', 'v', 'LUBE OIL', 'bar', 0, 4, { lo: 1, hi: 2.5 }], ['turb.ecc', 'v', 'ECCENTRICITY', 'µm', 0, 200, { lo: 0, hi: 50 }], ['turb.diffx', 'v', 'ROTOR-CASING ΔT', '°C', -100, 150, { lo: -50, hi: 70 }]] },
    { title: 'GENERATOR', controls: [sw('EXC', 'EXCITATION', OO), knob('GEN_V', 'VOLTAGE ADJUST', 90, 110, '%', 100), sw('SYNC', 'SYNCHROSCOPE', OO), ['GEN_BK', 'spring', 'GENERATOR BREAKER', ['TRIP', 'NORMAL', 'CLOSE'], 1]],
      meters: [['gen.mw', 'led', 'GENERATOR LOAD', 'MW', 0, 2000, { dec: 0 }], ['grid.ref', 'led', 'GRID SCHEDULE', 'MW', 0, 2000, { dec: 0 }], ['gen.mvar', 'dial', 'REACTIVE', 'MVAr', -800, 1200], ['gen.kv', 'dial', 'GEN VOLTS', 'kV', 0, 30, { lo: 22.8, hi: 25.2 }], ['grid.hz', 'dial', 'GRID FREQUENCY', 'Hz', 49, 51, { lo: 49.95, hi: 50.05 }], ['gen.hz', 'dial', 'FREQUENCY', 'Hz', 45, 55, { lo: 49.9, hi: 50.1 }], ['gen.sync', 'dial', 'SYNCHROSCOPE', '°', -180, 180, { lo: -10, hi: 10 }], ['gen.bk', 'lamp', 'GEN BREAKER CLOSED'], ['gen.temp', 'dial', 'STATOR TEMP', '°C', 0, 150, { lo: 20, hi: 100 }]] },
  ] },
];

// Annunciator tiles: panel -> [id, legend, priority]  (1 = red/trip, 2 = amber)
export const ALARMS = {
  ELEC: [['A_GRID', 'LOSS OF OFFSITE POWER', 1], ...T.map((x) => ['A_ES' + x, `ESF BUS ${x} UNDERVOLTAGE`, 1]), ...L.map((k) => ['A_BUS' + k, `BUS ${k} UNDERVOLTAGE`, 2]), ['A_DG', 'DIESEL TROUBLE', 2], ['A_DC', 'DC BUS LOW VOLTAGE', 1], ['A_IA', 'INSTRUMENT AIR LOW', 2], ['A_MOTOR', 'MOTOR OVERLOAD TRIP', 2]],
  AUX: [['A_CW', 'CIRC WATER FLOW LOW', 2], ['A_CWAIR', 'WATERBOX NOT FULL', 2], ['A_CCWF', 'CCW FLOW LOW', 1], ['A_CCWT', 'CCW TEMP HIGH', 2], ['A_CCWL', 'CCW SURGE TANK LEVEL', 2], ['A_SW', 'SERVICE WATER LOW', 1], ['A_WEAR', 'MAINTENANCE DUE', 2]],
  ECCS: [['A_SI', 'SAFETY INJECTION ACTUATED', 1], ['A_CTP', 'CONTAINMENT PRESSURE HIGH', 1], ['A_CS', 'CONTAINMENT SPRAY ACTUATED', 1], ['A_CTR', 'CONTAINMENT RADIATION HIGH', 1], ['A_H2', 'HYDROGEN HIGH', 1], ['A_RWST', 'CTMT WATER TANK LOW', 1], ['A_VCT', 'VCT LEVEL HIGH / LOW', 2], ['A_LTDT', 'LETDOWN TEMP HIGH', 2], ['A_CHG', 'CHARGING FLOW LOW', 2], ['A_ACC', 'ACCUMULATOR OFF NORMAL', 2], ['A_SUMP', 'CONTAINMENT SUMP HIGH', 2]],
  RCS: [['A_PZPH', 'PZR PRESSURE HIGH', 1], ['A_PZPL', 'PZR PRESSURE LOW', 1], ['A_PZLH', 'PZR LEVEL HIGH', 2], ['A_PZLL', 'PZR LEVEL LOW', 2], ['A_PORV', 'PORV / SAFETY OPEN', 1], ['A_PRT', 'RELIEF TANK OFF NORMAL', 2], ['A_FLOW', 'RCS FLOW LOW', 1], ['A_RCPV', 'RCP VIBRATION HIGH', 2], ['A_SEAL', 'RCP SEAL TEMP HIGH', 1], ['A_SUBC', 'SUBCOOLING LOW', 1], ['A_HTUP', 'HEATUP RATE HIGH', 2], ['A_VLVL', 'VESSEL LEVEL LOW', 1]],
  RX: [['A_TRIP', 'REACTOR TRIP', 1], ['A_SRHI', 'SOURCE RANGE HIGH FLUX', 1], ['A_PRHI', 'POWER RANGE HIGH FLUX', 1], ['A_OTDT', 'OVERTEMP ΔT', 1], ['A_SUR', 'STARTUP RATE HIGH', 2], ['A_TILT', 'QUADRANT POWER TILT', 2], ['A_AO', 'AXIAL OFFSET', 2], ['A_RIL', 'ROD INSERTION LIMIT', 2], ['A_RODDEV', 'ROD DEVIATION / DROP', 2], ['A_TAVG', 'T-AVG T-REF DEVIATION', 2], ['A_FUEL', 'FUEL FAILURE', 1], ['A_CET', 'CORE EXIT TEMP HIGH', 1]],
  SG: [...L.flatMap((k) => [[`A_SG${k}L`, `SG ${k} LEVEL LOW`, 1], [`A_SG${k}H`, `SG ${k} LEVEL HIGH`, 2]]), ['A_SGP', 'SG PRESSURE HIGH', 2], ['A_SLP', 'STEAM LINE PRESS LOW', 1], ['A_SLW', 'WATER IN STEAM LINE', 2], ['A_FWP', 'FEED PUMP TRIP', 2], ['A_AFW', 'AUX FEED ACTUATED', 2], ['A_SGR', 'SG TUBE LEAK RADIATION', 1], ['A_CST', 'CONDENSATE STORAGE LOW', 2]],
  TURB: [['A_TT', 'TURBINE TRIP', 1], ['A_VAC', 'CONDENSER VACUUM LOW', 1], ['A_HWL', 'HOTWELL LEVEL', 2], ['A_TVIB', 'TURBINE VIBRATION', 1], ['A_TOIL', 'LUBE OIL PRESSURE LOW', 1], ['A_TBRG', 'BEARING TEMP HIGH', 1], ['A_OVSP', 'OVERSPEED', 1], ['A_WATER', 'TURBINE WATER INDUCTION', 1], ['A_GEN', 'GENERATOR TRIP', 1], ['A_SCHED', 'OFF GRID SCHEDULE', 2], ['A_CAV', 'PUMP CAVITATION', 2]],
};

export const CONTROLS = {}, METERS = {};
for (const p of PANELS) for (const g of p.groups) {
  for (const [id, type, label, range, def] of g.controls) CONTROLS[id] = { id, type, label, range, def, panel: p.id, group: g.title };
  for (const [tag, style, label, unit = '', min = 0, max = 1, opt = {}] of g.meters) METERS[tag] = { tag, style, label, unit, min, max, ...opt, panel: p.id, group: g.title };
}
export const defaultCtl = () => {
  const c = {};
  for (const k in CONTROLS) { c[k] = CONTROLS[k].def; if (CONTROLS[k].type === 'ma') c[k + '.auto'] = 1; }
  return c;
};
