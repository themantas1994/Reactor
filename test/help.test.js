import test from 'node:test';
import assert from 'node:assert/strict';
import { helpFor } from '../src/ui/help.js';
import { CONTROLS, METERS, ALARMS } from '../src/sim/catalog.js';
import { SCREENS } from '../src/ui/displays.js';
test('everything you can point at has an explanation', () => {
  const miss = [...Object.keys(CONTROLS).map((k) => ['ctl', k]), ...Object.keys(METERS).map((k) => ['meter', k]), ...Object.values(ALARMS).flat().map(([k]) => ['alarm', k]), ...Object.keys(SCREENS).map((k) => ['screen', k])].filter(([a, b]) => !helpFor(a, b)).map((x) => x.join(':'));
  assert.deepEqual(miss, []);
});
