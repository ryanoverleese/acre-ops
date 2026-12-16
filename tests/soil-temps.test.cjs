const test = require('node:test');
const assert = require('node:assert/strict');
const soil = require('./supabase/harness.cjs').load('lib/soil-temps.ts');

test('moisture and temperature stops match soiltemps', () => {
  assert.equal(soil.waterColor(18), 'rgb(224,162,59)');
  assert.equal(soil.waterColor(23), 'rgb(218,214,205)');
  assert.equal(soil.waterColor(27), 'rgb(243,241,236)');
  assert.equal(soil.waterColor(29), 'rgb(243,241,236)');
  assert.equal(soil.waterColor(31), 'rgb(243,241,236)');
  assert.equal(soil.waterColor(37), 'rgb(76,147,201)');
  assert.equal(soil.waterColor(44), 'rgb(59,79,210)');
  assert.equal(soil.waterColor(52), 'rgb(30,42,122)');
  assert.equal(soil.waterColor(10), 'rgb(224,162,59)');
  assert.equal(soil.waterColor(90), 'rgb(30,42,122)');
  assert.equal(soil.blockColor(20), 'rgb(13,43,87)');
  assert.equal(soil.blockColor(32), 'rgb(42,95,158)');
  assert.equal(soil.blockColor(42.2), 'rgb(127,169,209)');
  assert.equal(soil.blockColor(50), 'rgb(230,226,214)');
  assert.equal(soil.blockColor(80), 'rgb(160,31,31)');
  assert.equal(soil.blockColor(10), 'rgb(13,43,87)');
});

test('a 2.5 point rise on the 2 inch sensor marks one 6-hour block', () => {
  const start = Date.parse('2026-11-24T18:30:00Z');
  const points = [];
  for (let i = 0; i < 8; i++) {
    points.push({
      t: new Date(start + i * 30 * 60 * 1000).toISOString(),
      w: [i >= 6 ? 22.5 : 20],
    });
  }
  assert.deepEqual(soil.rainBlocks(points), ['2026-11-24|2']);
  const shy = points.map((p, i) => ({ t: p.t, w: [i >= 6 ? 22.49 : 20] }));
  assert.deepEqual(soil.rainBlocks(shy), []);
});

test('the page rounds real Axtell readings and leaves gaps blank', () => {
  const parsed = soil.axtellSiteFromPayload({
    sites: [
      {
        name: 'Somewhere else',
        last_read_at: '2026-12-16T15:00:00Z',
        latest: [{ depth_in: 2, temp_f: 99, water_pct: 99 }],
      },
      {
        name: 'Axtell - 2.5 North',
        last_read_at: '2026-12-16T15:00:00+00:00',
        latest: [
          { depth_in: 2, temp_f: 32.7, water_pct: 27.61 },
          { depth_in: 6, temp_f: null, water_pct: null },
        ],
        water_series: {
          depths_in: [2, 6],
          points: [{ t: '2026-12-16T15:00:00Z', w: [27.61, null] }],
        },
      },
    ],
  }, {
    sites: [{
      name: 'Axtell - 2.5 North',
      depths_in: [2, 6],
      days: [{
        date: '2026-12-16',
        w_avg: [27.85, null],
        t_avg: [32.8, null],
        t_high: [33.1, null],
        t_low: [32.7, null],
      }],
    }],
  });
  assert.equal(parsed.latest.length, 2);
  assert.equal(parsed.waterDepths[0], 2);
  const page = soil.buildSoilPage(parsed);
  assert.equal(page.name, 'Axtell - 2.5 North');
  assert.equal(page.when, 'Dec 16, 9:00 AM CT');
  assert.equal(page.currentTemp, '33°');
  assert.deepEqual(page.today, { high: '33°', average: '33°', low: '33°' });
  assert.equal(page.depths[0].water, '27.6%');
  assert.equal(page.depths[0].tempColor, soil.blockColor(32.7));
  assert.equal(page.depths[0].waterColor, 'rgb(243,241,236)');
  assert.equal(page.depths[1].temp, '\u2013');
  assert.equal(page.depths[1].water, '\u2013');
  assert.equal(page.depths[1].tempColor, null);
  assert.equal(page.depths[1].waterColor, null);
  assert.equal(page.temperature.rows[0].latest, '33°');
  assert.equal(page.temperature.headers[0].dateLabel, 'Nov 24');
  assert.equal(page.temperature.headers.at(-1).dateLabel, 'Dec 16');
  assert.equal(page.temperature.rows[0].cells.at(-1).blocks[0].value, '33°');
  assert.equal(page.temperature.rows[0].cells[0].blocks[0].value, '\u2013');
  assert.equal(page.moisture.rows[0].cells.at(-1).blocks[1].value, '27.6%');
  assert.equal(page.moisture.rows[0].cells.at(-1).blocks[0].value, '\u2013');
  assert.equal(soil.edgeProbeIndex([{ left: 0, right: 20 }, { left: 23, right: 43 }], 40), 1);
  assert.equal(soil.edgeProbeIndex([{ left: 0, right: 20 }, { left: 23, right: 43 }], 21), 0);
  assert.equal(page.temperature.axis[0].day, 24);
  assert.equal(page.temperature.axis[0].month, 'Nov');
  assert.equal(page.temperature.headers.at(-1).today, true);
  assert.equal(page.moisture.rows[0].latest, '27.6%');
  assert.equal(page.moisture.rows[1].latest, '\u2013');
  assert.equal(soil.axtellSiteFromPayload({ sites: [] }, { sites: [] }), null);
  assert.equal(soil.buildSoilPage({ ...parsed, latest: [], lastReadAt: 'not-a-date' }), null);
});
