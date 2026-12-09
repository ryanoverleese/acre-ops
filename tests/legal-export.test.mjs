import test from 'node:test';
import assert from 'node:assert/strict';
import { esriRingsToGeoJSON, ringIsClockwise } from '../scripts/plss-geo.mjs';

function loadTs(rel) {
  return import('node:fs').then(async (fs) => {
    const ts = await import('typescript');
    const path = await import('node:path');
    const { pathToFileURL } = await import('node:url');
    const filename = path.join(import.meta.dirname, '..', rel);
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
    run(mod.exports, (id) => {
      if (id !== 'node:url') throw new Error(id);
      return { pathToFileURL };
    }, mod);
    return mod.exports;
  });
}

const square = [[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]];
const hole = [[0.2, 0.2], [0.4, 0.2], [0.4, 0.4], [0.2, 0.4], [0.2, 0.2]];

test('clockwise esri rings become a polygon and a hole stays inside it', () => {
  assert.equal(ringIsClockwise(square), true);
  assert.equal(ringIsClockwise(hole), false);
  const geometry = esriRingsToGeoJSON([square, hole]);
  assert.equal(geometry.type, 'Polygon');
  assert.equal(geometry.coordinates.length, 2);
});

test('two exteriors become a multipolygon', () => {
  const east = [[2, 0], [2, 1], [3, 1], [3, 0], [2, 0]];
  const geometry = esriRingsToGeoJSON([square, east]);
  assert.equal(geometry.type, 'MultiPolygon');
  assert.equal(geometry.coordinates.length, 2);
});

test('boundary downloads use field names and omit numeric ids and allocation', async () => {
  const { legalGeoJSON, legalKml, legalDownloadName } = await loadTs('lib/legal-export.ts');
  const { formatAllocation, parseAllocationInches } = await loadTs('lib/allocation.ts');
  const fields = [{
    name: "Paul's 80",
    legal: 'Sec 6, T5N, R16W, 6th PM',
    acres: 75.78,
    latitude: 40.43595,
    longitude: -99.17474,
    geometry: { type: 'Polygon', coordinates: [square] },
  }];
  const geo = JSON.parse(legalGeoJSON(fields));
  assert.equal(geo.features.length, 1);
  assert.equal(geo.features[0].properties.name, "Paul's 80");
  assert.equal(geo.features[0].id, undefined);
  assert.equal(geo.features[0].properties.id, undefined);
  assert.equal(geo.features[0].properties.allocation_in_per_year, undefined);
  assert.equal(JSON.stringify(geo).includes('allocation'), false);
  const kml = legalKml('North Farm', fields);
  assert.match(kml, /Paul&#39;s 80|Paul&apos;s 80|Paul&#x27;s 80|Paul's 80/);
  assert.match(kml, /Sec 6, T5N, R16W, 6th PM/);
  assert.doesNotMatch(kml, /"id"|<id>|allocation|in\/yr/);
  assert.equal(legalDownloadName('North Farm', 'kml'), 'North-Farm-boundaries.kml');
  assert.equal(formatAllocation(null), '—');
  assert.equal(formatAllocation(12.5), '12.5 in/yr');
  assert.equal(formatAllocation(8), '8 in/yr');
  assert.equal(parseAllocationInches(''), null);
  assert.equal(parseAllocationInches('10.25'), 10.25);
  assert.throws(() => parseAllocationInches(-1));
});

test('report map frames a wide field on the boundary, not a square section', async () => {
  const { layoutBoundaryFrame, BOUNDARY_FRAME_PAD } = await loadTs('lib/field-thumb.ts');
  const ring = [[-100, 40], [-99.96, 40], [-99.96, 40.008], [-100, 40.008], [-100, 40]];
  const frame = layoutBoundaryFrame([ring], 640);
  assert.ok(frame);
  assert.ok(frame.width / frame.height > 2, 'wide boundary stays wide');
  const nums = frame.path.match(/-?\d+(?:\.\d+)?/g).map(Number);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < nums.length; i += 2) {
    minX = Math.min(minX, nums[i]);
    maxX = Math.max(maxX, nums[i]);
    minY = Math.min(minY, nums[i + 1]);
    maxY = Math.max(maxY, nums[i + 1]);
  }
  const insetX = minX / frame.width;
  const usedW = (maxX - minX) / frame.width;
  const usedH = (maxY - minY) / frame.height;
  assert.ok(insetX > BOUNDARY_FRAME_PAD * 0.5 && insetX < BOUNDARY_FRAME_PAD * 2);
  assert.ok(usedW > 0.8 && usedW < 0.94);
  assert.ok(usedH > 0.8 && usedH < 0.94);
});
