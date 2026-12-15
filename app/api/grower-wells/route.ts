import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { isAllOperationsSession } from '@/lib/grower-scope';
import { GROWER_COOKIE, readGrowerSession } from '@/lib/grower-session';
import {
  QUARTER_MILE_FEET,
  activeIrrigationWells,
  classifyWells,
  envelopeAround,
  matchWells,
  parseArcGisAttributes,
  type ClassifiedWell,
  type RawWell,
} from '@/lib/irrigation-wells';
import { findGrowerOperationForAdmin, readForGrowerScope } from '@/lib/supabase/grower-admin';
import {
  growerCurrentSeasonYear,
  listGrowerFieldsForSeason,
} from '@/lib/supabase/grower-fields';

export const dynamic = 'force-dynamic';

const ARC_QUERY = 'https://dweegis.nebraska.gov/weegis/rest/services/GroundwaterWellsExternal/FeatureServer/0/query';
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; wells: RawWell[] }>();

type FieldChoice = {
  id: number;
  name: string;
  operationId: number;
  operationName: string | null;
  acres: number | null;
};

function storedAcres(value: number | null): number | null {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

function publicWell(well: ClassifiedWell) {
  return {
    registration: well.registration,
    gpm: well.gpm,
    staticFt: well.staticFt,
    pumpingFt: well.pumpingFt,
    year: well.year,
    inside: well.inside,
    distanceFeet: Math.round(well.distanceFeet),
  };
}

async function fieldsForSession(session: NonNullable<Awaited<ReturnType<typeof readGrowerSession>>>) {
  const season = growerCurrentSeasonYear();
  const scoped = await readForGrowerScope(session, (operationId) => listGrowerFieldsForSeason(operationId, season));
  const fields: FieldChoice[] = [];
  for (const part of scoped.parts) {
    for (const field of part.value) {
      if (!field.boundary) continue;
      fields.push({
        id: field.id,
        name: field.name,
        operationId: part.operation?.id ?? session.operationId,
        operationName: part.operation?.name ?? null,
        acres: storedAcres(field.acres),
      });
    }
  }
  fields.sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
  return fields;
}

async function fetchEnvelope(envelope: { xmin: number; ymin: number; xmax: number; ymax: number }): Promise<RawWell[]> {
  const key = [envelope.xmin, envelope.ymin, envelope.xmax, envelope.ymax].map((n) => n.toFixed(4)).join(',');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.wells;
  const wells: RawWell[] = [];
  let offset = 0;
  for (let page = 0; page < 5; page += 1) {
    const url = new URL(ARC_QUERY);
    url.searchParams.set('f', 'json');
    url.searchParams.set('where', "Status LIKE 'Active%' AND WellUseDescription = 'Irrigation'");
    url.searchParams.set('geometry', `${envelope.xmin},${envelope.ymin},${envelope.xmax},${envelope.ymax}`);
    url.searchParams.set('geometryType', 'esriGeometryEnvelope');
    url.searchParams.set('inSR', '4326');
    url.searchParams.set('spatialRel', 'esriSpatialRelIntersects');
    url.searchParams.set('outFields', 'RegistrationNumber,Status,WellUseDescription,Latitude,Longitude,PumpRate,StaticWaterLevel,PumpingWaterLevel,CompletionDate');
    url.searchParams.set('returnGeometry', 'false');
    url.searchParams.set('resultRecordCount', '2000');
    url.searchParams.set('resultOffset', String(offset));
    const response = await fetch(url, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
    if (!response.ok) throw new Error('wells');
    const body = await response.json() as {
      error?: unknown;
      exceededTransferLimit?: boolean;
      features?: Array<{ attributes?: Record<string, unknown> }>;
    };
    if (body.error || !Array.isArray(body.features)) throw new Error('wells');
    for (const feature of body.features) {
      const well = parseArcGisAttributes(feature.attributes);
      if (well) wells.push(well);
    }
    if (!body.exceededTransferLimit || body.features.length === 0) break;
    offset += body.features.length;
  }
  const active = activeIrrigationWells(wells);
  cache.set(key, { at: Date.now(), wells: active });
  if (cache.size > 200) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }
  return active;
}

export async function GET(request: NextRequest) {
  const session = await readGrowerSession((await cookies()).get(GROWER_COOKIE)?.value);
  if (!session) return json({ error: 'Sign in with an authorized account' }, 401);
  try {
    const fields = await fieldsForSession(session);
    const fieldParam = request.nextUrl.searchParams.get('field');
    if (!fieldParam) return json({ fields });
    if (!/^[1-9]\d*$/.test(fieldParam)) return json({ error: 'Unknown field' }, 404);
    const fieldId = Number(fieldParam);
    const field = fields.find((item) => item.id === fieldId);
    if (!field) return json({ error: 'Unknown field' }, 404);
    if (isAllOperationsSession(session)) {
      const operation = await findGrowerOperationForAdmin(field.operationId);
      if (!operation) return json({ error: 'Unknown field' }, 404);
    }
    const season = growerCurrentSeasonYear();
    const rows = await listGrowerFieldsForSeason(field.operationId, season);
    const boundary = rows.find((row) => row.id === fieldId)?.boundary;
    if (!boundary) return json({ error: 'Unknown field' }, 404);
    const envelope = envelopeAround(boundary, QUARTER_MILE_FEET);
    if (!envelope) return json({ error: 'Unknown field' }, 404);
    const wells = await fetchEnvelope(envelope);
    const match = matchWells(classifyWells(boundary, wells));
    return json({
      mode: match.mode,
      expanded: match.expanded,
      chosen: match.chosen ? publicWell(match.chosen) : null,
      near: match.near.map(publicWell),
      more: match.more.map(publicWell),
    });
  } catch {
    return json({ unavailable: true }, 503);
  }
}
