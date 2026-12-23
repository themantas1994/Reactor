# Unit 1: reactor simulator

A realistic pressurized-water-reactor simulator you play from inside a 3D control room, in the browser. Nothing is scripted:
gauges, alarms and accidents all come out of the physics.

- **Fluids:** 56 real volumes and over 130 connections. Every pipe, tank and vessel holds water, steam, air, heat, boron and
  activity. Empty lines have to fill, push out their air and warm up. Pumps cavitate, air-lock and coast down.
- **Core:** 121 assemblies × 12 axial nodes, 33 individual rods, delayed neutrons, xenon and samarium, decay heat, fuel and
  cladding temperatures, zirconium oxidation, hydrogen, melting.
- **Machines:** motors with inertia and inrush, bearings, oil, seals, turbine rotor thermal bow and vibration, generator swing
  equation and synchronising, diesels, batteries, instrument air, condenser vacuum, containment.
- **Grid:** a regional power system with seasons and weather, wind and solar farms, daily and weekly demand, live frequency, special events and a dispatcher who orders output. You are paid for
  power delivered on schedule. Remote dispatch can move the load for you.
- **Upkeep:** pumps, turbine, condenser, steam generators, valves, seals and diesels wear with use, and the wear acts through the
  physics. Repairs cost money and time and take the equipment out of service.
- **Play:** four starting points, guided procedures from cold shutdown to full power and back, emergency procedures,
  26 malfunctions, saves and rewind, up to 240× time.

It is a generic two-loop plant (2000 MW thermal, about 600 MW electric) built for learning and play, not for training or
safety analysis.

## Run it
```
npm install
npm run dev      # serves the game and rebuilds on change
npm run build    # writes one self-contained file, dist/index.html
npm test
```
`npm run ics` regenerates the starting states by operating the plant from standby to full power. Run it after changing the physics.

## Controls
Drag to look, WASD to walk, wheel to zoom, 1-7 for panels, 0 or Esc for the seat, Space to pause, P for procedures, G for grid demand, M for repairs, F for malfunctions.
Click a two-position switch to flip it; on others click the left or right half. Drag knobs up and down.

## Layout
`src/sim` physics (runs headless in Node) · `src/ui` room, screens, sound, menus · `tools` build, autopilot, state generator ·
`docs/DESIGN.md` design and module contracts. Steam tables come from IAPWS-IF97 (`tools/make-steam-table.py`).
