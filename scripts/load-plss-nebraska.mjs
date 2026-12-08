#!/usr/bin/env node
/**
 * Load Nebraska PLSS townships and first divisions from the BLM National
 * PLSS CadNSDI MapServer into public.plss_townships / plss_first_divisions.
 *
 * Source:
 *   https://gis.blm.gov/arcgis/rest/services/Cadastral/BLM_Natl_PLSS_CadNSDI/MapServer
 *   Layer 1 PLSS Township (STATEABBR = 'NE')
 *   Layer 2 PLSS Section / first division (PLSSID LIKE 'NE%')
 *   The service states the grid incorporates NAD83. This script requests
 *   outSR=4269 and stores EPSG:4269. It does not store the service's
 *   publishing projection (EPSG:3857).
 *
 * Section acres in the database are computed later, in EPSG:5070
 * (NAD83 / Conus Albers), by public.field_legal_summary.
 *
 * Usage:
 *   node scripts/load-plss-nebraska.mjs
 *     Dry run. Prints counts and one sample. Writes nothing.
 *   PLSS_LOAD_CONFIRM=load-nebraska-plss DATABASE_URL=... \
 *     node scripts/load-plss-nebraska.mjs --apply
 *     Replaces the Nebraska grid. Refuses a Supabase host unless
 *     PLSS_LOAD_CONFIRM is set. Do not run --apply until the migration
 *     is applied and Ryan has approved the load.
 */

import { readFileSync } from 'node:fs';
import pg from 'pg';
import { assertDegrees, esriRingsToGeoJSON } from './plss-geo.mjs';

const SOURCE_NAME = 'BLM National PLSS CadNSDI';
const SOURCE_URL = 'https://gis.blm.gov/arcgis/rest/services/Cadastral/BLM_Natl_PLSS_CadNSDI/MapServer';
const PAGE = 1000;
const APPLY = process.argv.includes('--apply');

function supabaseCa() {
  try {
    const text = readFileSync(new URL('../lib/supabase/trusted-ca.ts', import.meta.url), 'utf8');
    const match = text.match(/-----BEGIN CERTIFICATE-----\\n[\s\S]+?-----END CERTIFICATE-----/);
    return match ? match[0].replace(/\\n/g, '\n') : undefined;
  } catch {
    return undefined;
  }
}

async function blmQuery(layer, params) {
  const url = new URL(`${SOURCE_URL}/${layer}/query`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`BLM layer ${layer} returned HTTP ${response.status}`);
  const body = await response.json();
  if (body.error) throw new Error(`BLM layer ${layer}: ${body.error.message || JSON.stringify(body.error)}`);
  return body;
}

async function count(layer, where) {
  const body = await blmQuery(layer, { where, returnCountOnly: 'true', f: 'json' });
  if (!Number.isInteger(body.count)) throw new Error(`BLM layer ${layer} count missing`);
  return body.count;
}

function integerAttr(value, label) {
  const n = Number.parseInt(String(value), 10);
  if (!Number.isInteger(n)) throw new Error(`Missing ${label}`);
  return n;
}

function fractionAttr(value) {
  const text = value == null || value === '' ? '0' : String(value);
  if (!['0', '1', '2', '3'].includes(text)) throw new Error(`Unexpected fraction ${text}`);
  return text;
}

function directionAttr(value, allowed) {
  const text = String(value || '').toUpperCase();
  if (!allowed.includes(text)) throw new Error(`Unexpected direction ${text}`);
  return text;
}

function geometryOf(feature) {
  const rings = feature.geometry?.rings;
  if (!rings?.length) throw new Error(`Feature ${feature.attributes?.PLSSID || ''} has no rings`);
  const geometry = esriRingsToGeoJSON(rings);
  assertDegrees(geometry);
  return geometry;
}

function mapTownship(feature, loadId) {
  const a = feature.attributes;
  return {
    plssid: String(a.PLSSID),
    load_id: loadId,
    stateabbr: String(a.STATEABBR),
    prinmercd: String(a.PRINMERCD),
    prinmer: String(a.PRINMER || ''),
    twnshpno: integerAttr(a.TWNSHPNO, 'TWNSHPNO'),
    twnshpfrac: fractionAttr(a.TWNSHPFRAC),
    twnshpdir: directionAttr(a.TWNSHPDIR, ['N', 'S']),
    rangeno: integerAttr(a.RANGENO, 'RANGENO'),
    rangefrac: fractionAttr(a.RANGEFRAC),
    rangedir: directionAttr(a.RANGEDIR, ['E', 'W']),
    twnshdpcd: a.TWNSHPDPCD == null || a.TWNSHPDPCD === '' ? null : String(a.TWNSHPDPCD),
    twnshplab: a.TWNSHPLAB == null ? null : String(a.TWNSHPLAB),
    geo: JSON.stringify(geometryOf(feature)),
  };
}

function mapSection(feature) {
  const a = feature.attributes;
  let sourceDate = null;
  if (a.SOURCEDATE != null && a.SOURCEDATE !== '') {
    const ms = Number(a.SOURCEDATE);
    if (Number.isFinite(ms)) sourceDate = new Date(ms).toISOString().slice(0, 10);
  }
  return {
    frstdivid: String(a.FRSTDIVID),
    plssid: String(a.PLSSID),
    frstdivtyp: String(a.FRSTDIVTYP || ''),
    frstdivtxt: a.FRSTDIVTXT == null ? null : String(a.FRSTDIVTXT),
    frstdivno: String(a.FRSTDIVNO ?? ''),
    frstdivdup: a.FRSTDIVDUP == null ? null : String(a.FRSTDIVDUP),
    frstdivlab: a.FRSTDIVLAB == null ? null : String(a.FRSTDIVLAB),
    source_date: sourceDate,
    geo: JSON.stringify(geometryOf(feature)),
  };
}

async function eachPage(layer, where, outFields, mapRow, onPage) {
  let offset = 0;
  let total = 0;
  for (;;) {
    const body = await blmQuery(layer, {
      where,
      outFields,
      returnGeometry: 'true',
      outSR: '4269',
      orderByFields: 'OBJECTID',
      resultOffset: String(offset),
      resultRecordCount: String(PAGE),
      f: 'json',
    });
    const features = body.features || [];
    if (!features.length) break;
    const rows = features.map(mapRow);
    await onPage(rows);
    total += rows.length;
    process.stdout.write(`\rlayer ${layer}: ${total}`);
    if (features.length < PAGE) break;
    offset += features.length;
  }
  process.stdout.write('\n');
  return total;
}

const geomSql = `extensions.ST_Multi(extensions.ST_CollectionExtract(extensions.ST_MakeValid(extensions.ST_SetSRID(extensions.ST_GeomFromGeoJSON(x.geo), 4269)), 3))::extensions.geometry(MultiPolygon, 4269)`;

async function insertTownships(client, rows) {
  await client.query(
    `INSERT INTO public.plss_townships (
       plssid, load_id, stateabbr, prinmercd, prinmer, twnshpno, twnshpfrac, twnshpdir,
       rangeno, rangefrac, rangedir, twnshdpcd, twnshplab, geom
     )
     SELECT x.plssid, x.load_id, x.stateabbr, x.prinmercd, x.prinmer, x.twnshpno, x.twnshpfrac, x.twnshpdir,
            x.rangeno, x.rangefrac, x.rangedir, x.twnshdpcd, x.twnshplab, ${geomSql}
     FROM jsonb_to_recordset($1::jsonb) AS x(
       plssid text, load_id bigint, stateabbr text, prinmercd text, prinmer text,
       twnshpno integer, twnshpfrac text, twnshpdir text, rangeno integer, rangefrac text,
       rangedir text, twnshdpcd text, twnshplab text, geo text
     )`,
    [JSON.stringify(rows)],
  );
}

async function insertSections(client, rows) {
  await client.query(
    `INSERT INTO public.plss_first_divisions (
       frstdivid, plssid, frstdivtyp, frstdivtxt, frstdivno, frstdivdup, frstdivlab, source_date, geom
     )
     SELECT x.frstdivid, x.plssid, x.frstdivtyp, x.frstdivtxt, x.frstdivno, x.frstdivdup, x.frstdivlab,
            x.source_date::date, ${geomSql}
     FROM jsonb_to_recordset($1::jsonb) AS x(
       frstdivid text, plssid text, frstdivtyp text, frstdivtxt text, frstdivno text,
       frstdivdup text, frstdivlab text, source_date text, geo text
     )`,
    [JSON.stringify(rows)],
  );
}

async function main() {
  const townshipCount = await count(1, "STATEABBR='NE'");
  const sectionCount = await count(2, "PLSSID LIKE 'NE%'");
  console.log(`${SOURCE_NAME}`);
  console.log(SOURCE_URL);
  console.log(`Nebraska townships: ${townshipCount}`);
  console.log(`Nebraska first divisions: ${sectionCount}`);
  console.log('Requested CRS: EPSG:4269 (NAD83). Area CRS used by the legal view: EPSG:5070.');

  const sample = await blmQuery(2, {
    where: "PLSSID LIKE 'NE%'",
    outFields: 'PLSSID,FRSTDIVNO,FRSTDIVTYP,FRSTDIVTXT',
    returnGeometry: 'true',
    outSR: '4269',
    resultRecordCount: '1',
    orderByFields: 'OBJECTID',
    f: 'json',
  });
  const sampleGeom = geometryOf(sample.features[0]);
  const attr = sample.features[0].attributes;
  console.log(`Sample ${attr.PLSSID} ${attr.FRSTDIVTXT || attr.FRSTDIVTYP} ${attr.FRSTDIVNO} ${sampleGeom.type}`);

  if (!APPLY) {
    console.log('Dry run. No database writes.');
    return;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL is required for --apply');
    process.exit(1);
  }
  const host = new URL(databaseUrl).hostname;
  if (host.includes('supabase') && process.env.PLSS_LOAD_CONFIRM !== 'load-nebraska-plss') {
    console.error('Refusing to write to Supabase. Set PLSS_LOAD_CONFIRM=load-nebraska-plss after the migration is applied.');
    process.exit(1);
  }
  console.log(`Writing to ${host}`);

  const ca = supabaseCa();
  const client = new pg.Client({
    connectionString: databaseUrl,
    ssl: host === 'localhost' || host === '127.0.0.1' ? false : { rejectUnauthorized: true, ca },
    application_name: 'acre-plss-load',
    statement_timeout: 120000,
  });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL search_path = public, extensions");
    await client.query("DELETE FROM public.plss_loads WHERE stateabbr = 'NE'");
    const inserted = await client.query(
      `INSERT INTO public.plss_loads (stateabbr, source_name, source_url, source_srid, area_srid, retrieved_at, township_count, section_count)
       VALUES ('NE', $1, $2, 4269, 5070, now(), $3, $4)
       RETURNING id`,
      [SOURCE_NAME, SOURCE_URL, townshipCount, sectionCount],
    );
    const loadId = inserted.rows[0].id;
    const loadedTownships = await eachPage(
      1,
      "STATEABBR='NE'",
      'STATEABBR,PRINMERCD,PRINMER,TWNSHPNO,TWNSHPFRAC,TWNSHPDIR,RANGENO,RANGEFRAC,RANGEDIR,TWNSHPDPCD,PLSSID,TWNSHPLAB',
      (feature) => mapTownship(feature, loadId),
      (rows) => insertTownships(client, rows),
    );
    const loadedSections = await eachPage(
      2,
      "PLSSID LIKE 'NE%'",
      'PLSSID,FRSTDIVID,FRSTDIVTYP,FRSTDIVTXT,FRSTDIVNO,FRSTDIVDUP,FRSTDIVLAB,SOURCEDATE',
      mapSection,
      (rows) => insertSections(client, rows),
    );
    if (loadedTownships !== townshipCount || loadedSections !== sectionCount) {
      throw new Error(`Count mismatch: townships ${loadedTownships}/${townshipCount}, sections ${loadedSections}/${sectionCount}`);
    }
    await client.query('ANALYZE public.plss_townships');
    await client.query('ANALYZE public.plss_first_divisions');
    await client.query('COMMIT');
    console.log(`Loaded ${loadedTownships} townships and ${loadedSections} first divisions.`);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Load failed');
  process.exit(1);
});
