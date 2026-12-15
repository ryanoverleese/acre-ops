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
  const localRequire = (id) => {
    if (id.startsWith('@/')) return loadTs(id.slice(2));
    if (id.startsWith('.')) {
      const resolved = path.join(path.dirname(filename), id);
      return loadTs(path.relative(root, resolved));
    }
    throw new Error(`unexpected import ${id}`);
  };
  const run = new Function('exports', 'require', 'module', output);
  run(mod.exports, localRequire, mod);
  return mod.exports;
}

const pump = loadTs('lib/pump-cost.ts');
const rates = loadTs('lib/power-rates.ts');
const {
  calculatePumpCost,
  calculateRoundCost,
  calculateScheduledPumpCost,
  tieredEnergyCost,
} = pump;

const well = {
  gpm: 800, lift: 125, psi: 35, source: 'diesel', price: 3.50,
  performance: 100, acres: 130, inches: pump.SEASON_INCHES,
};

const sppd = rates.POWER_UTILITIES.find((utility) => utility.id === 'sppd');

test('Nebraska-standard diesel pivot, using unrounded rates for season totals', () => {
  const cost = calculatePumpCost(well);
  assert.equal(cost.unitsPerHour.toFixed(5), '3.32687');
  assert.equal(cost.hoursPerInch.toFixed(2), '73.54');
  assert.equal(cost.perHour.toFixed(2), '11.64');
  assert.equal(cost.perAcreInch.toFixed(2), '6.59');
  assert.equal(cost.perAcre.toFixed(2), '65.87');
  assert.equal(Math.round(cost.perCircle), 8563);
  assert.equal(pump.SEASON_INCHES, 10);
});

test('each fuel supplies the same water horsepower at 80% performance', () => {
  for (const [source, criterion] of Object.entries({
    diesel: 12.5, electric: 0.885, naturalGas: 61.7, propane: 6.89, gasoline: 8.66,
  })) {
    const cost = calculatePumpCost({ ...well, source, performance: 80, friction: 10 });
    const expectedHp = 800 * 215.85 / 3960;
    assert.ok(Math.abs(cost.unitsPerHour * criterion * 0.8 - expectedHp) < 1e-10);
  }
});

test('seasonal charge is electric only and spreads over all acre-inches and hours', () => {
  const input = { ...well, source: 'electric', price: 0.10, chargePerHp: 20, motorHp: 78 };
  const cost = calculatePumpCost(input);
  const longer = calculatePumpCost({ ...input, inches: input.inches * 2 });
  assert.equal(cost.fixedCost, 1560);
  assert.equal(cost.perCircle, cost.energyCost + 1560);
  assert.equal(longer.energyCost, 2 * cost.energyCost);
  const spread = cost.fixedCost / 2 / (input.acres * input.inches);
  assert.ok(Math.abs(longer.perAcreInch - (cost.perAcreInch - spread)) < 1e-10);
  assert.equal(cost.seasonHours.toFixed(2), '735.42');
  assert.ok(Math.abs(cost.perHour - cost.perCircle / cost.seasonHours) < 1e-10);
  assert.equal(calculatePumpCost({ ...input, source: 'diesel' }).fixedCost, 0);
});

test('one round multiplies the unrounded acre-inch cost and hours per inch', () => {
  const cost = calculatePumpCost(well);
  const round = calculateRoundCost(cost, well.acres, 0.70);
  assert.equal(round.perAcre, cost.perAcreInch * 0.70);
  assert.equal(round.hours, cost.hoursPerInch * 0.70);
  assert.equal(round.perCircle, round.perAcre * well.acres);
  assert.notEqual(round.perAcre, Number((6.59 * 0.70).toFixed(2)));
  assert.notEqual(round.hours, 73.54 * 0.70);
  assert.equal(round.perAcre.toFixed(2), '4.61');
  assert.equal(round.hours.toFixed(2), '51.48');
  assert.equal(round.perCircle.toFixed(2), '599.43');
  assert.equal(cost.perAcreInch.toFixed(2), '6.59');
  assert.equal(cost.hoursPerInch.toFixed(2), '73.54');
});

test('a round keeps the same share of a seasonal electric charge as the acre-inch rate', () => {
  const input = { ...well, source: 'electric', price: 0.10, chargePerHp: 20, motorHp: 78 };
  const withCharge = calculatePumpCost(input);
  const energyOnly = calculatePumpCost({ ...input, chargePerHp: 0 });
  const round = calculateRoundCost(withCharge, input.acres, 0.70);
  assert.equal(round.perAcre, withCharge.perAcreInch * 0.70);
  assert.ok(round.perAcre > calculateRoundCost(energyOnly, input.acres, 0.70).perAcre);
  assert.equal(round.hours, withCharge.hoursPerInch * 0.70);
});

test('invalid or incomplete inputs do not produce a quote', () => {
  for (const change of [
    { gpm: 0 }, { acres: 0 }, { inches: 0 }, { performance: 0 }, { lift: NaN },
    { price: -1 }, { source: 'electric', chargePerHp: 20, motorHp: 0 },
  ]) {
    assert.equal(calculatePumpCost({ ...well, ...change }), null);
  }
  const cost = calculatePumpCost(well);
  for (const [acres, inchesPerRound] of [[0, 0.70], [130, 0], [130, -0.01], [130, NaN]]) {
    assert.equal(calculateRoundCost(cost, acres, inchesPerRound), null);
  }
  assert.equal(calculateRoundCost(null, 130, 0.70), null);
});

test('Southern Public Power 2026 schedules keep the published horsepower and energy prices', () => {
  assert.equal(sppd.name, 'Southern Public Power District');
  assert.equal(sppd.effective, '2026-01-01');
  assert.equal(sppd.energyBlockKwhPerHp, 400);
  assert.deepEqual(
    sppd.schedules.map((schedule) => [
      schedule.code,
      schedule.chargePerHp,
      schedule.firstPricePerKwh,
      schedule.secondPricePerKwh,
    ]),
    [
      ['IRR-A', 26.25, 0.0571, 0.0369],
      ['IRR-4', 32.25, 0.0673, 0.0461],
      ['IRR-3', 37, 0.0704, 0.0502],
      ['IRR-2', 43, 0.0735, 0.0533],
      ['IRR-F', 52.5, 0.1048, 0.0759],
    ],
  );
  for (const schedule of sppd.schedules) {
    assert.equal('pca' in schedule, false);
    assert.equal('productionCostAdjustment' in schedule, false);
  }
});

test('tiered energy bills the first 400 kWh per hp at the first price', () => {
  const hp = 100;
  const block = 400 * hp;
  assert.equal(tieredEnergyCost(block, hp, 400, 0.0571, 0.0369), block * 0.0571);
  assert.equal(tieredEnergyCost(block - 1, hp, 400, 0.0571, 0.0369), (block - 1) * 0.0571);
  const over = 10000;
  assert.equal(
    tieredEnergyCost(block + over, hp, 400, 0.0571, 0.0369),
    block * 0.0571 + over * 0.0369,
  );
  assert.equal(tieredEnergyCost(1, 0, 400, 0.0571, 0.0369), null);
  assert.equal(tieredEnergyCost(-1, hp, 400, 0.0571, 0.0369), null);
});

test('a scheduled season is the horsepower charge plus tiered energy, with no third adjustment', () => {
  const hp = 80;
  const kwh = 500 * hp;
  const block = 400 * hp;
  const over = kwh - block;
  const input = { ...well, motorHp: hp };
  for (const schedule of sppd.schedules) {
    const energy = block * schedule.firstPricePerKwh + over * schedule.secondPricePerKwh;
    const fixed = hp * schedule.chargePerHp;
    const direct = tieredEnergyCost(
      kwh,
      hp,
      sppd.energyBlockKwhPerHp,
      schedule.firstPricePerKwh,
      schedule.secondPricePerKwh,
    );
    assert.equal(direct, energy);
    assert.equal(fixed + energy, hp * schedule.chargePerHp + energy);
  }

  const underHp = 200;
  const under = calculateScheduledPumpCost({ ...input, motorHp: underHp }, rates.energyRate(sppd, sppd.schedules[0]));
  const underKwh = under.unitsPerHour * under.seasonHours;
  assert.ok(underKwh < sppd.energyBlockKwhPerHp * underHp);
  assert.ok(Math.abs(under.energyCost - underKwh * 0.0571) < 1e-6);
  assert.equal(under.fixedCost, underHp * 26.25);
  assert.ok(Math.abs(under.perCircle - (under.energyCost + under.fixedCost)) < 1e-6);
  assert.ok(Math.abs(under.perAcreInch - under.perCircle / (well.acres * well.inches)) < 1e-9);

  const overHp = 75;
  const schedule = sppd.schedules[0];
  const scheduled = calculateScheduledPumpCost({ ...input, motorHp: overHp }, rates.energyRate(sppd, schedule));
  const flat = calculatePumpCost({
    ...well,
    source: 'electric',
    price: schedule.firstPricePerKwh,
    chargePerHp: schedule.chargePerHp,
    motorHp: overHp,
  });
  const used = scheduled.unitsPerHour * scheduled.seasonHours;
  assert.ok(used > sppd.energyBlockKwhPerHp * overHp);
  assert.equal(scheduled.unitsPerHour, flat.unitsPerHour);
  assert.equal(scheduled.fixedCost, flat.fixedCost);
  assert.ok(scheduled.energyCost < flat.energyCost);
  assert.ok(Math.abs(scheduled.perCircle - (scheduled.energyCost + scheduled.fixedCost)) < 1e-6);
  const round = calculateRoundCost(scheduled, well.acres, 0.7);
  assert.equal(round.perAcre, scheduled.perAcreInch * 0.7);

  const compared = sppd.schedules.map((item) => calculateScheduledPumpCost(
    { ...input, motorHp: overHp },
    rates.energyRate(sppd, item),
  ));
  for (let i = 1; i < compared.length; i += 1) {
    assert.ok(compared[i].perAcreInch > compared[i - 1].perAcreInch);
    assert.ok(compared[i].perCircle > compared[i - 1].perCircle);
  }
});

test('manual dollars per kWh stay on the flat MeterCalc price', () => {
  const manual = calculatePumpCost({ ...well, source: 'electric', price: 0.10 });
  assert.equal(manual.fixedCost, 0);
  assert.equal(manual.energyCost, manual.unitsPerHour * 0.10 * manual.seasonHours);
  assert.equal(manual.perAcreInch.toFixed(2), (manual.perCircle / (well.acres * well.inches)).toFixed(2));
});

test('corn bushels cover the season gap from Anytime at a typed price', () => {
  assert.deepEqual(pump.cornBreakEven(1000, 0, 4, 130), {
    difference: 1000,
    bushels: 250,
    bushelsPerAcre: 1000 / 4 / 130,
  });
  assert.equal((1000 / 4 / 130).toFixed(1), '1.9');
  assert.equal(pump.cornBreakEven(10, 0, 4, 10).bushels, 3);
  assert.equal(pump.cornBreakEven(26, 0, 4, 10).bushels, 7);
  assert.equal(pump.cornBreakEven(26, 0, 4, 10).bushelsPerAcre.toFixed(1), '0.7');
  assert.deepEqual(pump.cornBreakEven(80.4, 0, 0, 130), {
    difference: 80.4,
    bushels: null,
    bushelsPerAcre: null,
  });
  assert.equal(pump.cornBreakEven(Number.NaN, 10, 4, 130), null);

  const input = { ...well, motorHp: 75 };
  const costs = sppd.schedules.map((schedule) => calculateScheduledPumpCost(input, rates.energyRate(sppd, schedule)));
  const base = costs[0];
  assert.equal(sppd.schedules[0].code, 'IRR-A');
  assert.equal(pump.cornBreakEven(base.perCircle, base.perCircle, 4, well.acres).bushels, 0);
  for (const schedule of sppd.schedules.slice(1)) {
    const index = sppd.schedules.findIndex((item) => item.code === schedule.code);
    const raw = costs[index].perCircle - base.perCircle;
    const cover = pump.cornBreakEven(costs[index].perCircle, base.perCircle, 4, well.acres);
    assert.equal(cover.difference, raw, schedule.code);
    assert.equal(cover.bushels, Math.round(raw / 4), schedule.code);
    assert.equal(cover.bushelsPerAcre, raw / 4 / well.acres, schedule.code);
  }
});

test('3-day corn bushels at 10 season inches use the unrounded gap', () => {
  const input = { ...well, motorHp: 75 };
  const costs = Object.fromEntries(sppd.schedules.map((schedule) => [
    schedule.code,
    calculateScheduledPumpCost(input, rates.energyRate(sppd, schedule)),
  ]));
  const cover = pump.cornBreakEven(costs['IRR-3'].perCircle, costs['IRR-A'].perCircle, 4, well.acres);
  const shown = Math.round(cover.difference);
  assert.equal(cover.bushels, 316);
  assert.equal(Math.round(shown / 4), 317);
  assert.equal(cover.bushelsPerAcre.toFixed(1), '2.4');
  const line = pump.yieldOverBase(sppd.schedules.filter((schedule) => schedule.code !== 'IRR-A').map((schedule) => ({
    label: schedule.name.replace(/ Plus Sunday$/, ''),
    bushelsPerAcre: pump.cornBreakEven(costs[schedule.code].perCircle, costs['IRR-A'].perCircle, 4, well.acres).bushelsPerAcre,
  })));
  assert.equal(line, 'Switch to Four Day: 1.5 bu/ac · Three Day: 2.4 · Two Day: 3.5 · Full power: 6.9');
});

test('yield line names the switch in bushels per acre', () => {
  assert.equal(
    pump.yieldOverBase([
      { label: 'Four Day', bushelsPerAcre: 1.656 },
      { label: 'Three Day', bushelsPerAcre: 2.611 },
      { label: 'Two Day', bushelsPerAcre: 3.724 },
      { label: 'Full power', bushelsPerAcre: 8.234 },
    ]),
    'Switch to Four Day: 1.7 bu/ac · Three Day: 2.6 · Two Day: 3.7 · Full power: 8.2',
  );
  const line = pump.yieldOverBase([{ label: 'Three Day', bushelsPerAcre: 2.611 }]);
  assert.equal(line, 'Switch to Three Day: 2.6 bu/ac');
  assert.equal(pump.yieldOverBase([]), null);
  assert.doesNotMatch(line, /cost|save|!/i);
  const full = sppd.schedules.find((schedule) => schedule.code === 'IRR-F');
  assert.equal(full.shortName, 'Full power');
  assert.equal(full.source, 'https://southernpd.com/wp-content/uploads/IRR-F-IRRIGATION-SERVICE-FULL-SERVICE-2.pdf');
});

test('the grower page keeps the hundredth-inch round input and uses switches', () => {
  const page = fs.readFileSync(path.join(root, 'app/grower/pump-cost/PumpCostClient.tsx'), 'utf8');
  assert.match(page, /step="0\.01"/);
  assert.match(page, /0\.70/);
  assert.match(page, /label="Corn price"/);
  assert.match(page, /placeholder="4\.00"/);
  assert.match(page, /corn: '4\.00'/);
  assert.match(page, /SPPD rates/);
  assert.match(page, />Base</);
  assert.match(page, /role="switch"/);
  assert.equal(page.includes('Bu/ac to cover switch'), false);
  assert.equal(page.includes('yieldOverBase'), false);
  assert.match(page, /Bushels per acre to cover a switch from Anytime/);
  assert.equal(page.includes('Corn per acre'), false);
  assert.equal(page.includes('Switch to'), false);
  assert.equal(page.includes('Season water'), false);
  assert.match(page, /SEASON_INCHES/);
  assert.match(page, /delete saved\.inches/);
  assert.match(page, /district: true/);
  assert.match(page, /label="More"/);
  assert.match(page, /useState\(false\)/);
  const corn = page.indexOf('label="Corn price"');
  const more = page.indexOf('label="More"');
  const pressure = page.indexOf('label="Pressure"');
  assert.ok(corn > 0 && corn < more && pressure > more);
  assert.equal(page.includes('type="checkbox"'), false);
  assert.equal(page.includes('<p'), false);
});
