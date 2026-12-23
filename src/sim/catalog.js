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

export const PANELS = [
  { id: 'ELEC', title: 'ELECTRICAL', groups: [
    { title: 'SWITCHYARD & TRANSFORMERS', controls: [sw('BK_SUT1', 'BUS 1 STARTUP XFMR', TC, 1), sw('BK_SUT2', 'BUS 2 STARTUP XFMR', TC, 1), sw('BK_UAT1', 'BUS 1 UNIT AUX XFMR', TC), sw('BK_UAT2', 'BUS 2 UNIT AUX XFMR', TC), sw('BK_ESA', 'ESF BUS A OFFSITE', TC, 1), sw('BK_ESB', 'ESF BUS B OFFSITE', TC, 1)],
      meters: [['grid.kv', 'dial', 'GRID', 'kV', 0, 400, { lo: 330, hi: 360 }], ['bus1.kv', 'dial', 'BUS 1', 'kV', 0, 8, { lo: 6.5, hi: 7.3 }], ['bus2.kv', 'dial', 'BUS 2', 'kV', 0, 8, { lo: 6.5, hi: 7.3 }], ['esa.kv', 'dial', 'ESF BUS A', 'kV', 0, 5, { lo: 3.9, hi: 4.4 }], ['esb.kv', 'dial', 'ESF BUS B', 'kV', 0, 5, { lo: 3.9, hi: 4.4 }]] },
    { title: 'EMERGENCY DIESELS', controls: [pump('DGA', 'DIESEL A', 1), pump('DGB', 'DIESEL B', 1), sw('BK_DGA', 'DG A BREAKER', ['TRIP', 'AUTO', 'CLOSE'], 1), sw('BK_DGB', 'DG B BREAKER', ['TRIP', 'AUTO', 'CLOSE'], 1)],
      meters: [['dga.rpm', 'dial', 'DG A SPEED', 'rpm', 0, 1200, { lo: 880, hi: 920 }], ['dgb.rpm', 'dial', 'DG B SPEED', 'rpm', 0, 1200, { lo: 880, hi: 920 }], ['dga.mw', 'dial', 'DG A LOAD', 'MW', 0, 8], ['dgb.mw', 'dial', 'DG B LOAD', 'MW', 0, 8]] },
    { title: 'DC & INSTRUMENT AIR', controls: [sw('CHGR_A', 'BATTERY CHARGER A', OO, 1), sw('CHGR_B', 'BATTERY CHARGER B', OO, 1), pump('IAC1', 'AIR COMPRESSOR 1', 1), pump('IAC2', 'AIR COMPRESSOR 2', 1), pump('IAC3', 'AIR COMPRESSOR 3', 1)],
      meters: [['dca.v', 'dial', 'DC BUS A', 'V', 0, 150, { lo: 120, hi: 140 }], ['dcb.v', 'dial', 'DC BUS B', 'V', 0, 150, { lo: 120, hi: 140 }], ['ia.p', 'dial', 'INSTRUMENT AIR', 'bar', 0, 10, { lo: 6, hi: 8 }]] },
  ] },
  { id: 'AUX', title: 'COOLING WATER', groups: [
    { title: 'CIRCULATING WATER', controls: [pump('CWP1', 'CIRC PUMP 1'), pump('CWP2', 'CIRC PUMP 2'), sw('CW_VENT', 'WATERBOX VENT', CO, 0)],
      meters: [['cw.flow', 'v', 'CIRC FLOW', 'kg/s', 0, 40000], ['CWI.lvl', 'v', 'WATERBOX FILL', '%', 0, 100], ['cw.dt', 'v', 'COND ΔT', '°C', 0, 20], ['sea.t', 'v', 'SEA TEMP', '°C', 0, 30]] },
    { title: 'SERVICE & COMPONENT COOLING', controls: [pump('SWP1', 'SERVICE WATER 1', 1), pump('SWP2', 'SERVICE WATER 2', 1), pump('CCP1', 'CCW PUMP 1', 1), pump('CCP2', 'CCW PUMP 2', 1), sw('CCW_MU', 'CCW SURGE MAKEUP', CAO, 1)],
      meters: [['sw.flow', 'v', 'SERVICE FLOW', 'kg/s', 0, 2000], ['ccw.flow', 'v', 'CCW FLOW', 'kg/s', 0, 1000], ['ccw.t', 'v', 'CCW SUPPLY', '°C', 0, 80, { lo: 15, hi: 40 }], ['ccw.lvl', 'v', 'SURGE TANK', '%', 0, 100, { lo: 40, hi: 60 }]] },
  ] },
  { id: 'ECCS', title: 'SAFEGUARDS & CVCS', groups: [
    { title: 'CHARGING & LETDOWN', controls: [pump('CHP1', 'CHARGING PUMP 1', 1), pump('CHP2', 'CHARGING PUMP 2', 1), ma('CHG_FCV', 'CHARGING FLOW', 40), sw('LTDN_ISO', 'LETDOWN ISOLATION', CO, 1), sw('LTDN_ORF', 'LETDOWN ORIFICE', ['LOW', 'MED', 'HIGH'], 1), sw('SEAL_INJ', 'RCP SEAL INJECTION', CO, 1), sw('LTDN_DIV', 'LETDOWN DIVERT', ['VCT', 'HOLDUP'], 0)],
      meters: [['chg.flow', 'v', 'CHARGING', 'kg/s', 0, 15], ['ltdn.flow', 'v', 'LETDOWN', 'kg/s', 0, 15], ['ltdn.t', 'v', 'LETDOWN TEMP', '°C', 0, 150, { hi: 60, lo: 20 }], ['VCT.lvl', 'v', 'VCT LEVEL', '%', 0, 100, { lo: 30, hi: 70 }], ['seal.flow', 'v', 'SEAL INJ', 'kg/s', 0, 4]] },
    { title: 'REACTOR MAKEUP / BORON', controls: [sw('MU_MODE', 'MAKEUP MODE', ['OFF', 'AUTO', 'DILUTE', 'BORATE'], 1), knob('MU_RATE', 'MAKEUP RATE', 0, 10, 'kg/s', 4), sw('EMER_BOR', 'EMERGENCY BORATE', CO)],
      meters: [['boron', 'led', 'RCS BORON', 'ppm', 0, 4000, { dec: 0 }], ['mu.flow', 'v', 'MAKEUP FLOW', 'kg/s', 0, 15], ['mu.total', 'led', 'BATCH TOTAL', 'kg', 0, 99999, { dec: 0 }], ['BAT.lvl', 'v', 'BORIC ACID TK', '%', 0, 100]] },
    { title: 'RESIDUAL HEAT REMOVAL', controls: [pump('RHR1', 'RHR PUMP 1', 1), pump('RHR2', 'RHR PUMP 2', 1), sw('RHR_SRC', 'RHR SUCTION', ['RWST', 'HOT LEG', 'SUMP'], 0), knob('RHR_HX', 'HX FLOW', 0, 100, '%', 50)],
      meters: [['rhr.flow', 'v', 'RHR FLOW', 'kg/s', 0, 500], ['rhr.tout', 'v', 'RHR HX OUT', '°C', 0, 200], ['RWST.lvl', 'v', 'RWST LEVEL', '%', 0, 100, { lo: 90, hi: 100 }]] },
    { title: 'SAFETY INJECTION', controls: [pb('SI_ACT', 'SI ACTUATE'), pb('SI_RESET', 'SI RESET'), pb('SI_BLOCK', 'SI BLOCK'), pump('SIP1', 'SI PUMP 1', 1), pump('SIP2', 'SI PUMP 2', 1), sw('ACC_ISO', 'ACCUMULATOR ISOL', CO, 1)],
      meters: [['si.flow', 'v', 'SI FLOW', 'kg/s', 0, 150], ['ACC1.lvl', 'v', 'ACCUM 1', '%', 0, 100], ['ACC1.p', 'v', 'ACCUM 1', 'MPa', 0, 6, { lo: 4, hi: 5 }], ['ACC2.lvl', 'v', 'ACCUM 2', '%', 0, 100]] },
    { title: 'CONTAINMENT', controls: [pb('CS_ACT', 'SPRAY ACTUATE'), pb('CI_RESET', 'CTMT ISOL RESET'), pump('CSP1', 'SPRAY PUMP 1', 1), pump('CSP2', 'SPRAY PUMP 2', 1), sw('CTFAN', 'FAN COOLERS', ['OFF', 'AUTO', 'ON'], 1), sw('H2REC', 'H2 RECOMBINER', OO)],
      meters: [['ctmt.p', 'v', 'CTMT PRESS', 'kPa g', -10, 500, { lo: -5, hi: 10 }], ['ctmt.t', 'v', 'CTMT TEMP', '°C', 0, 180, { lo: 20, hi: 50 }], ['ctmt.sump', 'v', 'SUMP LEVEL', 'm', 0, 5], ['ctmt.rad', 'v', 'CTMT RADIATION', 'mSv/h', 0.001, 1e6, { log: 1 }], ['ctmt.h2', 'v', 'HYDROGEN', '%', 0, 10]] },
  ] },
  { id: 'RCS', title: 'REACTOR COOLANT', groups: [
    { title: 'PRESSURIZER', controls: [ma('PZR_HTR', 'PROP HEATERS', 0), sw('PZR_BU', 'BACKUP HEATERS', ['OFF', 'AUTO', 'ON'], 1), ma('PZR_SPR', 'SPRAY VALVE', 0), sw('PORV1', 'PRESSURIZER PORV 1', CAO, 1), sw('PORV2', 'PRESSURIZER PORV 2', CAO, 1), sw('PBLK1', 'PORV BLOCK 1', CO, 1), sw('PBLK2', 'PORV BLOCK 2', CO, 1), sw('RV_VENT', 'REACTOR HEAD VENT', CO), knob('PZR_SP', 'PRESSURE SETPOINT', 1, 16, 'MPa', 15.5)],
      meters: [['pzr.p', 'v', 'PZR PRESSURE', 'MPa', 0, 20, { lo: 15.3, hi: 15.7 }], ['pzr.lvl', 'v', 'PZR LEVEL', '%', 0, 100, { lo: 20, hi: 65 }], ['pzr.t', 'v', 'PZR LIQUID', '°C', 0, 400], ['surge.flow', 'v', 'SURGE FLOW', 'kg/s', -50, 50], ['PRT.lvl', 'v', 'RELIEF TANK', '%', 0, 100, { lo: 60, hi: 80 }], ['PRT.p', 'v', 'RELIEF TK PRESS', 'kPa g', 0, 800]] },
    { title: 'COOLANT PUMPS', controls: [pump('RCPOL1', 'RCP 1 OIL LIFT', 0), pump('RCPOL2', 'RCP 2 OIL LIFT', 0), sw('RCP1', 'COOLANT PUMP 1', SAS, 0), sw('RCP2', 'COOLANT PUMP 2', SAS, 0)],
      meters: [['loop1.flow', 'h', 'LOOP 1 FLOW', 'kg/s', 0, 6000], ['loop2.flow', 'h', 'LOOP 2 FLOW', 'kg/s', 0, 6000], ['RCP1.amps', 'dial', 'RCP 1', 'A', 0, 2000], ['RCP2.amps', 'dial', 'RCP 2', 'A', 0, 2000], ['RCP1.vib', 'dial', 'RCP 1 VIB', 'µm', 0, 500, { lo: 0, hi: 180 }], ['RCP2.vib', 'dial', 'RCP 2 VIB', 'µm', 0, 500, { lo: 0, hi: 180 }], ['RCP1.sealt', 'dial', 'SEAL 1 TEMP', '°C', 0, 300, { lo: 20, hi: 80 }], ['RCP2.sealt', 'dial', 'SEAL 2 TEMP', '°C', 0, 300, { lo: 20, hi: 80 }]] },
    { title: 'LOOP TEMPERATURES', controls: [],
      meters: [['th1', 'h', 'T HOT 1', '°C', 0, 400], ['tc1', 'h', 'T COLD 1', '°C', 0, 400], ['th2', 'h', 'T HOT 2', '°C', 0, 400], ['tc2', 'h', 'T COLD 2', '°C', 0, 400], ['tavg', 'led', 'T AVERAGE', '°C', 0, 400, { dec: 1 }], ['subcool', 'led', 'SUBCOOLING', '°C', -50, 200, { dec: 1 }], ['heatrate', 'dial', 'HEATUP RATE', '°C/h', -100, 100, { lo: -28, hi: 28 }], ['rv.lvl', 'v', 'VESSEL LEVEL', '%', 0, 100, { lo: 99, hi: 100 }]] },
  ] },
  { id: 'RX', title: 'REACTOR', groups: [
    { title: 'REACTOR TRIP', controls: [pb('RX_TRIP', 'REACTOR TRIP'), pb('RX_RESET', 'TRIP BKR RESET'), pb('ALM_ACK', 'ALARM ACK'), pb('ALM_SIL', 'ALARM SILENCE'), pb('ALM_RESET', 'ALARM RESET')],
      meters: [['rtb', 'lamp', 'TRIP BREAKERS CLOSED'], ['rps.trip', 'lamp', 'REACTOR TRIPPED'], ['p6', 'lamp', 'P-6'], ['p7', 'lamp', 'P-7'], ['p10', 'lamp', 'P-10'], ['p11', 'lamp', 'P-11'], ['si.on', 'lamp', 'SAFETY INJECTION']] },
    { title: 'ROD CONTROL', controls: [sw('ROD_SEL', 'BANK SELECT', ['SA', 'SB', 'CA', 'CB', 'CC', 'CD', 'MANUAL', 'AUTO'], 0), ['ROD_MOVE', 'spring', 'ROD MOTION', ['IN', 'HOLD', 'OUT'], 1]],
      meters: [['bank.SA', 'led', 'SHUTDOWN A', 'steps', 0, 228, { dec: 0 }], ['bank.SB', 'led', 'SHUTDOWN B', 'steps', 0, 228, { dec: 0 }], ['bank.CA', 'led', 'CONTROL A', 'steps', 0, 228, { dec: 0 }], ['bank.CB', 'led', 'CONTROL B', 'steps', 0, 228, { dec: 0 }], ['bank.CC', 'led', 'CONTROL C', 'steps', 0, 228, { dec: 0 }], ['bank.CD', 'led', 'CONTROL D', 'steps', 0, 228, { dec: 0 }]] },
    { title: 'NUCLEAR INSTRUMENTS', controls: [pb('SR_BLOCK', 'BLOCK SOURCE RANGE'), pb('IR_BLOCK', 'BLOCK INTERM RANGE'), pb('PRL_BLOCK', 'BLOCK LOW PWR TRIP')],
      meters: [['nis.sr', 'v', 'SOURCE RANGE', 'cps', 1, 1e6, { log: 1 }], ['nis.ir', 'v', 'INTERM RANGE', 'A', 1e-11, 1e-3, { log: 1 }], ['nis.pr', 'led', 'POWER RANGE', '%', 0, 125, { dec: 1 }], ['nis.sur', 'dial', 'STARTUP RATE', 'dpm', -1, 5, { lo: -0.5, hi: 1 }], ['period', 'led', 'REACTOR PERIOD', 's', -999, 999, { dec: 0 }], ['pwr.th', 'led', 'THERMAL POWER', 'MW', 0, 2500, { dec: 0 }], ['axial.offset', 'dial', 'AXIAL OFFSET', '%', -50, 50, { lo: -10, hi: 10 }], ['reactivity', 'dial', 'REACTIVITY', 'pcm', -500, 500]] },
  ] },
  { id: 'SG', title: 'STEAM & FEEDWATER', groups: [
    { title: 'STEAM GENERATORS', controls: [ma('FCV1', 'FEED REG VALVE 1'), ma('FCV2', 'FEED REG VALVE 2'), ma('FBV1', 'FEED BYPASS 1'), ma('FBV2', 'FEED BYPASS 2'), sw('FWIV1', 'FEED ISOLATION 1', CO), sw('FWIV2', 'FEED ISOLATION 2', CO), sw('BLDN1', 'BLOWDOWN 1', CO), sw('BLDN2', 'BLOWDOWN 2', CO)],
      meters: [['sg1.lvl', 'v', 'SG 1 LEVEL NR', '%', 0, 100, { lo: 40, hi: 60 }], ['sg2.lvl', 'v', 'SG 2 LEVEL NR', '%', 0, 100, { lo: 40, hi: 60 }], ['sg1.p', 'v', 'SG 1 PRESS', 'MPa', 0, 9], ['sg2.p', 'v', 'SG 2 PRESS', 'MPa', 0, 9], ['fw1.flow', 'v', 'FEED FLOW 1', 'kg/s', 0, 700], ['fw2.flow', 'v', 'FEED FLOW 2', 'kg/s', 0, 700], ['ms1.flow', 'v', 'STEAM FLOW 1', 'kg/s', 0, 700], ['ms2.flow', 'v', 'STEAM FLOW 2', 'kg/s', 0, 700]] },
    { title: 'MAIN STEAM', controls: [sw('MSIV1', 'MSIV 1', CO), sw('MSIV2', 'MSIV 2', CO), sw('MSBV1', 'MSIV BYPASS 1', CO), sw('MSBV2', 'MSIV BYPASS 2', CO), sw('SL_DRN', 'STEAM LINE DRAINS', CO), ma('ARV1', 'ATMOS RELIEF 1'), ma('ARV2', 'ATMOS RELIEF 2'), knob('ARV_SP', 'RELIEF SETPOINT', 0.1, 8, 'MPa', 7.35), sw('DUMP_MODE', 'STEAM DUMP MODE', ['OFF', 'T-AVG', 'PRESS'], 0), knob('DUMP_SP', 'DUMP SETPOINT', 0.1, 8, 'MPa', 7.3)],
      meters: [['SH.p', 'v', 'STEAM HEADER', 'MPa', 0, 9], ['SH.t', 'v', 'HEADER TEMP', '°C', 0, 350], ['dump.pos', 'v', 'STEAM DUMP', '%', 0, 100]] },
    { title: 'FEED & AUXILIARY FEED', controls: [pump('MFP1', 'MAIN FEED PUMP 1'), pump('MFP2', 'MAIN FEED PUMP 2'), pump('AFP1', 'AUX FEED PUMP 1', 1), pump('AFP2', 'AUX FEED PUMP 2', 1), pump('AFPT', 'TURBINE AUX FEED', 1), knob('AFV1', 'AUX FEED VALVE 1', 0, 100, '%', 100), knob('AFV2', 'AUX FEED VALVE 2', 0, 100, '%', 100), sw('FW_HTR', 'FEED HEATERS', ['OUT', 'IN'], 1)],
      meters: [['fwh.p', 'v', 'FEED HEADER', 'MPa', 0, 12], ['fw.t', 'v', 'FEED TEMP', '°C', 0, 250], ['af1.flow', 'v', 'AUX FEED 1', 'kg/s', 0, 60], ['af2.flow', 'v', 'AUX FEED 2', 'kg/s', 0, 60], ['CST.lvl', 'v', 'COND STORAGE', '%', 0, 100]] },
  ] },
  { id: 'TURB', title: 'TURBINE & CONDENSER', groups: [
    { title: 'CONDENSATE & VACUUM', controls: [pump('CDP1', 'CONDENSATE PUMP 1'), pump('CDP2', 'CONDENSATE PUMP 2'), sw('HW_MU', 'HOTWELL MAKEUP', CAO, 1), pump('VACP', 'VACUUM PUMPS'), sw('GLAND', 'GLAND SEAL STEAM', OO), sw('VACBRK', 'VACUUM BREAKER', CO, 1)],
      meters: [['cond.p', 'v', 'COND PRESSURE', 'kPa a', 0, 110, { lo: 3, hi: 12 }], ['cond.lvl', 'v', 'HOTWELL LEVEL', '%', 0, 100, { lo: 40, hi: 60 }], ['cd.flow', 'v', 'CONDENSATE', 'kg/s', 0, 1300]] },
    { title: 'TURBINE CONTROL', controls: [pump('TLOP', 'LUBE OIL PUMP'), pump('TLOE', 'EMERG OIL PUMP DC', 1), pump('EHC', 'HYDRAULIC PUMP'), pump('TGR', 'TURNING GEAR'), pb('T_LATCH', 'TURBINE LATCH'), pb('T_TRIP', 'TURBINE TRIP'), knob('T_SPD', 'SPEED TARGET', 0, 1850, 'rpm', 0), sw('T_ACC', 'ACCELERATION', ['SLOW', 'MEDIUM', 'FAST'], 1), knob('T_LOAD', 'LOAD TARGET', 0, 750, 'MW', 0), knob('T_RATE', 'LOAD RATE', 1, 50, 'MW/min', 10), sw('T_DISP', 'LOAD DISPATCH', ['LOCAL', 'REMOTE'])],
      meters: [['turb.rpm', 'led', 'TURBINE SPEED', 'rpm', 0, 2200, { dec: 0 }], ['turb.gv', 'v', 'GOVERNOR VALVES', '%', 0, 100], ['turb.vib', 'v', 'VIBRATION', 'µm', 0, 350, { lo: 0, hi: 125 }], ['turb.brgt', 'v', 'BEARING TEMP', '°C', 0, 150, { lo: 30, hi: 95 }], ['turb.oilp', 'v', 'LUBE OIL', 'bar', 0, 4, { lo: 1, hi: 2.5 }], ['turb.ecc', 'v', 'ECCENTRICITY', 'µm', 0, 200, { lo: 0, hi: 50 }], ['turb.diffx', 'v', 'ROTOR-CASING ΔT', '°C', -100, 150, { lo: -50, hi: 70 }]] },
    { title: 'GENERATOR', controls: [sw('EXC', 'EXCITATION', OO), knob('GEN_V', 'VOLTAGE ADJUST', 90, 110, '%', 100), sw('SYNC', 'SYNCHROSCOPE', OO), ['GEN_BK', 'spring', 'GENERATOR BREAKER', ['TRIP', 'NORMAL', 'CLOSE'], 1]],
      meters: [['gen.mw', 'led', 'GENERATOR LOAD', 'MW', 0, 800, { dec: 0 }], ['grid.ref', 'led', 'GRID SCHEDULE', 'MW', 0, 800, { dec: 0 }], ['gen.mvar', 'dial', 'REACTIVE', 'MVAr', -300, 500], ['gen.kv', 'dial', 'GEN VOLTS', 'kV', 0, 26, { lo: 20.9, hi: 23.1 }], ['grid.hz', 'dial', 'GRID FREQUENCY', 'Hz', 59, 61, { lo: 59.95, hi: 60.05 }], ['gen.hz', 'dial', 'FREQUENCY', 'Hz', 55, 65, { lo: 59.9, hi: 60.1 }], ['gen.sync', 'dial', 'SYNCHROSCOPE', '°', -180, 180, { lo: -10, hi: 10 }], ['gen.bk', 'lamp', 'GEN BREAKER CLOSED'], ['gen.temp', 'dial', 'STATOR TEMP', '°C', 0, 150, { lo: 20, hi: 100 }]] },
  ] },
];

// Annunciator tiles: panel -> [id, legend, priority]  (1 = red/trip, 2 = amber)
export const ALARMS = {
  ELEC: [['A_GRID', 'LOSS OF OFFSITE POWER', 1], ['A_ESA', 'ESF BUS A UNDERVOLTAGE', 1], ['A_ESB', 'ESF BUS B UNDERVOLTAGE', 1], ['A_BUS1', 'BUS 1 UNDERVOLTAGE', 2], ['A_BUS2', 'BUS 2 UNDERVOLTAGE', 2], ['A_DG', 'DIESEL TROUBLE', 2], ['A_DC', 'DC BUS LOW VOLTAGE', 1], ['A_IA', 'INSTRUMENT AIR LOW', 2], ['A_MOTOR', 'MOTOR OVERLOAD TRIP', 2]],
  AUX: [['A_CW', 'CIRC WATER FLOW LOW', 2], ['A_CWAIR', 'WATERBOX NOT FULL', 2], ['A_CCWF', 'CCW FLOW LOW', 1], ['A_CCWT', 'CCW TEMP HIGH', 2], ['A_CCWL', 'CCW SURGE TANK LEVEL', 2], ['A_SW', 'SERVICE WATER LOW', 1], ['A_WEAR', 'MAINTENANCE DUE', 2]],
  ECCS: [['A_SI', 'SAFETY INJECTION ACTUATED', 1], ['A_CTP', 'CONTAINMENT PRESSURE HIGH', 1], ['A_CS', 'CONTAINMENT SPRAY ACTUATED', 1], ['A_CTR', 'CONTAINMENT RADIATION HIGH', 1], ['A_H2', 'HYDROGEN HIGH', 1], ['A_RWST', 'RWST LEVEL LOW', 1], ['A_VCT', 'VCT LEVEL HIGH / LOW', 2], ['A_LTDT', 'LETDOWN TEMP HIGH', 2], ['A_CHG', 'CHARGING FLOW LOW', 2], ['A_ACC', 'ACCUMULATOR OFF NORMAL', 2], ['A_SUMP', 'CONTAINMENT SUMP HIGH', 2]],
  RCS: [['A_PZPH', 'PZR PRESSURE HIGH', 1], ['A_PZPL', 'PZR PRESSURE LOW', 1], ['A_PZLH', 'PZR LEVEL HIGH', 2], ['A_PZLL', 'PZR LEVEL LOW', 2], ['A_PORV', 'PORV / SAFETY OPEN', 1], ['A_PRT', 'RELIEF TANK OFF NORMAL', 2], ['A_FLOW', 'RCS FLOW LOW', 1], ['A_RCPV', 'RCP VIBRATION HIGH', 2], ['A_SEAL', 'RCP SEAL TEMP HIGH', 1], ['A_SUBC', 'SUBCOOLING LOW', 1], ['A_HTUP', 'HEATUP RATE HIGH', 2], ['A_VLVL', 'VESSEL LEVEL LOW', 1]],
  RX: [['A_TRIP', 'REACTOR TRIP', 1], ['A_SRHI', 'SOURCE RANGE HIGH FLUX', 1], ['A_PRHI', 'POWER RANGE HIGH FLUX', 1], ['A_OTDT', 'OVERTEMP ΔT', 1], ['A_SUR', 'STARTUP RATE HIGH', 2], ['A_TILT', 'QUADRANT POWER TILT', 2], ['A_AO', 'AXIAL OFFSET', 2], ['A_RIL', 'ROD INSERTION LIMIT', 2], ['A_RODDEV', 'ROD DEVIATION / DROP', 2], ['A_TAVG', 'T-AVG T-REF DEVIATION', 2], ['A_FUEL', 'FUEL FAILURE', 1], ['A_CET', 'CORE EXIT TEMP HIGH', 1]],
  SG: [['A_SG1L', 'SG 1 LEVEL LOW', 1], ['A_SG1H', 'SG 1 LEVEL HIGH', 2], ['A_SG2L', 'SG 2 LEVEL LOW', 1], ['A_SG2H', 'SG 2 LEVEL HIGH', 2], ['A_SGP', 'SG PRESSURE HIGH', 2], ['A_SLP', 'STEAM LINE PRESS LOW', 1], ['A_SLW', 'WATER IN STEAM LINE', 2], ['A_FWP', 'FEED PUMP TRIP', 2], ['A_AFW', 'AUX FEED ACTUATED', 2], ['A_SGR', 'SG TUBE LEAK RADIATION', 1], ['A_CST', 'CONDENSATE STORAGE LOW', 2]],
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
