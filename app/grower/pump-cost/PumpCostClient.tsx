'use client';

import { useMemo, useState, type CSSProperties } from 'react';
import {
  calculatePumpCost,
  calculateRoundCost,
  calculateScheduledPumpCost,
  cornBreakEven,
  energySources,
  type EnergySourceId,
  type PumpCostResult,
} from '@/lib/pump-cost';
import { energyRate, POWER_UTILITIES, type PowerSchedule } from '@/lib/power-rates';
import PumpWellSource from './PumpWellSource';

const ACCENTS = ['indigo', 'sky', 'amber', 'coral'] as const;

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const wholeDollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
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
  inches: string;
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

const initialForm: FormState = {
  gpm: '800',
  lift: '125',
  psi: '35',
  friction: '0',
  source: 'diesel',
  performance: '100',
  acres: '130',
  inches: '12',
  roundInches: '0.70',
  corn: '4.00',
  prices: {
    diesel: '3.50',
    electric: '0.10',
    naturalGas: '6.00',
    propane: '1.80',
    gasoline: '3.25',
  },
  district: false,
  utilityId: POWER_UTILITIES[0]?.id ?? '',
  scheduleId: POWER_UTILITIES[0]?.schedules[0]?.id ?? '',
  seasonCharge: false,
  chargePerHp: '20',
  motorHp: '75',
};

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
  const [staticNote, setStaticNote] = useState<string | null>(null);
  const [wellReset, setWellReset] = useState(0);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const utility = POWER_UTILITIES.find((item) => item.id === form.utilityId) ?? POWER_UTILITIES[0];
  const electric = form.source === 'electric';
  const districtOn = electric && form.district && utility != null;
  const schedule = utility?.schedules.find((item) => item.id === form.scheduleId) ?? utility?.schedules[0];
  const showFixed = electric && !districtOn && form.seasonCharge;

  const quote = useMemo(() => {
    const shared = {
      gpm: numeric(form.gpm),
      lift: numeric(form.lift),
      psi: numeric(form.psi),
      friction: numeric(form.friction || '0'),
      performance: numeric(form.performance),
      acres: numeric(form.acres),
      inches: numeric(form.inches),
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
        source: form.source,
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
      if (item.schedule.code === 'IRR-A') return { diff: 'Base', bushels: 'Base', perAcre: 'Base' };
      const cover = item.cost != null && base != null
        ? cornBreakEven(item.cost.perCircle, base, price, acres)
        : null;
      return {
        diff: cover ? money(cover.difference) : '—',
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

  const signOut = async () => {
    await fetch('/api/grower-auth', { method: 'DELETE' });
    window.location.href = '/grower/login';
  };

  const unit = energySources[form.source].unit;
  const selectSchedule = (item: PowerSchedule) => set('scheduleId', item.id);

  return (
    <div className="pump-page grower-shell">
      <header className="grower-top grower-top-home">
        <h1 className="grower-title">Pump cost</h1>
        <div className="pump-actions">
          <button type="button" className="grower-signout" onClick={() => { setForm(initialForm); setStaticNote(null); setWellReset((n) => n + 1); }}>Reset</button>
          <button type="button" className="grower-signout" onClick={signOut}>Sign out</button>
        </div>
      </header>

      <div className="pump-layout">
        <div className="pump-main">
        <div className="pump-board" aria-live="polite">
          <section className="pump-hero" aria-label="Acre-inch">
            <h2>Acre-inch</h2>
            <strong>{money(quote.cost?.perAcreInch)}</strong>
          </section>
          <section className="pump-stat pump-round" aria-label="Round">
            <h2>Round</h2>
            <dl>
              <div><dt>Acre</dt><dd>{money(quote.round?.perAcre)}</dd></div>
              <div><dt>Circle</dt><dd>{money(quote.round?.perCircle)}</dd></div>
              <div><dt>Hours</dt><dd>{quote.round ? `${decimal.format(quote.round.hours)} hr` : '—'}</dd></div>
            </dl>
          </section>
          <section className="pump-stat" aria-label="Season">
            <h2>Season</h2>
            <dl>
              <div><dt>Acre</dt><dd>{money(quote.cost?.perAcre)}</dd></div>
              <div><dt>Circle</dt><dd>{whole(quote.cost?.perCircle)}</dd></div>
              {(showFixed || districtOn) && (
                <>
                  <div><dt>Energy</dt><dd>{money(quote.cost?.energyCost)}</dd></div>
                  <div><dt>Fixed</dt><dd>{money(quote.cost?.fixedCost)}</dd></div>
                </>
              )}
            </dl>
          </section>
          <dl className="pump-details">
            <div><dt>Hour</dt><dd>{money(quote.cost?.perHour)}</dd></div>
            <div><dt>1 in</dt><dd>{quote.cost ? `${decimal.format(quote.cost.hoursPerInch)} hr` : '—'}</dd></div>
            <div><dt>Use</dt><dd>{quote.cost ? `${decimal.format(quote.cost.unitsPerHour)} ${unit}/hr` : '—'}</dd></div>
            <div><dt>Run</dt><dd>{quote.cost ? `${decimal.format(quote.cost.seasonHours)} hr` : '—'}</dd></div>
          </dl>
        </div>
        </div>
        <div className="pump-inputs">
          <section className="pump-card" aria-label="Well">
            <h2>Well</h2>
            <PumpWellSource
              resetKey={wellReset}
              onApply={(next) => {
                if (next.flow != null) set('gpm', next.flow);
                set('lift', next.lift ?? '');
                setStaticNote(next.staticNote);
              }}
            />
            <div className="pump-fields">
              <Field label="Flow" unit="GPM" positive value={form.gpm} onChange={(value) => set('gpm', value)} />
              <Field label="Lift" unit="ft" note={staticNote} value={form.lift} onChange={(value) => set('lift', value)} />
              <Field label="Pressure" unit="psi" value={form.psi} onChange={(value) => set('psi', value)} />
              <Field label="Friction" unit="ft" optional value={form.friction} onChange={(value) => set('friction', value)} />
            </div>
          </section>

          <section className="pump-card" aria-label="Energy">
            <h2>Energy</h2>
            <div className="pump-fields">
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
              {districtOn ? (
                <Field
                  label="Horsepower"
                  unit="hp"
                  positive
                  value={form.motorHp}
                  onChange={(value) => set('motorHp', value)}
                />
              ) : (
                <Field
                  label="Price"
                  unit={`$/${unit}`}
                  positive
                  value={form.prices[form.source]}
                  onChange={(value) => set('prices', { ...form.prices, [form.source]: value })}
                />
              )}
              <div className="pump-performance pump-span">
                <label className="pump-label" htmlFor="pump-performance">Performance</label>
                <input
                  id="pump-performance"
                  className="pump-range"
                  type="range"
                  min="10"
                  max="130"
                  value={Number(form.performance) || 0}
                  onChange={(event) => set('performance', event.target.value)}
                  style={{ '--progress': `${(Number(form.performance) - 10) / 1.2}%` } as CSSProperties}
                />
                <span className="pump-control">
                  <input
                    aria-label="Performance"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={form.performance}
                    aria-invalid={!Number.isFinite(numeric(form.performance)) || numeric(form.performance) <= 0}
                    onChange={(event) => set('performance', event.target.value)}
                    onFocus={(event) => event.target.select()}
                  />
                  <span className="pump-unit">%</span>
                </span>
              </div>
            </div>
            {electric && utility && (
              <Switch
                label={utility.name}
                checked={form.district}
                onChange={(next) => set('district', next)}
              />
            )}
            {electric && !districtOn && (
              <Switch
                label="Season charge"
                checked={form.seasonCharge}
                onChange={(next) => set('seasonCharge', next)}
              />
            )}
            {showFixed && (
              <div className="pump-fields">
                <Field label="Charge" unit="$/hp" value={form.chargePerHp} onChange={(value) => set('chargePerHp', value)} />
                <Field label="Horsepower" unit="hp" positive value={form.motorHp} onChange={(value) => set('motorHp', value)} />
              </div>
            )}
          </section>

          <section className="pump-card" aria-label="Pivot">
            <h2>Pivot</h2>
            <div className="pump-fields">
              <Field label="Acres" unit="ac" positive value={form.acres} onChange={(value) => set('acres', value)} />
              <Field label="Depth" unit="in" positive value={form.inches} onChange={(value) => set('inches', value)} />
              <Field
                label="Round"
                unit="in"
                positive
                wide
                step="0.01"
                decimals={2}
                placeholder="0.70"
                value={form.roundInches}
                onChange={(value) => set('roundInches', value)}
              />
              {districtOn && (
                <Field
                  label="Corn"
                  unit="$/bu"
                  positive
                  wide
                  step="0.01"
                  decimals={2}
                  placeholder="4.00"
                  value={form.corn}
                  onChange={(value) => set('corn', value)}
                />
              )}
            </div>
          </section>
        </div>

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
              {utility.schedules.map((item, index) => {
                const selected = item.id === schedule?.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`pump-compare-head is-${ACCENTS[index % ACCENTS.length]}${selected ? ' is-selected' : ''}`}
                    onClick={() => selectSchedule(item)}
                  >
                    <span>{item.shortName}</span>
                    <span className="pump-compare-code">{item.code}</span>
                    <span className="pump-compare-rate">${item.chargePerHp.toFixed(2)}/hp</span>
                    <span className="pump-compare-kwh">{item.firstPricePerKwh.toFixed(4)}</span>
                    <span className="pump-compare-kwh">{item.secondPricePerKwh.toFixed(4)}</span>
                  </button>
                );
              })}
              <CompareRow label="Acre-inch" schedules={utility.schedules} selectedId={schedule?.id} values={compared.map((item) => money(item.cost?.perAcreInch))} />
              <CompareRow label="Round" schedules={utility.schedules} selectedId={schedule?.id} values={compared.map((item) => money(item.round?.perAcre))} />
              <CompareRow label="Season" schedules={utility.schedules} selectedId={schedule?.id} values={compared.map((item) => whole(item.cost?.perCircle))} />
              <CompareRow label="Diff" schedules={utility.schedules} selectedId={schedule?.id} values={cornColumns.diff} />
              <CompareRow label="bu" schedules={utility.schedules} selectedId={schedule?.id} values={cornColumns.bushels} />
              <CompareRow label="bu/ac" schedules={utility.schedules} selectedId={schedule?.id} values={cornColumns.perAcre} />
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function CompareRow({
  label,
  schedules,
  selectedId,
  values,
}: {
  label: string;
  schedules: PowerSchedule[];
  selectedId?: string;
  values: string[];
}) {
  return (
    <>
      <span className="pump-compare-label">{label}</span>
      {schedules.map((item, index) => (
        <span
          key={item.id}
          className={`pump-compare-cell${item.id === selectedId ? ' is-selected' : ''}`}
        >
          {values[index] ?? '—'}
        </span>
      ))}
    </>
  );
}
