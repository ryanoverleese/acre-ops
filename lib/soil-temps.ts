/**
 * Soil temperature and moisture display.
 * Color stops, rain marks, and 6-hour blocks match acreinsights.com/soiltemps
 * (soiltemps.html + the phone mockup grids). Display only — no invented readings.
 */

export const SOIL_SITE_NAME = 'Axtell - 2.5 North';
export const SOIL_DATA_START = '2026-11-24';
const DATA_START_MS = Date.parse('2026-11-24T06:00:00.000Z');
const TZ = 'America/Chicago';

const fmtTime = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const fmtDayKey = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const fmtHour23 = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hour: 'numeric',
  hourCycle: 'h23',
});
const fmtBlockDay = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
const fmtBlockMonth = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short' });

export const DASH = '\u2013';

export function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function num(v: unknown): number | null {
  if (isNum(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

export function formatSoilClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${fmtTime.format(date)} CT`;
}

export function chicagoDayKey(iso: string): string {
  return fmtDayKey.format(new Date(iso));
}

function chicagoHour(iso: string): number {
  const part = fmtHour23.formatToParts(new Date(iso)).find((p) => p.type === 'hour');
  const h = part ? Number(part.value) : 0;
  return h === 24 ? 0 : h;
}

export function chicagoQuarter(iso: string): number {
  return Math.floor(chicagoHour(iso) / 6);
}

function blockOf(iso: string): string {
  return `${chicagoDayKey(iso)}|${chicagoQuarter(iso)}`;
}

export type SoilPoint = { t: string; w: Array<number | null> };

/** 2" moisture rise of 2.5 points across six readings, drawn on the 6-hour block that gained the most. */
export function rainBlocks(points: SoilPoint[]): string[] {
  const series = (points || []).filter((p) => p && p.t).slice().sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const hits: number[] = [];
  for (let i = 6; i < series.length; i++) {
    const w1 = (series[i].w || [])[0];
    const w0 = (series[i - 6].w || [])[0];
    if (!isNum(w1) || !isNum(w0) || w1 - w0 < 2.5) continue;
    hits.push(i);
  }
  const out: string[] = [];
  const seen: Record<string, number> = {};
  const groups: number[][] = [];
  hits.forEach((i) => {
    const g = groups[groups.length - 1];
    if (g && i === g[g.length - 1] + 1) g.push(i);
    else groups.push([i]);
  });
  groups.forEach((g) => {
    const gain: Record<string, number> = {};
    for (let j = g[0] - 5; j <= g[g.length - 1]; j++) {
      const a = (series[j - 1]?.w || [])[0];
      const b = (series[j]?.w || [])[0];
      if (!isNum(a) || !isNum(b) || b <= a) continue;
      const key = blockOf(series[j].t);
      gain[key] = (gain[key] || 0) + (b - a);
    }
    let best = blockOf(series[g[g.length - 1]].t);
    let bestG = -1;
    Object.keys(gain).forEach((key) => {
      if (gain[key] > bestG) {
        bestG = gain[key];
        best = key;
      }
    });
    if (!seen[best]) {
      seen[best] = 1;
      out.push(best);
    }
  });
  return out;
}

type Rgb = [number, number, number];

const BLOCK_STOPS: Array<[number, Rgb]> = [
  [20, [13, 43, 87]],
  [32, [42, 95, 158]],
  [42.2, [127, 169, 209]],
  [50, [230, 226, 214]],
  [59, [239, 184, 119]],
  [69.2, [208, 97, 58]],
  [80, [160, 31, 31]],
];

function rgbOf(hex: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

const WATER_STOPS: Array<[number, Rgb]> = [
  [18, rgbOf('#E0A23B')],
  [23, rgbOf('#DAD6CD')],
  [27, rgbOf('#F3F1EC')],
  [31, rgbOf('#F3F1EC')],
  [37, rgbOf('#4C93C9')],
  [44, rgbOf('#3B4FD2')],
  [52, rgbOf('#1E2A7A')],
];

function rampColor(stops: Array<[number, Rgb]>, lo: number, hi: number, v: number): string {
  const t = Math.max(lo, Math.min(hi, v));
  for (let k = 1; k < stops.length; k++) {
    const [t1, c1] = stops[k];
    const [t0, c0] = stops[k - 1];
    if (t <= t1) {
      const f = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
      return `rgb(${c0.map((c, j) => Math.round(c + (c1[j] - c) * f)).join(',')})`;
    }
  }
  const last = stops[stops.length - 1][1];
  return `rgb(${last.join(',')})`;
}

/** 20°F dark blue through 80°F red. */
export function blockColor(v: number): string {
  return rampColor(BLOCK_STOPS, 20, 80, v);
}

/** One moisture scale for every depth. Amber ≤18%, paper flat 27–31%, navy ≥52%. */
export function waterColor(v: number): string {
  return rampColor(WATER_STOPS, 18, 52, v);
}

export function deg(v: number | null): string {
  return isNum(v) ? `${Math.round(v)}\u00B0` : DASH;
}

export function pct(v: number | null): string {
  return isNum(v) ? `${v.toFixed(1)}%` : DASH;
}

function gradient(stops: Array<[number, Rgb]>, lo: number, hi: number): string {
  const span = hi - lo;
  return `linear-gradient(90deg,${stops.map(([t, c]) => `rgb(${c.join(',')}) ${((t - lo) / span * 100).toFixed(1)}%`).join(',')})`;
}

function ticks(marks: number[], lo: number, hi: number, unit: string): Array<{ left: string; label: string }> {
  const span = hi - lo;
  return marks.map((t) => ({
    left: `${((t - lo) / span * 100).toFixed(1)}%`,
    label: `${t}${unit}`,
  }));
}

export type SoilReading = { depthIn: number; tempF: number | null; waterPct: number | null };
export type SoilDay = {
  date: string;
  wAvg: Array<number | null>;
  tAvg: Array<number | null>;
  tHigh: Array<number | null>;
  tLow: Array<number | null>;
};
export type PublicSoilSite = {
  name: string;
  lastReadAt: string;
  latest: SoilReading[];
  depthsIn: number[];
  /** Depth order of water_series.w. May differ from depthsIn. */
  waterDepths: number[];
  days: SoilDay[];
  waterPoints: SoilPoint[];
};

export type SoilBlock = { color: string | null; today: boolean; mark: boolean; value: string };
export type SoilDayCell = { blocks: SoilBlock[] };
export type SoilGridModel = {
  quarters: boolean;
  dayCount: number;
  latestDate: string;
  rows: Array<{ depthIn: number; latest: string; cells: SoilDayCell[] }>;
  headers: Array<{ today: boolean; rains: number[]; dateLabel: string }>;
  axis: Array<{ day: number | null; month: string | null; today: boolean; start: boolean }>;
  gradient: string;
  ticks: Array<{ left: string; label: string }>;
};

export type SoilDepthRow = {
  depthIn: number;
  temp: string;
  tempColor: string | null;
  water: string;
  waterColor: string | null;
};

export type SoilPageModel = {
  name: string;
  lastReadAt: string;
  when: string;
  currentTemp: string;
  today: { high: string; average: string; low: string } | null;
  depths: SoilDepthRow[];
  temperature: SoilGridModel | null;
  moisture: SoilGridModel | null;
};

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
}

function asList(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function nums(v: unknown): Array<number | null> {
  return asList(v).map(num);
}

function parseDay(raw: unknown): SoilDay | null {
  const day = asRecord(raw);
  const date = typeof day?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day.date) ? day.date : null;
  if (!date) return null;
  return {
    date,
    wAvg: nums(day?.w_avg),
    tAvg: nums(day?.t_avg),
    tHigh: nums(day?.t_high),
    tLow: nums(day?.t_low),
  };
}

function sitesOf(payload: unknown): unknown[] {
  const root = asRecord(payload);
  return asList(root?.sites ?? payload);
}

/** The one regional site every grower sees. Returns null when it is absent — never a stand-in. */
export function axtellSiteFromPayload(sitesPayload: unknown, seasonPayload: unknown): PublicSoilSite | null {
  const site = sitesOf(sitesPayload)
    .map(asRecord)
    .find((row) => row && String(row.name || '').trim() === SOIL_SITE_NAME);
  if (!site) return null;
  const lastReadAt = typeof site.last_read_at === 'string' && !Number.isNaN(Date.parse(site.last_read_at))
    ? new Date(site.last_read_at).toISOString()
    : null;
  if (!lastReadAt) return null;

  const latest = asList(site.latest).map((row) => {
    const r = asRecord(row);
    const depthIn = num(r?.depth_in);
    if (depthIn == null) return null;
    return { depthIn, tempF: num(r?.temp_f), waterPct: num(r?.water_pct) };
  }).filter((row): row is SoilReading => row != null);

  const seasonRow = sitesOf(seasonPayload)
    .map(asRecord)
    .find((row) => row && String(row.name || '').trim() === SOIL_SITE_NAME);
  const seasonDepths = asList(seasonRow?.depths_in).map(num).filter((d): d is number => d != null);
  const days = asList(seasonRow?.days).map(parseDay).filter((d): d is SoilDay => d != null)
    .filter((d) => d.date >= SOIL_DATA_START)
    .sort((a, b) => a.date.localeCompare(b.date));

  const series = asRecord(site.water_series);
  const waterDepths = asList(series?.depths_in).map(num).filter((d): d is number => d != null);
  const waterPoints = asList(series?.points).map((row) => {
    const p = asRecord(row);
    const t = typeof p?.t === 'string' && !Number.isNaN(Date.parse(p.t)) ? new Date(p.t).toISOString() : null;
    if (!t) return null;
    return { t, w: nums(p?.w) };
  }).filter((p): p is SoilPoint => p != null);

  const depthsIn = seasonDepths.length ? seasonDepths : latest.map((r) => r.depthIn);
  return {
    name: SOIL_SITE_NAME,
    lastReadAt,
    latest,
    depthsIn,
    waterDepths: waterDepths.length ? waterDepths : depthsIn,
    days,
    waterPoints,
  };
}

function blockKeys(endKey: string): string[] {
  const end = Date.parse(`${endKey}T12:00:00Z`);
  const start = Date.parse(`${SOIL_DATA_START}T12:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start) || end < start) return [];
  const out: string[] = [];
  for (let t = start; t <= end; t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

function parseYmd(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function axisFor(keys: string[], lastKey: string): SoilGridModel['axis'] {
  return keys.map((key, j) => {
    const age = Math.round((parseYmd(lastKey) - parseYmd(key)) / 86400000);
    const day = Number(key.slice(8, 10));
    const month = fmtBlockMonth.format(new Date(`${key}T12:00:00Z`));
    if (age === 0) return { day, month, today: true, start: false };
    if (j === 0 || (age >= 2 && (day === 1 || (day % 5 === 0 && day <= 25)))) {
      return { day, month: day === 1 || j === 0 ? month : null, today: false, start: j === 0 };
    }
    return { day: null, month: null, today: false, start: false };
  });
}

function dayLabel(key: string): string {
  return fmtBlockDay.format(new Date(`${key}T12:00:00Z`));
}

/** Index of the day or 6-hour block that contains the right edge, or the nearest one. */
export function edgeProbeIndex(rects: Array<{ left: number; right: number }>, edgeX: number): number {
  if (!rects.length) return -1;
  let nearest = 0;
  let nearestDist = Infinity;
  for (let i = 0; i < rects.length; i++) {
    const rect = rects[i];
    if (!(rect.right > rect.left)) continue;
    if (rect.left <= edgeX && rect.right >= edgeX) return i;
    const dist = rect.right < edgeX ? edgeX - rect.right : rect.left - edgeX;
    if (dist < nearestDist) {
      nearestDist = dist;
      nearest = i;
    }
  }
  return nearest;
}

function emptyGrid(quarters: boolean, keys: string[], lastKey: string, depths: number[]): SoilGridModel {
  const headers = keys.map((key) => ({ today: key === lastKey, rains: [] as number[], dateLabel: dayLabel(key) }));
  return {
    quarters,
    dayCount: keys.length,
    latestDate: dayLabel(lastKey),
    rows: depths.map((depthIn) => ({
      depthIn,
      latest: DASH,
      cells: keys.map(() => ({ blocks: [] })),
    })),
    headers,
    axis: axisFor(keys, lastKey),
    gradient: quarters ? gradient(WATER_STOPS, 18, 52) : gradient(BLOCK_STOPS, 20, 80),
    ticks: quarters ? ticks([20, 30, 40, 50], 18, 52, '%') : ticks([20, 32, 50, 65, 80], 20, 80, '\u00B0'),
  };
}

function buildTemperature(site: PublicSoilSite, keys: string[], lastKey: string): SoilGridModel | null {
  if (!site.depthsIn.length || !keys.length) return null;
  const byDate = new Map(site.days.map((d) => [d.date, d]));
  const newest = byDate.get(lastKey);
  const grid = emptyGrid(false, keys, lastKey, site.depthsIn);
  grid.rows = site.depthsIn.map((depthIn, i) => ({
    depthIn,
    latest: deg(newest ? newest.tAvg[i] ?? null : null),
    cells: keys.map((key) => {
      const day = byDate.get(key);
      const v = day ? day.tAvg[i] ?? null : null;
      const today = key === lastKey;
      return {
        blocks: [{
          color: isNum(v) ? blockColor(v) : null,
          today,
          mark: today && i === 0,
          value: deg(v),
        }],
      };
    }),
  }));
  return grid;
}

function buildMoisture(site: PublicSoilSite, keys: string[], lastKey: string, todayKey: string): SoilGridModel | null {
  if (!site.depthsIn.length || !keys.length) return null;
  const quarterNow = chicagoQuarter(site.lastReadAt);
  const depths = site.depthsIn;
  const index = depths.map((d) => site.waterDepths.indexOf(d));
  const sums: Record<string, Array<{ s: number; n: number }>> = {};
  const lasts: Record<string, Array<number | null>> = {};
  const points = site.waterPoints
    .filter((p) => p.t && Date.parse(p.t) >= DATA_START_MS)
    .slice()
    .sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  points.forEach((p) => {
    const id = blockOf(p.t);
    if (!sums[id]) sums[id] = depths.map(() => ({ s: 0, n: 0 }));
    if (!lasts[id]) lasts[id] = depths.map(() => null);
    index.forEach((wi, i) => {
      const v = wi >= 0 ? (p.w || [])[wi] : null;
      if (!isNum(v)) return;
      sums[id][i].s += v;
      sums[id][i].n += 1;
      lasts[id][i] = v;
    });
  });
  const currentId = `${todayKey}|${quarterNow}`;
  const read: Record<string, Array<number | null>> = {};
  Object.keys(sums).forEach((id) => {
    read[id] = id === currentId && lasts[id]
      ? lasts[id]
      : sums[id].map((b) => (b.n ? b.s / b.n : null));
  });
  const surface = site.waterDepths.indexOf(2);
  const rainSource = surface < 0
    ? []
    : surface === 0
      ? points
      : points.map((p) => ({ t: p.t, w: [p.w[surface] ?? null] }));
  const rainAt: Record<string, number[]> = {};
  rainBlocks(rainSource).forEach((id) => {
    const [day, q] = id.split('|');
    const quarter = Number(q);
    if (!day || !Number.isInteger(quarter)) return;
    (rainAt[day] = rainAt[day] || []).push(quarter);
  });
  const grid = emptyGrid(true, keys, lastKey, depths);
  grid.headers = keys.map((key) => ({
    today: key === lastKey,
    rains: rainAt[key] || [],
    dateLabel: dayLabel(key),
  }));
  grid.rows = depths.map((depthIn, i) => {
    const latest = site.latest.find((r) => r.depthIn === depthIn);
    return {
      depthIn,
      latest: pct(latest ? latest.waterPct : null),
      cells: keys.map((key) => ({
        blocks: [0, 1, 2, 3].map((q) => {
          const v = (read[`${key}|${q}`] || [])[i];
          const today = key === todayKey && q === quarterNow;
          return {
            color: isNum(v) ? waterColor(v) : null,
            today,
            mark: today && i === 0,
            value: pct(v),
          };
        }),
      })),
    };
  });
  return grid;
}

export function buildSoilPage(site: PublicSoilSite): SoilPageModel | null {
  if (!site.lastReadAt || Number.isNaN(Date.parse(site.lastReadAt))) return null;
  const when = formatSoilClock(site.lastReadAt);
  if (!when) return null;
  const surface = site.latest.find((r) => r.depthIn === 2) || null;
  const todayKey = chicagoDayKey(site.lastReadAt);
  const lastDay = site.days.length ? site.days[site.days.length - 1].date : todayKey;
  const lastKey = lastDay > todayKey ? lastDay : todayKey;
  const keys = blockKeys(lastKey);
  const todayRow = site.days.find((d) => d.date === todayKey) || null;
  const i = site.depthsIn.indexOf(2);
  const today = i >= 0 && todayRow && (isNum(todayRow.tHigh[i]) || isNum(todayRow.tAvg[i]) || isNum(todayRow.tLow[i]))
    ? { high: deg(todayRow.tHigh[i] ?? null), average: deg(todayRow.tAvg[i] ?? null), low: deg(todayRow.tLow[i] ?? null) }
    : null;
  const depths = site.latest.map((r) => ({
    depthIn: r.depthIn,
    temp: deg(r.tempF),
    tempColor: isNum(r.tempF) ? blockColor(r.tempF) : null,
    water: pct(r.waterPct),
    waterColor: isNum(r.waterPct) ? waterColor(r.waterPct) : null,
  }));
  return {
    name: site.name,
    lastReadAt: site.lastReadAt,
    when,
    currentTemp: deg(surface?.tempF ?? null),
    today,
    depths,
    temperature: buildTemperature(site, keys, lastKey),
    moisture: buildMoisture(site, keys, lastKey, todayKey),
  };
}
