import 'server-only';
import { unstable_cache } from 'next/cache';
import { query } from './database';
import { axtellSiteFromPayload, buildSoilPage, type SoilPageModel } from '@/lib/soil-temps';

/**
 * Read-only regional soil series. public.soil_public_sites and
 * public.soil_public_season are the same functions acreinsights.com/api/soil
 * calls. They return only active public sites (name, location label, readings)
 * and never latitude, longitude, or a field id. No writes, no schema changes.
 * The grower role cannot see the base tables, so this uses the office pool.
 */
async function readPublicSoil(): Promise<{ sites: unknown; season: unknown }> {
  const rows = await query<{ sites: unknown; season: unknown }>(
    `SELECT public.soil_public_sites($1::integer) AS sites,
            public.soil_public_season($2::integer) AS season`,
    [366, 400],
  );
  return rows[0] ?? { sites: null, season: null };
}

export function loadAxtellSoilModel(): Promise<SoilPageModel | null> {
  return unstable_cache(async () => {
    const row = await readPublicSoil();
    const site = axtellSiteFromPayload(row.sites, row.season);
    return site ? buildSoilPage(site) : null;
  }, ['acre-soil-axtell-v1'], { revalidate: 600 })();
}
