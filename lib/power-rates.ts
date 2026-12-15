import type { ElectricEnergyRate } from './pump-cost';

export interface PowerSchedule {
  id: string;
  code: string;
  name: string;
  shortName: string;
  chargePerHp: number;
  firstPricePerKwh: number;
  secondPricePerKwh: number;
  source: string;
}

export interface PowerUtility {
  id: string;
  name: string;
  /** Bills rendered on or after this day. */
  effective: string;
  /** kWh per horsepower billed at each schedule's first energy price. */
  energyBlockKwhPerHp: number;
  schedules: PowerSchedule[];
}

/**
 * Electric irrigation schedules. Each schedule stores the horsepower charge
 * and the two energy prices. Production cost adjustment is not included.
 *
 * Southern Public Power District, bills rendered after 2026-01-01:
 * https://southernpd.com/wp-content/uploads/IRR-A-IRRIGATION-SERVICE-ANYTIME-PLUS-SUNDAY-2.pdf
 * https://southernpd.com/wp-content/uploads/IRR-4-IRRIGATION-SERVICE-FOUR-DAY-PLUS-SUNDAY-2.pdf
 * https://southernpd.com/wp-content/uploads/IRR-3-IRRIGATION-SERVICE-THREE-DAY-PLUS-SUNDAY-2.pdf
 * https://southernpd.com/wp-content/uploads/IRR-2-IRRIGATION-SERVICE-TWO-DAY-PLUS-SUNDAY-2.pdf
 * https://southernpd.com/wp-content/uploads/IRR-F-IRRIGATION-SERVICE-FULL-SERVICE-2.pdf
 */
export const POWER_UTILITIES: PowerUtility[] = [
  {
    id: 'sppd',
    name: 'Southern Public Power District',
    effective: '2026-01-01',
    energyBlockKwhPerHp: 400,
    schedules: [
      {
        id: 'irr-a',
        code: 'IRR-A',
        name: 'Anytime Plus Sunday',
        shortName: 'Anytime',
        chargePerHp: 26.25,
        firstPricePerKwh: 0.0571,
        secondPricePerKwh: 0.0369,
        source: 'https://southernpd.com/wp-content/uploads/IRR-A-IRRIGATION-SERVICE-ANYTIME-PLUS-SUNDAY-2.pdf',
      },
      {
        id: 'irr-4',
        code: 'IRR-4',
        name: 'Four Day Plus Sunday',
        shortName: '4-day',
        chargePerHp: 32.25,
        firstPricePerKwh: 0.0673,
        secondPricePerKwh: 0.0461,
        source: 'https://southernpd.com/wp-content/uploads/IRR-4-IRRIGATION-SERVICE-FOUR-DAY-PLUS-SUNDAY-2.pdf',
      },
      {
        id: 'irr-3',
        code: 'IRR-3',
        name: 'Three Day Plus Sunday',
        shortName: '3-day',
        chargePerHp: 37,
        firstPricePerKwh: 0.0704,
        secondPricePerKwh: 0.0502,
        source: 'https://southernpd.com/wp-content/uploads/IRR-3-IRRIGATION-SERVICE-THREE-DAY-PLUS-SUNDAY-2.pdf',
      },
      {
        id: 'irr-2',
        code: 'IRR-2',
        name: 'Two Day Plus Sunday',
        shortName: '2-day',
        chargePerHp: 43,
        firstPricePerKwh: 0.0735,
        secondPricePerKwh: 0.0533,
        source: 'https://southernpd.com/wp-content/uploads/IRR-2-IRRIGATION-SERVICE-TWO-DAY-PLUS-SUNDAY-2.pdf',
      },
      {
        id: 'irr-f',
        code: 'IRR-F',
        name: 'Full power',
        shortName: 'Full power',
        chargePerHp: 52.5,
        firstPricePerKwh: 0.1048,
        secondPricePerKwh: 0.0759,
        source: 'https://southernpd.com/wp-content/uploads/IRR-F-IRRIGATION-SERVICE-FULL-SERVICE-2.pdf',
      },
    ],
  },
];

export function energyRate(utility: PowerUtility, schedule: PowerSchedule): ElectricEnergyRate {
  return {
    chargePerHp: schedule.chargePerHp,
    firstKwhPerHp: utility.energyBlockKwhPerHp,
    firstPricePerKwh: schedule.firstPricePerKwh,
    secondPricePerKwh: schedule.secondPricePerKwh,
  };
}
