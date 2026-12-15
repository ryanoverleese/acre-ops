import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname, '..');

function loadTs(rel) {
  const filename = path.join(root, rel.endsWith('.ts') ? rel : `${rel}.ts`);
  const source = fs.readFileSync(filename, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText;
  const mod = { exports: {} };
  const run = new Function('exports', 'require', 'module', output);
  run(mod.exports, () => { throw new Error('unexpected import'); }, mod);
  return mod.exports;
}

const wells = loadTs('lib/irrigation-wells.ts');
const {
  NEAR_WELL_FEET,
  QUARTER_MILE_FEET,
  activeIrrigationWells,
  classifyWells,
  distanceToGeometryFeet,
  geometryContains,
  matchWells,
  wellFill,
} = wells;

function outside(registration, distanceFeet, extra = {}) {
  return {
    registration,
    gpm: 1000,
    staticFt: 80,
    pumpingFt: 120,
    year: 1990,
    inside: false,
    distanceFeet,
    ...extra,
  };
}

function inside(registration, extra = {}) {
  return outside(registration, 0, { inside: true, ...extra });
}

const square = {
  type: 'Polygon',
  coordinates: [[
    [-99.30, 40.42],
    [-99.29, 40.42],
    [-99.29, 40.43],
    [-99.30, 40.43],
    [-99.30, 40.42],
  ]],
};

test('60 ft is the near-well distance', () => {
  assert.equal(NEAR_WELL_FEET, 60);
  assert.equal(QUARTER_MILE_FEET, 1320);
});

test('a point inside the boundary is inside, and one north of it is outside', () => {
  assert.equal(geometryContains(square, -99.295, 40.425), true);
  assert.equal(geometryContains(square, -99.295, 40.431), false);
  const feet = distanceToGeometryFeet(square, -99.295, 40.431);
  assert.ok(feet > 300 && feet < 450, String(feet));
});

test('decommissioned copies of a registration are dropped', () => {
  const kept = activeIrrigationWells([
    {
      registration: 'G-047270', status: 'Decommissioned Well', use: 'Irrigation',
      lat: 40.425097, lng: -99.306283, gpm: 1100, staticFt: 144, pumpingFt: 144, year: 1975,
    },
    {
      registration: 'G-047270', status: 'Active Registered Well', use: 'Irrigation',
      lat: 40.430325, lng: -99.308594, gpm: 1800, staticFt: 75, pumpingFt: 115, year: 1992,
    },
    {
      registration: 'G-OLD', status: 'Decommissioned Well', use: 'Irrigation',
      lat: 1, lng: 1, gpm: 1, staticFt: 1, pumpingFt: 1, year: 1960,
    },
  ]);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].registration, 'G-047270');
  assert.equal(kept[0].gpm, 1800);
  assert.equal(kept[0].lat, 40.430325);
});

test('one well inside fills from pump rate and pumping level', () => {
  const match = matchWells([
    inside('G-073050', { gpm: 1200, staticFt: 84, pumpingFt: 127, year: 1990 }),
    outside('G-NEAR', 36),
  ]);
  assert.equal(match.mode, 'fill');
  assert.equal(match.expanded, false);
  assert.equal(match.chosen.registration, 'G-073050');
  assert.deepEqual(wellFill(match.chosen), { flow: '1200', lift: '127', staticNote: null });
  assert.deepEqual(match.near.map((well) => well.registration), ['G-073050']);
  assert.deepEqual(match.more.map((well) => well.registration), ['G-NEAR']);
});

test('missing pumping level fills flow only and labels the static level', () => {
  assert.deepEqual(wellFill({ gpm: 900, staticFt: 34, pumpingFt: null }), {
    flow: '900',
    lift: null,
    staticNote: 'Static 34 ft',
  });
});

test('no wells inside lists those within 60 ft, and More holds the rest of the quarter mile', () => {
  const match = matchWells([
    outside('G-047270', 16.4),
    outside('G-130058', 11 * 3.280839895),
    outside('G-024820', 160.8),
    outside('G-FAR', 2000),
  ]);
  assert.equal(match.mode, 'pick');
  assert.equal(match.chosen, null);
  assert.equal(match.expanded, false);
  assert.deepEqual(match.near.map((well) => well.registration), ['G-047270', 'G-130058']);
  assert.deepEqual(match.more.map((well) => well.registration), ['G-024820']);
});

test('an empty 60 ft list starts on the quarter-mile wells', () => {
  const match = matchWells([
    outside('G-024820', 160),
    outside('G-OTHER', 400),
  ]);
  assert.equal(match.mode, 'pick');
  assert.equal(match.expanded, true);
  assert.deepEqual(match.near, []);
  assert.deepEqual(match.more.map((well) => well.registration), ['G-024820', 'G-OTHER']);
});

test('two or more wells inside are the list, with More for wells outside', () => {
  const match = matchWells([
    inside('G-C'),
    inside('G-A'),
    inside('G-B'),
    outside('G-NEAR', 40),
    outside('G-FARTHER', 160),
  ]);
  assert.equal(match.mode, 'pick');
  assert.equal(match.expanded, false);
  assert.deepEqual(match.near.map((well) => well.registration), ['G-A', 'G-B', 'G-C']);
  assert.deepEqual(match.more.map((well) => well.registration), ['G-NEAR', 'G-FARTHER']);
});

test('classify keeps an interior well and a well a short distance outside', () => {
  const raw = [
    {
      registration: 'IN', status: 'Active Registered Well', use: 'Irrigation',
      lat: 40.425, lng: -99.295, gpm: 1, staticFt: 1, pumpingFt: 1, year: 2000,
    },
    {
      registration: 'OUT', status: 'Active Registered Well', use: 'Irrigation',
      lat: 40.431, lng: -99.295, gpm: 1, staticFt: 1, pumpingFt: 1, year: 2000,
    },
  ];
  const classified = classifyWells(square, raw);
  const interior = classified.find((well) => well.registration === 'IN');
  const exterior = classified.find((well) => well.registration === 'OUT');
  assert.equal(interior.inside, true);
  assert.equal(interior.distanceFeet, 0);
  assert.equal(exterior.inside, false);
  assert.ok(exterior.distanceFeet > 300 && exterior.distanceFeet < 450);
});
