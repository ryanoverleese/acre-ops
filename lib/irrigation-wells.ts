/**
 * Match Nebraska irrigation wells to a field boundary.
 * The state service is queried with an envelope, not the polygon: GeoJSON
 * rings are counter-clockwise, and ArcGIS treated those as holes.
 */

export const NEAR_WELL_FEET = 60;
/** 5,280 / 4. Wells farther than this are dropped. */
export const QUARTER_MILE_FEET = 1320;

const METERS_PER_DEG_LAT = 111_320;
const FEET_PER_METER = 3.280839895;

export type LngLat = [number, number];
export type Ring = LngLat[];

export interface RawWell {
  registration: string;
  status: string;
  use: string;
  lat: number;
  lng: number;
  gpm: number | null;
  staticFt: number | null;
  pumpingFt: number | null;
  year: number | null;
}

export interface ClassifiedWell {
  registration: string;
  gpm: number | null;
  staticFt: number | null;
  pumpingFt: number | null;
  year: number | null;
  inside: boolean;
  /** Feet from the boundary. Zero when the well is inside. */
  distanceFeet: number;
}

export interface WellMatch {
  mode: 'fill' | 'pick';
  chosen: ClassifiedWell | null;
  /** Shown before More. Inside wells, or wells within NEAR_WELL_FEET when none are inside. */
  near: ClassifiedWell[];
  /** The rest of the wells within a quarter mile. */
  more: ClassifiedWell[];
  /** True when nothing is within 60 ft, so the quarter-mile list starts open. */
  expanded: boolean;
}

export interface WellFill {
  flow: string | null;
  lift: string | null;
  staticNote: string | null;
}

type Geometry = { type?: string; coordinates?: unknown; geometry?: unknown };

function finite(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function positive(value: unknown): number | null {
  const n = finite(value);
  return n != null && n > 0 ? n : null;
}

export function isActiveStatus(status: string): boolean {
  return status.trim().toLowerCase().startsWith('active');
}

export function isIrrigationUse(use: string): boolean {
  return use.trim().toLowerCase() === 'irrigation';
}

export function completionYear(value: unknown): number | null {
  if (value == null || value === '') return null;
  const numeric = typeof value === 'number' ? value : Number(value);
  const ms = Number.isFinite(numeric) ? numeric : Date.parse(String(value));
  if (!Number.isFinite(ms)) return null;
  const year = new Date(ms).getUTCFullYear();
  return year >= 1800 && year <= 2100 ? year : null;
}

export function formatWellNumber(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** Flow from pump rate. Lift only from pumping level. Static is a label, not a guess. */
export function wellFill(well: {
  gpm: number | null;
  staticFt: number | null;
  pumpingFt: number | null;
}): WellFill {
  const flow = well.gpm != null && well.gpm > 0 ? formatWellNumber(well.gpm) : null;
  const lift = well.pumpingFt != null && well.pumpingFt > 0 ? formatWellNumber(well.pumpingFt) : null;
  const staticNote = lift == null && well.staticFt != null && well.staticFt > 0
    ? `Static ${formatWellNumber(well.staticFt)} ft`
    : null;
  return { flow, lift, staticNote };
}

export function parseArcGisAttributes(attributes: Record<string, unknown> | null | undefined): RawWell | null {
  if (!attributes) return null;
  const registration = typeof attributes.RegistrationNumber === 'string'
    ? attributes.RegistrationNumber.trim()
    : '';
  const lat = finite(attributes.Latitude);
  const lng = finite(attributes.Longitude);
  if (!registration || lat == null || lng == null) return null;
  return {
    registration,
    status: typeof attributes.Status === 'string' ? attributes.Status : '',
    use: typeof attributes.WellUseDescription === 'string' ? attributes.WellUseDescription : '',
    lat,
    lng,
    gpm: positive(attributes.PumpRate),
    staticFt: positive(attributes.StaticWaterLevel),
    pumpingFt: positive(attributes.PumpingWaterLevel),
    year: completionYear(attributes.CompletionDate),
  };
}

/** Active irrigation wells only. One row per registration; decommissioned copies are dropped. */
export function activeIrrigationWells(wells: RawWell[]): RawWell[] {
  const byRegistration = new Map<string, RawWell>();
  for (const well of wells) {
    if (!isActiveStatus(well.status) || !isIrrigationUse(well.use)) continue;
    const current = byRegistration.get(well.registration);
    if (!current || preferWell(well, current)) byRegistration.set(well.registration, well);
  }
  return [...byRegistration.values()];
}

function preferWell(next: RawWell, current: RawWell): boolean {
  const nextYear = next.year ?? -1;
  const currentYear = current.year ?? -1;
  if (nextYear !== currentYear) return nextYear > currentYear;
  if ((next.pumpingFt != null) !== (current.pumpingFt != null)) return next.pumpingFt != null;
  if ((next.gpm != null) !== (current.gpm != null)) return next.gpm != null;
  return false;
}

function position(value: unknown): LngLat | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const lng = Number(value[0]);
  const lat = Number(value[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return [lng, lat];
}

function ring(value: unknown): Ring | null {
  if (!Array.isArray(value)) return null;
  const points = value.map(position).filter((point): point is LngLat => point != null);
  return points.length >= 3 ? points : null;
}

/** Polygon and MultiPolygon, plus a Feature wrapper. Rings stay in GeoJSON order. */
export function geometryPolygons(geometry: unknown): Ring[][] {
  const value = unwrap(geometry);
  if (!value || typeof value !== 'object') return [];
  const record = value as Geometry;
  if (record.type === 'Polygon' && Array.isArray(record.coordinates)) {
    const polygon = record.coordinates.map(ring).filter((item): item is Ring => item != null);
    return polygon.length ? [polygon] : [];
  }
  if (record.type === 'MultiPolygon' && Array.isArray(record.coordinates)) {
    return record.coordinates.flatMap((polygon) => {
      if (!Array.isArray(polygon)) return [];
      const rings = polygon.map(ring).filter((item): item is Ring => item != null);
      return rings.length ? [rings] : [];
    });
  }
  return [];
}

function unwrap(geometry: unknown): unknown {
  if (!geometry || typeof geometry !== 'object') return geometry;
  const record = geometry as Geometry;
  if (record.type === 'Feature' && record.geometry && typeof record.geometry === 'object') {
    return record.geometry;
  }
  return geometry;
}

function pointInRing(lng: number, lat: number, points: Ring): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    const crosses = (yi > lat) !== (yj > lat)
      && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

function pointInPolygon(lng: number, lat: number, polygon: Ring[]): boolean {
  if (!polygon.length || !pointInRing(lng, lat, polygon[0])) return false;
  for (let i = 1; i < polygon.length; i += 1) {
    if (pointInRing(lng, lat, polygon[i])) return false;
  }
  return true;
}

export function geometryContains(geometry: unknown, lng: number, lat: number): boolean {
  return geometryPolygons(geometry).some((polygon) => pointInPolygon(lng, lat, polygon));
}

function project(lng: number, lat: number, originLng: number, originLat: number): [number, number] {
  const cos = Math.cos((originLat * Math.PI) / 180);
  return [
    (lng - originLng) * METERS_PER_DEG_LAT * cos,
    (lat - originLat) * METERS_PER_DEG_LAT,
  ];
}

function distanceToSegmentMeters(
  point: [number, number],
  start: [number, number],
  end: [number, number],
): number {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const length = dx * dx + dy * dy;
  const t = length === 0
    ? 0
    : Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / length));
  return Math.hypot(point[0] - (start[0] + t * dx), point[1] - (start[1] + t * dy));
}

export function distanceToGeometryFeet(geometry: unknown, lng: number, lat: number): number {
  const polygons = geometryPolygons(geometry);
  let best = Number.POSITIVE_INFINITY;
  for (const polygon of polygons) {
    for (const points of polygon) {
      const origin = points[0];
      const local = points.map(([ringLng, ringLat]) => project(ringLng, ringLat, origin[0], origin[1]));
      const well = project(lng, lat, origin[0], origin[1]);
      for (let i = 0; i < local.length; i += 1) {
        const next = local[(i + 1) % local.length];
        best = Math.min(best, distanceToSegmentMeters(well, local[i], next));
      }
    }
  }
  return best * FEET_PER_METER;
}

export function envelopeAround(geometry: unknown, bufferFeet: number): {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
} | null {
  const points = geometryPolygons(geometry).flat(2);
  if (!points.length || !(bufferFeet >= 0)) return null;
  let xmin = Infinity;
  let ymin = Infinity;
  let xmax = -Infinity;
  let ymax = -Infinity;
  for (const [lng, lat] of points) {
    xmin = Math.min(xmin, lng);
    xmax = Math.max(xmax, lng);
    ymin = Math.min(ymin, lat);
    ymax = Math.max(ymax, lat);
  }
  const midLat = (ymin + ymax) / 2;
  const dLat = bufferFeet / (METERS_PER_DEG_LAT * FEET_PER_METER);
  const cos = Math.cos((midLat * Math.PI) / 180);
  const dLng = cos === 0 ? dLat : dLat / cos;
  return { xmin: xmin - dLng, ymin: ymin - dLat, xmax: xmax + dLng, ymax: ymax + dLat };
}

export function classifyWells(geometry: unknown, wells: RawWell[]): ClassifiedWell[] {
  const classified: ClassifiedWell[] = [];
  for (const well of wells) {
    const inside = geometryContains(geometry, well.lng, well.lat);
    const distanceFeet = inside ? 0 : distanceToGeometryFeet(geometry, well.lng, well.lat);
    if (!inside && !(distanceFeet <= QUARTER_MILE_FEET)) continue;
    classified.push({
      registration: well.registration,
      gpm: well.gpm,
      staticFt: well.staticFt,
      pumpingFt: well.pumpingFt,
      year: well.year,
      inside,
      distanceFeet,
    });
  }
  return classified;
}

function byRegistration(a: ClassifiedWell, b: ClassifiedWell): number {
  return a.registration.localeCompare(b.registration);
}

function byDistance(a: ClassifiedWell, b: ClassifiedWell): number {
  return a.distanceFeet - b.distanceFeet || byRegistration(a, b);
}

/**
 * One well inside fills Flow and Lift. None inside lists wells within 60 ft,
 * with More for the rest of the quarter mile. Two or more inside lists those
 * wells, with the same More. An empty 60 ft list starts expanded.
 */
export function matchWells(wells: ClassifiedWell[]): WellMatch {
  const inside = wells.filter((well) => well.inside).sort(byRegistration);
  const outside = wells
    .filter((well) => !well.inside && well.distanceFeet <= QUARTER_MILE_FEET)
    .sort(byDistance);
  if (inside.length === 1) {
    return {
      mode: 'fill',
      chosen: inside[0],
      near: inside,
      more: outside,
      expanded: false,
    };
  }
  if (inside.length === 0) {
    const near = outside.filter((well) => well.distanceFeet <= NEAR_WELL_FEET);
    const more = outside.filter((well) => well.distanceFeet > NEAR_WELL_FEET);
    return {
      mode: 'pick',
      chosen: null,
      near,
      more,
      expanded: near.length === 0 && more.length > 0,
    };
  }
  return {
    mode: 'pick',
    chosen: null,
    near: inside,
    more: outside,
    expanded: false,
  };
}
