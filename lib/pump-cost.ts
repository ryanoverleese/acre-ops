// Nebraska Pumping Plant Performance Criteria (NPPPC), water hp-hours per unit.
// UNL Extension, Center Pivot Irrigation Handbook (EC3017), Table 18, p. 86,
// “Pumping Plant Performance” column (propane = LPG; 1 MCF = 1,000 ft³).
// https://extensionpubs.unl.edu/publication/ec3017/2018/pdf/view/ec3017-2018.pdf
// Gallons per acre-inch is the MeterCalc constant used with that table.
export const GAL_PER_ACRE_INCH = 27154;

/** Season depth used for every season total. Not a grower input. */
export const SEASON_INCHES = 10;

export const energySources = {
  diesel: { label: 'Diesel', unit: 'gal', whpHours: 12.5 },
  electric: { label: 'Electric', unit: 'kWh', whpHours: 0.885 },
  naturalGas: { label: 'Natural gas', unit: 'MCF', whpHours: 61.7 },
  propane: { label: 'Propane', unit: 'gal', whpHours: 6.89 },
  gasoline: { label: 'Gasoline', unit: 'gal', whpHours: 8.66 },
} as const;

export type EnergySourceId = keyof typeof energySources;

const sourceTable = energySources as Record<string, { label: string; unit: string; whpHours: number } | undefined>;

export interface PumpCostInput {
  gpm: number;
  lift: number;
  psi: number;
  friction?: number;
  source: string;
  price: number;
  performance: number;
  acres: number;
  inches: number;
  chargePerHp?: number;
  motorHp?: number;
}

export interface PumpCostResult {
  unitsPerHour: number;
  hoursPerInch: number;
  seasonHours: number;
  energyCost: number;
  fixedCost: number;
  perCircle: number;
  perHour: number;
  perAcre: number;
  perAcreInch: number;
  /** Nebraska-standard electric input, kW. Same water horsepower for every fuel. */
  kw: number;
}

export interface RoundCostResult {
  perAcre: number;
  perCircle: number;
  hours: number;
}

/** Horsepower charge plus a two-block energy price. No production cost adjustment. */
export interface ElectricEnergyRate {
  chargePerHp: number;
  firstKwhPerHp: number;
  firstPricePerKwh: number;
  secondPricePerKwh: number;
}

export function calculatePumpCost({
  gpm, lift, psi, friction = 0, source, price, performance, acres, inches,
  chargePerHp = 0, motorHp = 0,
}: PumpCostInput): PumpCostResult | null {
  const criterion = sourceTable[source]?.whpHours;
  const positive = [criterion, gpm, performance, acres, inches];
  const nonnegative = [lift, psi, friction, price];
  if (source === 'electric') {
    nonnegative.push(chargePerHp);
    if (chargePerHp > 0) positive.push(motorHp);
  }
  if (!positive.every((n) => Number.isFinite(n) && (n as number) > 0) ||
      !nonnegative.every((n) => Number.isFinite(n) && (n as number) >= 0)) return null;

  const head = lift + psi * 2.31 + friction;
  const waterHp = gpm * head / 3960;
  const unitsPerHour = waterHp / (criterion! * performance / 100);
  const acreInchesPerHour = gpm * 60 / GAL_PER_ACRE_INCH;
  const hoursPerInch = acres / acreInchesPerHour;
  const seasonHours = hoursPerInch * inches;
  const energyCost = unitsPerHour * price * seasonHours;
  const fixedCost = source === 'electric' && chargePerHp > 0 ? chargePerHp * motorHp : 0;
  const perCircle = energyCost + fixedCost;
  const kw = waterHp / (energySources.electric.whpHours * performance / 100);

  // All displayed rates include the same share of the seasonal charge.
  const result = {
    unitsPerHour, hoursPerInch, seasonHours, energyCost, fixedCost, perCircle,
    perHour: perCircle / seasonHours,
    perAcre: perCircle / acres,
    perAcreInch: perCircle / (acres * inches),
    kw,
  };
  return Object.values(result).every(Number.isFinite) ? result : null;
}

// One pass around the circle, from the season acre-inch rate, hours per inch, and acres.
// The acre-inch rate already includes any shared seasonal electric charge.
export function calculateRoundCost(
  cost: PumpCostResult | null,
  acres: number,
  inchesPerRound: number,
): RoundCostResult | null {
  if (!cost || ![cost.perAcreInch, cost.hoursPerInch, acres, inchesPerRound].every((n) => Number.isFinite(n) && n > 0)) {
    return null;
  }
  const perAcre = cost.perAcreInch * inchesPerRound;
  const result = {
    perAcre,
    perCircle: perAcre * acres,
    hours: cost.hoursPerInch * inchesPerRound,
  };
  return Object.values(result).every(Number.isFinite) ? result : null;
}

/** First block is firstKwhPerHp × hp. kWh above that block use the second price. */
export function tieredEnergyCost(
  kwh: number,
  hp: number,
  firstKwhPerHp: number,
  firstPrice: number,
  secondPrice: number,
): number | null {
  const values = [kwh, hp, firstKwhPerHp, firstPrice, secondPrice];
  if (!values.every((n) => Number.isFinite(n) && n >= 0)) return null;
  if (!(hp > 0) || !(firstKwhPerHp > 0)) return null;
  const allowance = firstKwhPerHp * hp;
  if (kwh <= allowance) return kwh * firstPrice;
  return allowance * firstPrice + (kwh - allowance) * secondPrice;
}

/**
 * Same pumping-plant math as calculatePumpCost, then a tiered electric bill:
 * horsepower × per-hp charge, plus the two energy blocks. The charge is spread
 * across acre-inches the same way a flat seasonal charge is.
 */
export function calculateScheduledPumpCost(
  input: Omit<PumpCostInput, 'price' | 'chargePerHp' | 'source' | 'motorHp'> & { motorHp: number },
  rate: ElectricEnergyRate,
): PumpCostResult | null {
  const motorHp = input.motorHp;
  if (!(Number.isFinite(motorHp) && motorHp > 0)) return null;
  if (![rate.chargePerHp, rate.firstKwhPerHp, rate.firstPricePerKwh, rate.secondPricePerKwh]
    .every((n) => Number.isFinite(n) && n >= 0)) return null;
  if (!(rate.firstKwhPerHp > 0)) return null;

  const usage = calculatePumpCost({
    ...input,
    source: 'electric',
    price: 0,
    chargePerHp: 0,
    motorHp: 0,
  });
  if (!usage) return null;

  const kwh = usage.unitsPerHour * usage.seasonHours;
  const energyCost = tieredEnergyCost(
    kwh,
    motorHp,
    rate.firstKwhPerHp,
    rate.firstPricePerKwh,
    rate.secondPricePerKwh,
  );
  if (energyCost == null) return null;

  const fixedCost = rate.chargePerHp * motorHp;
  const perCircle = energyCost + fixedCost;
  const result: PumpCostResult = {
    unitsPerHour: usage.unitsPerHour,
    hoursPerInch: usage.hoursPerInch,
    seasonHours: usage.seasonHours,
    energyCost,
    fixedCost,
    perCircle,
    perHour: perCircle / usage.seasonHours,
    perAcre: perCircle / input.acres,
    perAcreInch: perCircle / (input.acres * input.inches),
    kw: usage.kw,
  };
  return Object.values(result).every(Number.isFinite) ? result : null;
}

export interface CornBreakEven {
  difference: number;
  /** Whole bushels. Null when the corn price or acres cannot divide the difference. */
  bushels: number | null;
  /** Unrounded bushels per acre. Null for the same reason as bushels. */
  bushelsPerAcre: number | null;
}

/**
 * Season-cost gap from a base schedule, then bushels of corn to cover it.
 * The gap stays unrounded. Whole dollars are a display choice. Bushels are
 * Math.round of that unrounded gap divided by the corn price.
 */
export function cornBreakEven(
  seasonCost: number,
  baseSeasonCost: number,
  cornPrice: number,
  acres: number,
): CornBreakEven | null {
  if (![seasonCost, baseSeasonCost].every((n) => Number.isFinite(n))) return null;
  const difference = seasonCost - baseSeasonCost;
  if (!(Number.isFinite(cornPrice) && cornPrice > 0) || !(Number.isFinite(acres) && acres > 0)) {
    return { difference, bushels: null, bushelsPerAcre: null };
  }
  const exact = difference / cornPrice;
  return {
    difference,
    bushels: Math.round(exact),
    bushelsPerAcre: exact / acres,
  };
}

/** Bushels per acre to cover a switch off the Anytime schedule. */
export function yieldOverBase(rows: { label: string; bushelsPerAcre: number }[]): string | null {
  const usable = rows.filter((row) => Number.isFinite(row.bushelsPerAcre));
  if (!usable.length) return null;
  const parts = usable.map((row, index) => {
    const amount = row.bushelsPerAcre.toFixed(1);
    return index === 0 ? `Switch to ${row.label}: ${amount} bu/ac` : `${row.label}: ${amount}`;
  });
  return parts.join(' · ');
}
