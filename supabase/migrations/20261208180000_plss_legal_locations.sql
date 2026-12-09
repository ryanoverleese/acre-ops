-- Nebraska PLSS legal locations, plus a user-entered irrigation allocation.
-- Not applied to production by this commit. Do not run it against the live
-- project from this change. Ryan applies it, then loads the grid with
-- scripts/load-plss-nebraska.mjs.
--
-- Source (loaded by that script, not by this migration):
--   BLM National PLSS CadNSDI MapServer
--   https://gis.blm.gov/arcgis/rest/services/Cadastral/BLM_Natl_PLSS_CadNSDI/MapServer
--   Township layer 1, First Division (section) layer 2, STATEABBR / PLSSID Nebraska.
--   The service states the grid incorporates NAD83. Coordinates are requested
--   as outSR=4269 and stored as EPSG:4269. The service's publishing SR is
--   EPSG:3857; that projection is not stored.
--   Nebraska first-division features are sections (FRSTDIVTYP SN). Per-feature
--   SOURCEDATE is null in this service, so the load records the retrieval time.
--
-- Field boundaries stay as published: public.field_boundaries.geometry is
-- GeoJSON jsonb, CRS EPSG:4326, axis order lon/lat (enforced by checks).
-- Overlay and section acres transform both inputs to EPSG:5070
-- (NAD83 / Conus Albers), an equal-area projection in meters.
-- Acres = area_m2 / 4046.8564224 (international acre; same constant as
-- field_boundary_geojson_acres). On PostGIS 3.3 / PROJ 9.7, ST_Transform
-- between EPSG:4269 and EPSG:4326 is a null datum shift. The overlay uses
-- that pipeline explicitly; it does not invent section lines.
-- Pieces under 0.05 acres are dropped (shared-edge numeric dust).
-- A field with no boundary, or no remaining overlap, has a null legal
-- description. Nothing is copied from fields.plss_*.

BEGIN;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;

-- User-entered inches allowed per year. Null means not set. Never computed.
ALTER TABLE public.fields
  ADD COLUMN allocation_in_per_year numeric(6,2);

ALTER TABLE public.fields
  ADD CONSTRAINT fields_allocation_in_per_year_nonnegative
  CHECK (allocation_in_per_year IS NULL OR allocation_in_per_year >= 0);

COMMENT ON COLUMN public.fields.allocation_in_per_year IS
  'User-entered irrigation allocation, inches allowed per year. Null means not set. Never computed or guessed.';

-- fields_calculated was created as SELECT f.*, so Postgres froze the column
-- list. Recreate it so allocation_in_per_year is visible to office reads.
-- ai_ufid stays the same formula as 20261202205220_field_retirement.sql.
DROP VIEW public.fields_calculated;
CREATE VIEW public.fields_calculated
WITH (security_invoker = true) AS
SELECT f.*,
       concat(
           right(left('FJKRTXY2345679', (mod(coalesce(f.baserow_id, f.id), 14) + 1)::integer), 1),
           right(left('FJKRTXY2345679', (mod(coalesce(f.baserow_id, f.id) / 14, 14) + 1)::integer), 1),
           right(left('FJKRTXY2345679', (mod(coalesce(f.baserow_id, f.id) / 196, 14) + 1)::integer), 1),
           right(left('JKRTXY2345679', (mod(coalesce(f.baserow_id, f.id) / 2744, 14) + 1)::integer), 1)
       ) AS ai_ufid
FROM public.fields AS f;

COMMENT ON COLUMN public.fields_calculated.ai_ufid IS
  'Inventory formula using original Baserow row_id for imports; calculated, never stored.';

REVOKE ALL ON public.fields_calculated
  FROM PUBLIC, anon, authenticated, service_role;

-- One retrieval of the Nebraska CadNSDI grid. Reloading deletes the prior
-- Nebraska load and the townships/sections that cascade from it.
CREATE TABLE public.plss_loads (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  stateabbr text NOT NULL CHECK (stateabbr = 'NE'),
  source_name text NOT NULL,
  source_url text NOT NULL,
  source_srid integer NOT NULL CHECK (source_srid = 4269),
  area_srid integer NOT NULL CHECK (area_srid = 5070),
  retrieved_at timestamptz NOT NULL,
  township_count integer NOT NULL CHECK (township_count >= 0),
  section_count integer NOT NULL CHECK (section_count >= 0)
);

COMMENT ON TABLE public.plss_loads IS
  'One BLM CadNSDI retrieval for Nebraska. source_srid 4269 is NAD83 geographic. area_srid 5070 is the equal-area CRS used for section acres.';

CREATE TABLE public.plss_townships (
  plssid text PRIMARY KEY CHECK (plssid ~ '^NE[0-9A-Z]+$'),
  load_id bigint NOT NULL REFERENCES public.plss_loads(id) ON DELETE CASCADE,
  stateabbr text NOT NULL CHECK (stateabbr = 'NE'),
  prinmercd text NOT NULL,
  prinmer text NOT NULL,
  twnshpno integer NOT NULL CHECK (twnshpno > 0 AND twnshpno < 1000),
  twnshpfrac text NOT NULL CHECK (twnshpfrac IN ('0', '1', '2', '3')),
  twnshpdir text NOT NULL CHECK (twnshpdir IN ('N', 'S')),
  rangeno integer NOT NULL CHECK (rangeno > 0 AND rangeno < 1000),
  rangefrac text NOT NULL CHECK (rangefrac IN ('0', '1', '2', '3')),
  rangedir text NOT NULL CHECK (rangedir IN ('E', 'W')),
  twnshdpcd text,
  twnshplab text,
  geom extensions.geometry(MultiPolygon, 4269) NOT NULL
);

COMMENT ON TABLE public.plss_townships IS
  'BLM PLSS townships for Nebraska, EPSG:4269. plssid is the BLM township identifier.';

CREATE INDEX plss_townships_geom_idx ON public.plss_townships USING gist (geom);
CREATE INDEX plss_townships_load_id_idx ON public.plss_townships (load_id);

CREATE TABLE public.plss_first_divisions (
  frstdivid text PRIMARY KEY,
  plssid text NOT NULL REFERENCES public.plss_townships(plssid) ON DELETE CASCADE,
  frstdivtyp text NOT NULL,
  frstdivtxt text,
  frstdivno text NOT NULL,
  frstdivdup text,
  frstdivlab text,
  source_date date,
  geom extensions.geometry(MultiPolygon, 4269) NOT NULL
);

COMMENT ON TABLE public.plss_first_divisions IS
  'BLM PLSS first divisions (sections, and any other first-division type the service returns) for Nebraska, EPSG:4269.';

CREATE INDEX plss_first_divisions_geom_idx ON public.plss_first_divisions USING gist (geom);
CREATE INDEX plss_first_divisions_plssid_idx ON public.plss_first_divisions (plssid);

ALTER TABLE public.plss_loads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plss_townships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plss_first_divisions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.plss_loads FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.plss_townships FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.plss_first_divisions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.plss_loads, public.plss_townships, public.plss_first_divisions TO service_role;

-- GeoJSON jsonb (EPSG:4326) → geometry. Null when the value is not a polygon.
CREATE OR REPLACE FUNCTION public.field_boundary_geom(geom jsonb)
RETURNS extensions.geometry
LANGUAGE plpgsql
STABLE
PARALLEL SAFE
SET search_path = pg_catalog, public, extensions
AS $$
BEGIN
  IF geom IS NULL OR jsonb_typeof(geom) <> 'object' THEN
    RETURN NULL;
  END IF;
  RETURN extensions.ST_Multi(
    extensions.ST_CollectionExtract(
      extensions.ST_MakeValid(
        extensions.ST_SetSRID(extensions.ST_GeomFromGeoJSON(geom::text), 4326)
      ),
      3
    )
  );
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

-- Equal-area overlap in acres. Inputs keep their own SRIDs (field 4326, PLSS 4269).
CREATE OR REPLACE FUNCTION public.plss_overlap_acres(
  field_geom extensions.geometry,
  section_geom extensions.geometry
) RETURNS numeric
LANGUAGE plpgsql
STABLE
PARALLEL SAFE
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  area_m2 double precision;
BEGIN
  IF field_geom IS NULL OR section_geom IS NULL THEN
    RETURN NULL;
  END IF;
  area_m2 := extensions.ST_Area(
    extensions.ST_Intersection(
      extensions.ST_MakeValid(extensions.ST_Transform(field_geom, 5070)),
      extensions.ST_MakeValid(extensions.ST_Transform(section_geom, 5070))
    )
  );
  IF area_m2 IS NULL OR area_m2 <= 0 THEN
    RETURN 0;
  END IF;
  RETURN round((area_m2 / 4046.8564224)::numeric, 2);
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.plss_section_label(
  frstdivtyp text,
  frstdivtxt text,
  frstdivno text,
  frstdivdup text,
  frstdivlab text
) RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT
    CASE
      WHEN upper(btrim(coalesce(frstdivtyp, ''))) IN ('S', 'SN')
        OR lower(btrim(coalesce(frstdivtxt, ''))) = 'section'
      THEN 'Sec ' || coalesce(nullif(ltrim(btrim(frstdivno), '0'), ''), btrim(frstdivno))
      WHEN btrim(coalesce(frstdivtxt, '')) <> ''
      THEN btrim(frstdivtxt) || ' ' || coalesce(nullif(ltrim(btrim(frstdivno), '0'), ''), btrim(frstdivno))
      ELSE coalesce(nullif(btrim(frstdivlab), ''), btrim(frstdivno))
    END
    || CASE
      WHEN frstdivdup IS NOT NULL AND btrim(frstdivdup) NOT IN ('', '0') THEN btrim(frstdivdup)
      ELSE ''
    END
$$;

CREATE OR REPLACE FUNCTION public.plss_fraction_text(frac text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT CASE frac
    WHEN '1' THEN ' 1/4'
    WHEN '2' THEN ' 1/2'
    WHEN '3' THEN ' 3/4'
    ELSE ''
  END
$$;

CREATE OR REPLACE FUNCTION public.plss_township_label(
  twnshpno integer,
  twnshpfrac text,
  twnshpdir text,
  rangeno integer,
  rangefrac text,
  rangedir text,
  twnshdpcd text,
  prinmercd text,
  prinmer text
) RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT
    'T' || twnshpno::text || public.plss_fraction_text(twnshpfrac) || twnshpdir
    || CASE
         WHEN twnshdpcd IS NOT NULL AND btrim(twnshdpcd) NOT IN ('', '0') THEN ' ' || btrim(twnshdpcd)
         ELSE ''
       END
    || ', R' || rangeno::text || public.plss_fraction_text(rangefrac) || rangedir
    || ', '
    || CASE
         WHEN prinmercd IN ('06', '6') THEN '6th PM'
         WHEN right(coalesce(prinmer, ''), 8) = 'Meridian'
           THEN regexp_replace(prinmer, ' Meridian$', ' PM')
         ELSE coalesce(prinmer, '')
       END
$$;

-- One row: legal text, how many sections, and the per-section acres.
-- legal_description is null when nothing overlaps by at least 0.05 acres.
CREATE OR REPLACE FUNCTION public.field_legal_summary(geom jsonb)
RETURNS TABLE (legal_description text, part_count integer, parts jsonb)
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path = pg_catalog, public, extensions
AS $$
  WITH fg AS (
    SELECT public.field_boundary_geom(geom) AS g
  ),
  raw AS (
    SELECT
      public.plss_section_label(s.frstdivtyp, s.frstdivtxt, s.frstdivno, s.frstdivdup, s.frstdivlab) AS section_label,
      public.plss_township_label(
        t.twnshpno, t.twnshpfrac, t.twnshpdir,
        t.rangeno, t.rangefrac, t.rangedir,
        t.twnshdpcd, t.prinmercd, t.prinmer
      ) AS township_label,
      t.plssid,
      public.plss_overlap_acres(fg.g, s.geom) AS acres
    FROM fg
    JOIN public.plss_first_divisions AS s
      ON fg.g IS NOT NULL
     AND s.geom && extensions.ST_Transform(fg.g, 4269)
    JOIN public.plss_townships AS t
      ON t.plssid = s.plssid
  ),
  kept AS (
    SELECT * FROM raw WHERE acres >= 0.05
  ),
  counted AS (
    SELECT *, (count(*) OVER ()) > 1 AS multi FROM kept
  ),
  grouped AS (
    SELECT
      plssid,
      max(township_label) AS township_label,
      sum(acres) AS grp_acres,
      string_agg(
        section_label || CASE
          WHEN multi THEN ' (' || to_char(acres, 'FM999990.0') || ' ac)'
          ELSE ''
        END,
        ', ' ORDER BY acres DESC, section_label
      ) AS secs
    FROM counted
    GROUP BY plssid
  )
  SELECT
    (SELECT string_agg(secs || ', ' || township_label, '; ' ORDER BY grp_acres DESC, township_label) FROM grouped),
    (SELECT count(*)::integer FROM kept),
    (SELECT coalesce(jsonb_agg(jsonb_build_object(
       'section', section_label,
       'township', township_label,
       'acres', acres
     ) ORDER BY acres DESC), '[]'::jsonb) FROM kept);
$$;

CREATE OR REPLACE VIEW public.field_legal_locations
WITH (security_invoker = true) AS
SELECT
  f.id AS field_id,
  summary.legal_description,
  summary.part_count,
  summary.parts,
  CASE WHEN cent.p IS NULL THEN NULL ELSE extensions.ST_Y(cent.p) END AS centroid_lat,
  CASE WHEN cent.p IS NULL THEN NULL ELSE extensions.ST_X(cent.p) END AS centroid_lng
FROM public.fields AS f
LEFT JOIN public.field_boundaries AS fb ON fb.field_id = f.id
LEFT JOIN LATERAL public.field_legal_summary(fb.geometry) AS summary ON true
LEFT JOIN LATERAL (
  SELECT extensions.ST_Transform(
    extensions.ST_Centroid(
      extensions.ST_Transform(public.field_boundary_geom(fb.geometry), 5070)
    ),
    4326
  ) AS p
) AS cent ON public.field_boundary_geom(fb.geometry) IS NOT NULL;

COMMENT ON VIEW public.field_legal_locations IS
  'Read-only PLSS location from the current field boundary. Null legal_description when the boundary is missing or no section overlap reaches 0.05 acres. Centroid is the EPSG:5070 center of mass, returned as EPSG:4326 longitude/latitude. Section acres use EPSG:5070 / 4046.8564224. Does not read fields.plss_*.';

REVOKE ALL ON FUNCTION public.field_boundary_geom(jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.plss_overlap_acres(extensions.geometry, extensions.geometry) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.plss_section_label(text, text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.plss_fraction_text(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.plss_township_label(integer, text, text, integer, text, text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.field_legal_summary(jsonb) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.field_boundary_geom(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.plss_overlap_acres(extensions.geometry, extensions.geometry) TO service_role;
GRANT EXECUTE ON FUNCTION public.plss_section_label(text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.plss_fraction_text(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.plss_township_label(integer, text, text, integer, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.field_legal_summary(jsonb) TO service_role;

REVOKE ALL ON public.field_legal_locations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.field_legal_locations TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'acre_grower') THEN
    EXECUTE 'REVOKE ALL ON public.fields_calculated FROM acre_grower';
    EXECUTE 'REVOKE ALL ON public.plss_loads, public.plss_townships, public.plss_first_divisions, public.field_legal_locations FROM acre_grower';
    EXECUTE 'REVOKE ALL ON FUNCTION public.field_boundary_geom(jsonb) FROM acre_grower';
    EXECUTE 'REVOKE ALL ON FUNCTION public.plss_overlap_acres(extensions.geometry, extensions.geometry) FROM acre_grower';
    EXECUTE 'REVOKE ALL ON FUNCTION public.plss_section_label(text, text, text, text, text) FROM acre_grower';
    EXECUTE 'REVOKE ALL ON FUNCTION public.plss_fraction_text(text) FROM acre_grower';
    EXECUTE 'REVOKE ALL ON FUNCTION public.plss_township_label(integer, text, text, integer, text, text, text, text, text) FROM acre_grower';
    EXECUTE 'REVOKE ALL ON FUNCTION public.field_legal_summary(jsonb) FROM acre_grower';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'acre_grower_preview') THEN
    EXECUTE 'REVOKE ALL ON public.fields_calculated FROM acre_grower_preview';
    EXECUTE 'REVOKE ALL ON public.plss_loads, public.plss_townships, public.plss_first_divisions, public.field_legal_locations FROM acre_grower_preview';
    EXECUTE 'REVOKE ALL ON FUNCTION public.field_boundary_geom(jsonb) FROM acre_grower_preview';
    EXECUTE 'REVOKE ALL ON FUNCTION public.plss_overlap_acres(extensions.geometry, extensions.geometry) FROM acre_grower_preview';
    EXECUTE 'REVOKE ALL ON FUNCTION public.plss_section_label(text, text, text, text, text) FROM acre_grower_preview';
    EXECUTE 'REVOKE ALL ON FUNCTION public.plss_fraction_text(text) FROM acre_grower_preview';
    EXECUTE 'REVOKE ALL ON FUNCTION public.plss_township_label(integer, text, text, integer, text, text, text, text, text) FROM acre_grower_preview';
    EXECUTE 'REVOKE ALL ON FUNCTION public.field_legal_summary(jsonb) FROM acre_grower_preview';
  END IF;
END $$;

COMMIT;
