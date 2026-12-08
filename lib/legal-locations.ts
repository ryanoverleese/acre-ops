import 'server-only';
import { query } from '@/lib/supabase/database';
import { positiveId } from '@/lib/supabase/registry';

export type LegalReportField = {
  id: number;
  name: string;
  legal: string | null;
  acres: number | null;
  latitude: number | null;
  longitude: number | null;
  allocationInPerYear: number | null;
  geometry: { type: string; coordinates: unknown } | null;
};

type RawField = {
  id: number | string;
  name: string | null;
  acres: number | string | null;
  allocation_in_per_year: number | string | null;
  geometry: { type?: string; coordinates?: unknown } | string | null;
  latitude: number | string | null;
  longitude: number | string | null;
  legal_description: string | null;
};

function num(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function relationExists(name: string): Promise<boolean> {
  const rows = await query<{ ok: boolean }>(
    'SELECT to_regclass($1) IS NOT NULL AS ok',
    [`public.${name}`],
  );
  return rows[0]?.ok === true;
}

export async function allocationColumnReady(): Promise<boolean> {
  const rows = await query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'fields'
         AND column_name = 'allocation_in_per_year'
     ) AS ok`,
  );
  return rows[0]?.ok === true;
}

const CENTROID = `
LEFT JOIN LATERAL (
  SELECT
    round(extensions.ST_Y(p)::numeric, 6)::float8 AS latitude,
    round(extensions.ST_X(p)::numeric, 6)::float8 AS longitude
  FROM (
    SELECT extensions.ST_Transform(
      extensions.ST_Centroid(
        extensions.ST_Transform(
          extensions.ST_MakeValid(
            extensions.ST_SetSRID(extensions.ST_GeomFromGeoJSON(fb.geometry::text), 4326)
          ),
          5070
        )
      ),
      4326
    ) AS p
    WHERE fb.geometry IS NOT NULL
  ) projected
) cent ON true`;

function geometryOf(value: RawField['geometry']): LegalReportField['geometry'] {
  const parsed = typeof value === 'string' ? JSON.parse(value) as RawField['geometry'] : value;
  if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') return null;
  if (parsed.type !== 'Polygon' && parsed.type !== 'MultiPolygon') return null;
  return { type: parsed.type, coordinates: parsed.coordinates };
}

function mapRow(row: RawField): LegalReportField {
  return {
    id: Number(row.id),
    name: (row.name || '').trim() || 'Field',
    legal: row.legal_description?.trim() || null,
    acres: num(row.acres) == null ? null : Math.round(Number(row.acres) * 100) / 100,
    latitude: num(row.latitude),
    longitude: num(row.longitude),
    allocationInPerYear: num(row.allocation_in_per_year),
    geometry: geometryOf(row.geometry),
  };
}

async function selectFields(whereSql: string, values: unknown[], includeRetired: boolean): Promise<LegalReportField[]> {
  const [hasView, hasAllocation] = await Promise.all([
    relationExists('field_legal_locations'),
    allocationColumnReady(),
  ]);
  const allocationSql = hasAllocation ? 'f.allocation_in_per_year' : 'NULL::numeric';
  const legalJoin = hasView
    ? 'LEFT JOIN public.field_legal_locations loc ON loc.field_id = f.id'
    : '';
  const legalSql = hasView ? 'loc.legal_description' : 'NULL::text';
  const retired = includeRetired ? '' : 'AND f.retired_at IS NULL';
  const rows = await query<RawField>(
    `SELECT f.id,
            f.name,
            COALESCE(fb.acres, f.acres) AS acres,
            ${allocationSql} AS allocation_in_per_year,
            fb.geometry,
            cent.latitude,
            cent.longitude,
            ${legalSql} AS legal_description
     FROM public.fields f
     LEFT JOIN public.field_boundaries fb ON fb.field_id = f.id
     ${CENTROID}
     ${legalJoin}
     WHERE ${whereSql}
       ${retired}
     ORDER BY f.name, f.id`,
    values,
  );
  return rows.map(mapRow);
}

const OPERATION_FIELDS = `
EXISTS (
  SELECT 1
  FROM public.field_billing_entities fbe
  JOIN public.contact_billing_entities cbe ON cbe.billing_entity_id = fbe.billing_entity_id
  JOIN public.contact_operations co ON co.contact_id = cbe.contact_id
  WHERE fbe.field_id = f.id
    AND co.operation_id = $1
)`;

export async function loadLegalReport(operationId: number, fieldIds?: number[]): Promise<LegalReportField[]> {
  const operation = positiveId(operationId);
  if (!fieldIds) return selectFields(OPERATION_FIELDS, [operation], false);
  const ids = [...new Set(fieldIds.map((id) => positiveId(id)))];
  if (!ids.length) return [];
  return selectFields(`${OPERATION_FIELDS} AND f.id = ANY($2::bigint[])`, [operation, ids], false);
}

export async function loadFieldLegal(fieldId: number): Promise<string | null> {
  const rows = await selectFields('f.id = $1', [positiveId(fieldId)], true);
  return rows[0]?.legal ?? null;
}
