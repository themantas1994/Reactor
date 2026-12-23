# Reactor simulator: design and module contracts

**Goal.** A realistic, single-player, browser-run pressurized-water-reactor simulator played from a first-person 3D control
room. Every quantity on a gauge comes from a physical model; nothing is scripted. An empty pipe fills only as fast as water
gets there, pushes its air out, and warms up. Take the plant from cold shutdown to full power, follow load, handle faults.

**Approach chosen:** browser (Three.js, one self-contained HTML). Rejected: Roblox (cannot be run or tested here, weaker
physics budget). Plain ES modules, no framework, no TypeScript, esbuild bundles. Physics is pure JS and runs headless in Node.

**Plant.** Generic 2-loop PWR: 2000 MWt, ~700 MWe, 15.5 MPa, Tcold 287 / Thot 324 °C, RCS flow ~9000 kg/s, 121 fuel
assemblies, 33 rods, SG 6.3 MPa at full power, 1800 rpm turbine, 60 Hz. SI units throughout (Pa, kg, J, W, m, s; temperatures in °C) inside
modules; tags use the display units in `catalog.js`.

## Shared surface (`src/sim/plant.js`, class `Plant`)
```
sim.ctl    {id: value}      operator control positions, ids in catalog.js   sim.set(id, v) / sim.press(id) (pb)
sim.tags   {tag: number}    everything displayable; catalog meters, `${ctl}.st`, `${ma}.out`
sim.alarms {id: 0 clear | 1 new (fast flash, horn) | 2 acknowledged (steady) | 3 cleared, needs reset (slow flash)}
sim.time   seconds simulated      sim.speed  1|2|5|10|30|60|120|240      sim.log [{t, msg, pri}] newest last
sim.step(dt)   advance dt (<=0.1 s; 0.2 at 240x)     sim.save() -> plain JSON     sim.load(obj)
sim.faults {id: 0|1}   malfunctions, see src/sim/faults.js
sim.net    fluid network   sim.core   sim.elec   sim.turb
```
Extra tags for every fluid node N below: `N.p` MPa abs, `N.t` °C, `N.lvl` % full of liquid, `N.air` 0..1 share of the gas space that is
air, `N.mass` kg water. For every junction J: `j.J` kg/s signed.

### Fluid nodes
Primary: `DC` downcomer+lower plenum, `C1 C2 C3` core thirds bottom to top, `UP` upper plenum, `UH` head, per loop k=1,2: `HLk`
hot leg, `SGAk` tubes up, `SGBk` tubes down, `XLk` crossover, `CLk` cold leg; `PZR`, `PRT` relief tank, `ACC1 ACC2`
accumulators, `RWST`, `CTMT` containment.
CVCS/ECCS: `LDL` letdown line, `VCT`, `CHS` charging suction, `CHD` charging discharge header, `BAT` boric acid tank, `SID`
SI discharge header, `RHS` RHR suction, `RHD` RHR discharge, `CSD` spray riser.
Secondary: `SG1 SG2` shell sides, `SL1 SL2` steam lines, `SH` header, `TC` turbine chest, `MSR` crossover/reheater, `COND`
condenser+hotwell, `CDH` condensate/LP heater train, `FPS` feed pump suction, `FWH` feed header/HP heaters, `FL1 FL2` feed lines, `CST`,
`AF1 AF2` aux feed lines.
Cooling: `CWI` condenser inlet waterbox+tunnel, `CWO` outlet, `CCS` CCW return+surge tank, `CCD` CCW supply, `SWD` service water header.

## Module contracts
**`src/sim/core.js`** `class Core`: `step(dt, inp)`, `save()`, `load(o)`, no other dependencies.
`inp = { Tin °C, flow kg/s (core, >=0), P Pa, Tsat °C, boron ppm, cool:[{T °C, cov 0..1 covered fraction, rho kg/m3 mixture density} x3 bottom->top], dtRods? }`.
Outputs as fields: `Q[3]` W to coolant thirds, `power` (fission fraction of rated), `pth` W (total heat to coolant), `decay` W, `rho` (dk/k total),
`period` s (Infinity when flat; clamp ±999), `sur` dpm, `cps` source-range counts/s, `irAmps`, `quad[4]` excore quadrant power %, `ao` axial offset %,
`tilt`, `fq`, `asm[121]` relative assembly power, `asmXY[121]` [col,row] on the 13x13 grid, `axial[12]`, `tFuelAvg`, `tFuelMax`, `tClad`,
`cet` core exit °C, `xenon` pcm worth, `h2` kg H2 released this step, `failed` 0..1 cladding failed, `melted` 0..1, `rel` activity released to coolant this step (arbitrary Bq-like
units, 1 = whole gap+volatile inventory), `rods[33]` `{bank, asm, pos steps, stuck, dropped}`, `banks {SA,SB,CA,CB,CC,CD}` step positions.
Methods: `moveBank(name, dir, stepsPerSec, dt)`, `moveControl(dir, stepsPerSec, dt)` (CA→CD with 100-step overlap, 228 steps), `trip()` / `latch()`,
`setPoisons('clean'|'equilibrium')`, `settle(powerFrac, inp)` puts neutron, fuel, xenon, decay at steady state.

**`src/sim/elec.js`** `class Elec`: `step(dt, inp)`, save/load. Buses `B1 B2` 6.9 kV, `ESA ESB` 4.16 kV, `DCA DCB` 125 V.
`motor(id, bus, kW, {tStart, jam})` registers; plant then writes `m.cmd` (0|1) and `m.load` (shaft W now demanded); `step` returns
`m.n` (speed fraction, real inertia + torque-speed curve + voltage dip), `m.amps`, `m.temp` winding °C, `m.brg` bearing °C, `m.vib` µm, `m.trip` (overload/undervoltage latch, reset by cmd 0).
`inp = { offsite 0|1, bk:{SUT1,SUT2,UAT1,UAT2,ESA,ESB: 0|1 demand; DGA,DGB: 0 trip|1 auto|2 close}, dgCmd:{A,B: 0 stop|1 auto|2 start}, dgSI 0|1 (auto start),
dgFail:{A,B}, dgCool:{A,B} 0..1 service water cooling, genOnline 0|1, genKV, chgr:{A,B} }`.
Fields: `V{bus}` per-unit, `f{bus}` Hz, `P{bus}` W, `dc{A,B}` volts, `dg{A,B}` `{rpm, mw, volts, temp, oilp, airp (start air), bk, fault}`, `bkst{...}`, `totalLoad` W.
**`src/sim/turbine.js`** `class Turbine`: rotor, bearings, lube oil, EHC governor, generator, sync. `step(dt, inp)`, save/load.
`inp = { pShaft W steam work now, Psteam Pa, Tsteam °C (chest), Pexh Pa, wet 0..1 water at the inlet, oilAC, oilDC, ehc, tgear (motor speeds 0..1), coolT °C, latch, trip, spdTarget rpm,
acc 0|1|2, loadTarget MW, loadRate MW/min, exc 0|1, gvolt %, sync 0|1, bkClose, bkTrip, gridUp 0|1, gridHz }`.
Fields: `rpm, gv` 0..1 governor valve, `sv` 0..1 stop valve, `latched, tripCause, vib, brgT, oilP, ecc, tRotor, tCase, diffx, mw, mvar, kv, hz, angle` (synchroscope deg), `bk` 0|1, `statorT, damaged`.

**UI** (`src/ui/`): `room.js` 3D room built from PANELS/ALARMS; `displays.js` canvas screens; `audio.js` WebAudio; `hud.js` menus, binder; `main.js` wiring. `worker.js` runs the plant in its own thread; `threaded.js` is the page's copy of it, refreshed about 20 times a second. Menus change a plant only through `sim.act()` (`src/sim/actions.js`), so changes reach the thread. `?onethread` turns it off.
`displays.js` exports `SCREENS = { id: {title, w, h, draw(ctx, sim, t)} }`; ids: `primary` (RCS+CVCS+ECCS piping mimic with live fill, colour=temperature),
`secondary` (steam/feed/condenser mimic), `cooling`, `core` (assembly power map + axial + rods), `rodpos`, `trends`, `nis`, `elec` one-line, `pzr`, `safety` (critical safety functions), `turbine`, `log`.
