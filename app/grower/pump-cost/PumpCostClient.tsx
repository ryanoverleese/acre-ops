'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  calculatePumpCost,
  calculateRoundCost,
  calculateScheduledPumpCost,
  cornBreakEven,
  energySources,
  SEASON_INCHES,
  yieldOverBase,
  type EnergySourceId,
  type PumpCostResult,
} from '@/lib/pump-cost';
import { energyRate, POWER_UTILITIES, type PowerSchedule } from '@/lib/power-rates';
import PumpWellSource from './PumpWellSource';

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const wholeDollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
const wholeCount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

type FormState = {
  gpm: string;
  lift: string;
  psi: string;
  friction: string;
  source: EnergySourceId;
  performance: string;
  acres: string;
  roundInches: string;
  corn: string;
  prices: Record<EnergySourceId, string>;
  district: boolean;
  utilityId: string;
  scheduleId: string;
  seasonCharge: boolean;
  chargePerHp: string;
  motorHp: string;
};

const INPUTS_KEY = 'acre-pump-inputs-v1';

const initialForm: FormState = {
  gpm: '800',
  lift: '125',
  psi: '35',
  friction: '0',
  source: 'diesel',
  performance: '100',
  acres: '130',
  roundInches: '0.70',
  corn: '4.00',
  prices: {
    diesel: '3.50',
    electric: '0.10',
    naturalGas: '6.00',
    propane: '1.80',
    gasoline: '3.25',
  },
  district: true,
  utilityId: POWER_UTILITIES[0]?.id ?? '',
  scheduleId: POWER_UTILITIES[0]?.schedules[0]?.id ?? '',
  seasonCharge: false,
  chargePerHp: '20',
  motorHp: '75',
};

function acresText(acres: number): string {
  return String(Math.round(acres * 100) / 100);
}

function numeric(value: string): number {
  return /^(?:\d+\.?\d*|\.\d+)$/.test(value.trim()) ? Number(value) : Number.NaN;
}

function money(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) ? '—' : currency.format(value);
}

function whole(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) ? '—' : wholeDollars.format(value);
}

function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="pump-switch"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
    >
      <span>{label}</span>
      <span className="pump-switch-track" aria-hidden="true" />
    </button>
  );
}

function Field({
  label,
  unit,
  value,
  onChange,
  positive,
  optional,
  step,
  decimals,
  wide,
  placeholder,
  note,
}: {
  label: string;
  unit: string;
  value: string;
  onChange: (value: string) => void;
  positive?: boolean;
  optional?: boolean;
  step?: string;
  decimals?: number;
  wide?: boolean;
  placeholder?: string;
  note?: string | null;
}) {
  const number = optional && value.trim() === '' ? 0 : numeric(value);
  const invalid = !Number.isFinite(number) || (positive && number <= 0);
  const id = `pump-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  return (
    <label className={wide ? 'pump-field pump-span' : 'pump-field'} htmlFor={id}>
      <span className="pump-label-row">
        <span className="pump-label">{label}</span>
        {note ? <span className="pump-static">{note}</span> : null}
      </span>
      <span className="pump-control">
        <input
          id={id}
          type={step ? 'number' : 'text'}
          inputMode="decimal"
          step={step}
          min={step && positive ? step : undefined}
          value={value}
          placeholder={placeholder}
          aria-invalid={invalid}
          autoComplete="off"
          onChange={(event) => onChange(event.target.value)}
          onBlur={decimals == null ? undefined : (event) => {
            const entered = numeric(event.target.value);
            if (Number.isFinite(entered)) onChange(entered.toFixed(decimals));
          }}
          onFocus={(event) => event.target.select()}
        />
        <span className="pump-unit">{unit}</span>
      </span>
    </label>
  );
}

export default function PumpCostClient() {
  const [form, setForm] = useState<FormState>(initialForm);
  const [moreOpen, setMoreOpen] = useState(false);
  const [acresFromField, setAcresFromField] = useState(false);
  const [inputsReady, setInputsReady] = useState(false);
  const [staticNote, setStaticNote] = useState<string | null>(null);
  const [wellReset, setWellReset] = useState(0);

  useEffect(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(INPUTS_KEY) || '') as {
        form?: Partial<FormState>;
        moreOpen?: boolean;
      };
      if (parsed?.form && typeof parsed.form === 'object') {
        const saved = { ...parsed.form } as Partial<FormState> & { inches?: unknown };
        delete saved.inches;
        setForm((prev) => ({
          ...prev,
          ...saved,
          prices: { ...prev.prices, ...saved.prices },
        }));
      }
      if (parsed?.moreOpen === true) setMoreOpen(true);
    } catch {
      // Keep the defaults.
    }
    setInputsReady(true);
  }, []);

  useEffect(() => {
    if (!inputsReady) return;
    localStorage.setItem(INPUTS_KEY, JSON.stringify({ form, moreOpen }));
  }, [form, moreOpen, inputsReady]);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const utility = POWER_UTILITIES.find((item) => item.id === form.utilityId) ?? POWER_UTILITIES[0];
  const districtOn = Boolean(form.district && utility);
  const schedule = utility?.schedules.find((item) => item.id === form.scheduleId) ?? utility?.schedules[0];
  const showFixed = form.source === 'electric' && !districtOn && form.seasonCharge;

  const quote = useMemo(() => {
    const shared = {
      gpm: numeric(form.gpm),
      lift: numeric(form.lift),
      psi: numeric(form.psi),
      friction: numeric(form.friction || '0'),
      performance: numeric(form.performance),
      acres: numeric(form.acres),
      inches: SEASON_INCHES,
    };
    const acres = shared.acres;
    const roundInches = numeric(form.roundInches);
    let cost: PumpCostResult | null = null;
    if (districtOn && utility && schedule) {
      cost = calculateScheduledPumpCost(
        { ...shared, motorHp: numeric(form.motorHp) },
        energyRate(utility, schedule),
      );
    } else {
      cost = calculatePumpCost({
        ...shared,
        source: districtOn ? 'electric' : form.source,
        price: numeric(form.prices[form.source]),
        chargePerHp: showFixed ? numeric(form.chargePerHp) : 0,
        motorHp: showFixed ? numeric(form.motorHp) : 0,
      });
    }
    return {
      cost,
      round: calculateRoundCost(cost, acres, roundInches),
      acres,
      roundInches,
      shared,
    };
  }, [form, districtOn, utility, schedule, showFixed]);

  const compared = useMemo(() => {
    if (!districtOn || !utility) return [];
    return utility.schedules.map((item) => {
      const cost = calculateScheduledPumpCost(
        { ...quote.shared, motorHp: numeric(form.motorHp) },
        energyRate(utility, item),
      );
      return {
        schedule: item,
        cost,
        round: calculateRoundCost(cost, quote.acres, quote.roundInches),
      };
    });
  }, [districtOn, utility, form.motorHp, quote]);

  const cornColumns = useMemo(() => {
    const base = compared.find((item) => item.schedule.code === 'IRR-A')?.cost?.perCircle;
    const price = numeric(form.corn);
    const acres = quote.acres;
    const cells = compared.map((item) => {
      if (item.schedule.code === 'IRR-A') return { diff: '—', bushels: '—', perAcre: '—' };
      const cover = item.cost != null && base != null
        ? cornBreakEven(item.cost.perCircle, base, price, acres)
        : null;
      return {
        diff: cover ? whole(cover.difference) : '—',
        bushels: cover?.bushels == null ? '—' : wholeCount.format(cover.bushels),
        perAcre: cover?.bushelsPerAcre == null ? '—' : oneDecimal.format(cover.bushelsPerAcre),
      };
    });
    return {
      diff: cells.map((cell) => cell.diff),
      bushels: cells.map((cell) => cell.bushels),
      perAcre: cells.map((cell) => cell.perAcre),
    };
  }, [compared, form.corn, quote.acres]);

  const cornPrice = numeric(form.corn);
  const yieldText = districtOn && cornPrice > 0
    ? yieldOverBase(compared.flatMap((item) => {
      if (item.schedule.code === 'IRR-A' || item.cost == null) return [];
      const base = compared.find((row) => row.schedule.code === 'IRR-A')?.cost?.perCircle;
      if (base == null) return [];
      const cover = cornBreakEven(item.cost.perCircle, base, cornPrice, quote.acres);
      if (cover?.bushelsPerAcre == null) return [];
      return [{
        label: item.schedule.name.replace(/ Plus Sunday$/, ''),
        bushelsPerAcre: cover.bushelsPerAcre,
      }];
    }))
    : null;

  const unit = energySources[form.source].unit;
  const activeCost = districtOn
    ? (compared.find((item) => item.schedule.id === schedule?.id)?.cost ?? compared[0]?.cost ?? null)
    : quote.cost;
  const selectSchedule = (item: PowerSchedule) => set('scheduleId', item.id);

  return (
    <div className="pump-page grower-shell">
      <header className="grower-top grower-top-home">
        <h1 className="grower-title">Pump cost</h1>
        <div className="pump-actions">
          <button type="button" className="grower-signout" onClick={() => {
            setForm(initialForm);
            setMoreOpen(false);
            setAcresFromField(false);
            setStaticNote(null);
            setWellReset((n) => n + 1);
            localStorage.removeItem(INPUTS_KEY);
          }}>Reset</button>
        </div>
      </header>

      <div className="pump-layout">
        <div className="pump-main">
          {!districtOn && (
            <section className="pump-season-hero" aria-label="Season">
              <h2>Season</h2>
              <strong>{whole(quote.cost?.perCircle)}</strong>
              <span className="pump-season-caption">Whole pivot</span>
              <dl>
                <div><dt>Per inch</dt><dd>{money(quote.cost?.perAcreInch)}</dd></div>
                <div><dt>Per round</dt><dd>{money(quote.round?.perAcre)}</dd></div>
                <div><dt>Per acre</dt><dd>{money(quote.cost?.perAcre)}</dd></div>
              </dl>
            </section>
          )}
          {yieldText && <div className="pump-yield">{yieldText}</div>}
          {districtOn && utility && (
            <section className="pump-compare" aria-label="Schedules">
              <div
                className="pump-compare-grid"
                role="radiogroup"
                aria-label={utility.name}
                onKeyDown={(event) => {
                  const names = utility.schedules.map((item) => item.id);
                  const index = names.indexOf(schedule?.id ?? '');
                  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
                  event.preventDefault();
                  const step = event.key === 'ArrowRight' ? 1 : -1;
                  const next = utility.schedules[(index + step + names.length) % names.length];
                  if (next) selectSchedule(next);
                }}
              >
                <span className="pump-compare-corner" />
                {utility.schedules.map((item) => {
                  const selected = item.id === schedule?.id;
                  const base = item.code === 'IRR-A';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`pump-compare-head${base ? ' is-base' : ''}`}
                      onClick={() => selectSchedule(item)}
                    >
                      <span className="pump-compare-name">{item.shortName}</span>
                      {base ? <span className="pump-compare-base">Base</span> : null}
                      <span className="pump-compare-code">{item.code}</span>
                      <span className="pump-compare-rate">${item.chargePerHp.toFixed(2)} per hp</span>
                      <span className="pump-compare-kwh">{(item.firstPricePerKwh * 100).toFixed(2)}¢ first 400 kWh/hp</span>
                      <span className="pump-compare-kwh">{(item.secondPricePerKwh * 100).toFixed(2)}¢ after</span>
                    </button>
                  );
                })}
                <CompareRow label="Bu/ac to cover switch" emphasis schedules={utility.schedules} values={cornColumns.perAcre} />
                <CompareRow label="Per inch" schedules={utility.schedules} values={compared.map((item) => money(item.cost?.perAcreInch))} />
                <CompareRow label="Per round" schedules={utility.schedules} values={compared.map((item) => money(item.round?.perAcre))} />
                <CompareRow label="Season" bold schedules={utility.schedules} values={compared.map((item) => whole(item.cost?.perCircle))} />
                <CompareRow label="Extra cost" schedules={utility.schedules} values={cornColumns.diff} />
                <CompareRow label="Corn to cover" schedules={utility.schedules} values={cornColumns.bushels} />
              </div>
            </section>
          )}
          <dl className="pump-season-stats">
            <div><dt>Cost per hour</dt><dd>{money(activeCost?.perHour)}</dd></div>
            <div><dt>Hours per inch</dt><dd>{activeCost ? oneDecimal.format(activeCost.hoursPerInch) : '—'}</dd></div>
            <div><dt>Season hours</dt><dd>{activeCost ? oneDecimal.format(activeCost.seasonHours) : '—'}</dd></div>
            <div><dt>Power</dt><dd>{activeCost ? `${Math.round(activeCost.kw)} kW` : '—'}</dd></div>
          </dl>
        </div>
        <div className="pump-inputs">
          <section className="pump-card" aria-label="Pump">
            <PumpWellSource
              resetKey={wellReset}
              onField={(field) => {
                if (field?.acres != null) {
                  set('acres', acresText(field.acres));
                  setAcresFromField(true);
                } else {
                  setAcresFromField(false);
                }
              }}
              onApply={(next) => {
                if (next.flow != null) set('gpm', next.flow);
                set('lift', next.lift ?? '');
                setStaticNote(next.staticNote);
              }}
            />
            <div className="pump-fields">
              {!acresFromField && (
                <Field label="Acres" unit="ac" positive value={form.acres} onChange={(value) => set('acres', value)} />
              )}
              {acresFromField && !moreOpen && (
                <div className="pump-acres-note pump-span">
                  <span>Acres</span>
                  <span>{form.acres} ac</span>
                </div>
              )}
              <Field
                label="Corn price"
                unit="$/bu"
                positive
                wide
                step="0.01"
                decimals={2}
                placeholder="4.00"
                value={form.corn}
                onChange={(value) => set('corn', value)}
              />
            </div>
            <Switch label="More" checked={moreOpen} onChange={setMoreOpen} />
            {moreOpen && (
              <div className="pump-fields pump-more-fields">
                {acresFromField && (
                  <Field label="Acres" unit="ac" positive wide value={form.acres} onChange={(value) => set('acres', value)} />
                )}
                <Field label="Flow" unit="GPM" positive value={form.gpm} onChange={(value) => set('gpm', value)} />
                <Field label="Lift" unit="ft" note={staticNote} value={form.lift} onChange={(value) => set('lift', value)} />
                <Field label="Pressure" unit="psi" value={form.psi} onChange={(value) => set('psi', value)} />
                <Field label="Friction" unit="ft" optional value={form.friction} onChange={(value) => set('friction', value)} />
                <Field
                  label="Pump efficiency"
                  unit="%"
                  positive
                  value={form.performance}
                  onChange={(value) => set('performance', value)}
                />
                <Field
                  label="Horsepower"
                  unit="hp"
                  positive
                  value={form.motorHp}
                  onChange={(value) => set('motorHp', value)}
                />
                <label className="pump-field" htmlFor="pump-source">
                  <span className="pump-label">Source</span>
                  <span className="pump-control">
                    <select
                      id="pump-source"
                      value={form.source}
                      onChange={(event) => set('source', event.target.value as EnergySourceId)}
                    >
                      {(Object.entries(energySources) as Array<[EnergySourceId, { label: string }]>).map(([key, item]) => (
                        <option key={key} value={key}>{item.label}</option>
                      ))}
                    </select>
                  </span>
                </label>
                {!districtOn && (
                  <Field
                    label="Price"
                    unit={`$/${unit}`}
                    positive
                    value={form.prices[form.source]}
                    onChange={(value) => set('prices', { ...form.prices, [form.source]: value })}
                  />
                )}
                <Field
                  label="Per round"
                  unit="in"
                  positive
                  wide
                  step="0.01"
                  decimals={2}
                  placeholder="0.70"
                  value={form.roundInches}
                  onChange={(value) => set('roundInches', value)}
                />
                <div className="pump-span">
                  {utility && (
                    <Switch
                      label="SPPD rates"
                      checked={form.district}
                      onChange={(next) => set('district', next)}
                    />
                  )}
                  {form.source === 'electric' && !districtOn && (
                    <Switch
                      label="Season charge"
                      checked={form.seasonCharge}
                      onChange={(next) => set('seasonCharge', next)}
                    />
                  )}
                </div>
                {showFixed && (
                  <Field label="Charge" unit="$/hp" value={form.chargePerHp} onChange={(value) => set('chargePerHp', value)} />
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function CompareRow({
  label,
  schedules,
  values,
  bold = false,
  emphasis = false,
}: {
  label: string;
  schedules: PowerSchedule[];
  values: string[];
  bold?: boolean;
  emphasis?: boolean;
}) {
  const tone = bold ? ' is-season' : emphasis ? ' is-emphasis' : '';
  return (
    <>
      <span className={`pump-compare-label${tone}`}>{label}</span>
      {schedules.map((item, index) => (
        <span
          key={item.id}
          className={`pump-compare-cell${tone}${item.code === 'IRR-A' ? ' is-base' : ''}`}
        >
          {values[index] ?? '—'}
        </span>
      ))}
    </>
  );
}
