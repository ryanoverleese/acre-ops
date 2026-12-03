-- Retire a field, optionally recording the field it was merged into.
--
-- retired_at is null while the field is active. A merge always retires the
-- source and points merged_into_field_id at the surviving field. Probes,
-- seasons, readings, removals, and boundaries stay on the old field id.
--
-- Guards: no self-merge, no merge into a retired field, no cycles.
-- New seasons and new probe assignments cannot be added to a retired field.
-- Existing rows are left in place.
--
-- Office staff call public.retire_field through the postgres role. The
-- function checks the actor is an active user who is not an installer, then
-- writes field_retirement_log in the same transaction.
--
-- Grower views omit retired fields. acre_grower still has no access to
-- public.fields or the audit table.
--
-- Not applied to any database by this commit. Do not run it against production
-- from this change.

BEGIN;

ALTER TABLE public.fields
  ADD COLUMN retired_at timestamptz,
  ADD COLUMN retired_reason text,
  ADD COLUMN merged_into_field_id bigint;

COMMENT ON COLUMN public.fields.retired_at IS
  'When the field left active use. Null means the field is active.';
COMMENT ON COLUMN public.fields.retired_reason IS
  'Optional office note recorded with the retirement.';
COMMENT ON COLUMN public.fields.merged_into_field_id IS
  'Surviving field when this field was merged. Null when retired without a merge, or while the field is active.';

ALTER TABLE public.fields
  ADD CONSTRAINT fields_merged_into_field_id_fkey
  FOREIGN KEY (merged_into_field_id) REFERENCES public.fields (id) ON DELETE RESTRICT;

ALTER TABLE public.fields
  ADD CONSTRAINT fields_no_self_merge
  CHECK (merged_into_field_id IS NULL OR merged_into_field_id <> id);

ALTER TABLE public.fields
  ADD CONSTRAINT fields_merge_requires_retired
  CHECK (merged_into_field_id IS NULL OR retired_at IS NOT NULL);

ALTER TABLE public.fields
  ADD CONSTRAINT fields_retired_reason_len
  CHECK (retired_reason IS NULL OR char_length(retired_reason) <= 500);

-- Postgres does not index foreign keys. The partial index covers the merge
-- lookup ("which fields merged into this one") without indexing every active row.
CREATE INDEX fields_merged_into_field_id_idx
  ON public.fields (merged_into_field_id)
  WHERE merged_into_field_id IS NOT NULL;

-- fields_calculated was created as SELECT f.*, so Postgres froze the old column
-- list. Recreate it so retired_at, retired_reason, and merged_into_field_id
-- are visible to office reads. ai_ufid stays the same formula.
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
  FROM PUBLIC, anon, authenticated, service_role, acre_grower;

CREATE OR REPLACE FUNCTION public.fields_reject_bad_merge()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  hop_id bigint;
  hop_into bigint;
  hop_retired timestamptz;
  steps integer := 0;
BEGIN
  IF NEW.merged_into_field_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.merged_into_field_id = NEW.id THEN
    RAISE EXCEPTION 'A field cannot merge into itself'
      USING ERRCODE = '23514';
  END IF;

  hop_id := NEW.merged_into_field_id;
  WHILE hop_id IS NOT NULL LOOP
    IF hop_id = NEW.id THEN
      RAISE EXCEPTION 'A field merge cannot form a cycle'
        USING ERRCODE = '23514';
    END IF;
    SELECT f.merged_into_field_id, f.retired_at
      INTO hop_into, hop_retired
      FROM public.fields AS f
     WHERE f.id = hop_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Merge target was not found'
        USING ERRCODE = '23503';
    END IF;
    -- The immediate target, and any later hop, must still be active.
    IF hop_retired IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot merge into a retired field'
        USING ERRCODE = '23514';
    END IF;
    hop_id := hop_into;
    steps := steps + 1;
    IF steps > 32 THEN
      RAISE EXCEPTION 'A field merge cannot form a cycle'
        USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fields_reject_bad_merge()
  FROM PUBLIC, anon, authenticated, service_role, acre_grower;

CREATE TRIGGER fields_reject_bad_merge
  BEFORE INSERT OR UPDATE OF retired_at, retired_reason, merged_into_field_id
  ON public.fields
  FOR EACH ROW
  EXECUTE FUNCTION public.fields_reject_bad_merge();

CREATE OR REPLACE FUNCTION public.field_seasons_block_retired()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.field_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.fields AS f
     WHERE f.id = NEW.field_id AND f.retired_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Cannot add a season to a retired field'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.field_seasons_block_retired()
  FROM PUBLIC, anon, authenticated, service_role, acre_grower;

CREATE TRIGGER field_seasons_block_retired
  BEFORE INSERT ON public.field_seasons
  FOR EACH ROW
  EXECUTE FUNCTION public.field_seasons_block_retired();

CREATE OR REPLACE FUNCTION public.probe_assignments_block_retired()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.field_season_id IS NOT NULL AND EXISTS (
    SELECT 1
      FROM public.field_seasons AS fs
      JOIN public.fields AS f ON f.id = fs.field_id
     WHERE fs.id = NEW.field_season_id
       AND f.retired_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Cannot assign a probe on a retired field'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.probe_assignments_block_retired()
  FROM PUBLIC, anon, authenticated, service_role, acre_grower;

CREATE TRIGGER probe_assignments_block_retired
  BEFORE INSERT ON public.probe_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.probe_assignments_block_retired();

-- Office audit of retire / merge. Same access as other office tables:
-- RLS on, no browser grants, postgres role reads and writes.
CREATE TABLE public.field_retirement_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  field_id bigint NOT NULL REFERENCES public.fields (id) ON DELETE RESTRICT,
  field_name text NOT NULL,
  merged_into_field_id bigint REFERENCES public.fields (id) ON DELETE RESTRICT,
  merged_into_name text,
  retired_reason text,
  actor_user_id bigint NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  actor_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT field_retirement_log_field_positive CHECK (field_id > 0),
  CONSTRAINT field_retirement_log_target_positive CHECK (merged_into_field_id IS NULL OR merged_into_field_id > 0),
  CONSTRAINT field_retirement_log_actor_positive CHECK (actor_user_id > 0),
  CONSTRAINT field_retirement_log_no_self_merge CHECK (merged_into_field_id IS NULL OR merged_into_field_id <> field_id),
  CONSTRAINT field_retirement_log_names_len CHECK (
    char_length(field_name) BETWEEN 1 AND 300
    AND char_length(actor_name) BETWEEN 1 AND 200
    AND (merged_into_name IS NULL OR char_length(merged_into_name) BETWEEN 1 AND 300)
    AND (retired_reason IS NULL OR char_length(retired_reason) <= 500)
  )
);

COMMENT ON TABLE public.field_retirement_log IS
  'Office record of a field retirement or merge. Written only by public.retire_field.';

CREATE INDEX field_retirement_log_field_id_idx
  ON public.field_retirement_log (field_id);
CREATE INDEX field_retirement_log_actor_user_id_idx
  ON public.field_retirement_log (actor_user_id);
CREATE INDEX field_retirement_log_merged_into_field_id_idx
  ON public.field_retirement_log (merged_into_field_id)
  WHERE merged_into_field_id IS NOT NULL;

ALTER TABLE public.field_retirement_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.field_retirement_log
  FROM PUBLIC, anon, authenticated, service_role, acre_grower;
REVOKE ALL ON SEQUENCE public.field_retirement_log_id_seq
  FROM PUBLIC, anon, authenticated, service_role, acre_grower;

CREATE OR REPLACE FUNCTION public.retire_field(
  p_field_id bigint,
  p_merged_into_field_id bigint,
  p_reason text,
  p_actor_user_id bigint,
  p_actor_name text
) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  source public.fields%ROWTYPE;
  target public.fields%ROWTYPE;
  reason text;
  lock_ids bigint[];
BEGIN
  IF p_field_id IS NULL OR p_field_id <= 0
     OR p_actor_user_id IS NULL OR p_actor_user_id <= 0
     OR p_actor_name IS NULL OR btrim(p_actor_name) = '' THEN
    RAISE EXCEPTION 'Office user required'
      USING ERRCODE = '42501';
  END IF;
  IF p_merged_into_field_id IS NOT NULL AND p_merged_into_field_id <= 0 THEN
    RAISE EXCEPTION 'Merge target was not found'
      USING ERRCODE = '23503';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM public.users AS u
      JOIN public.user_role_options AS r ON r.id = u.role_id
     WHERE u.id = p_actor_user_id
       AND u.active IS TRUE
       AND r.value IS DISTINCT FROM 'installer'
  ) THEN
    RAISE EXCEPTION 'Office user required'
      USING ERRCODE = '42501';
  END IF;

  reason := nullif(btrim(coalesce(p_reason, '')), '');
  IF reason IS NOT NULL AND char_length(reason) > 500 THEN
    RAISE EXCEPTION 'Retirement reason is too long'
      USING ERRCODE = '23514';
  END IF;

  -- Lock the source and the target in id order before either row changes.
  lock_ids := ARRAY[p_field_id];
  IF p_merged_into_field_id IS NOT NULL THEN
    lock_ids := lock_ids || p_merged_into_field_id;
  END IF;
  PERFORM 1
    FROM public.fields AS f
   WHERE f.id = ANY (lock_ids)
   ORDER BY f.id
     FOR UPDATE;

  SELECT * INTO source FROM public.fields WHERE id = p_field_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Field was not found'
      USING ERRCODE = 'P0002';
  END IF;
  IF source.retired_at IS NOT NULL THEN
    RAISE EXCEPTION 'Field is already retired'
      USING ERRCODE = '23514';
  END IF;

  IF p_merged_into_field_id IS NOT NULL THEN
    SELECT * INTO target FROM public.fields WHERE id = p_merged_into_field_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Merge target was not found'
        USING ERRCODE = '23503';
    END IF;
  END IF;

  UPDATE public.fields
     SET retired_at = pg_catalog.now(),
         retired_reason = reason,
         merged_into_field_id = p_merged_into_field_id
   WHERE id = p_field_id;

  INSERT INTO public.field_retirement_log (
    field_id,
    field_name,
    merged_into_field_id,
    merged_into_name,
    retired_reason,
    actor_user_id,
    actor_name
  ) VALUES (
    source.id,
    coalesce(nullif(left(btrim(source.name), 300), ''), 'Field'),
    p_merged_into_field_id,
    CASE WHEN p_merged_into_field_id IS NULL THEN NULL ELSE target.name END,
    reason,
    p_actor_user_id,
    left(btrim(p_actor_name), 200)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.retire_field(bigint, bigint, text, bigint, text)
  FROM PUBLIC, anon, authenticated, service_role, acre_grower;

COMMENT ON FUNCTION public.retire_field(bigint, bigint, text, bigint, text) IS
  'Retire a field, optionally merging it into another active field. Office users only. Writes field_retirement_log.';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'acre_grower_preview') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.fields_reject_bad_merge() FROM acre_grower_preview';
    EXECUTE 'REVOKE ALL ON FUNCTION public.field_seasons_block_retired() FROM acre_grower_preview';
    EXECUTE 'REVOKE ALL ON FUNCTION public.probe_assignments_block_retired() FROM acre_grower_preview';
    EXECUTE 'REVOKE ALL ON FUNCTION public.retire_field(bigint, bigint, text, bigint, text) FROM acre_grower_preview';
    EXECUTE 'REVOKE ALL ON TABLE public.field_retirement_log FROM acre_grower_preview';
    EXECUTE 'REVOKE ALL ON SEQUENCE public.field_retirement_log_id_seq FROM acre_grower_preview';
  END IF;
END $$;

-- Grower lists, maps, seasons, probes, and water recs hide retired fields.
-- Column lists match the latest definitions of each view.

CREATE OR REPLACE VIEW public.grower_fields
WITH (security_barrier = true) AS
SELECT f.id,
       f.name,
       coalesce(fb.acres, f.acres)::numeric(14,4) AS acres,
       (fb.acres IS NOT NULL) AS acres_from_boundary,
       f.lat,
       f.lng,
       f.elevation,
       f.soil_type
FROM public.fields AS f
LEFT JOIN public.field_boundaries AS fb ON fb.field_id = f.id
WHERE public.grower_can_see_field(f.id)
  AND f.retired_at IS NULL;

COMMENT ON VIEW public.grower_fields IS
  'Grower-visible active fields. Retired fields are omitted. acres prefer field_boundaries.acres.';

CREATE OR REPLACE VIEW public.grower_field_boundaries
WITH (security_barrier = true) AS
SELECT fb.field_id,
       fb.geometry,
       fb.crs,
       fb.axis_order,
       fb.source,
       fb.updated_at,
       fb.acres
FROM public.field_boundaries AS fb
JOIN public.fields AS f ON f.id = fb.field_id
WHERE public.grower_can_see_field(fb.field_id)
  AND f.retired_at IS NULL;

COMMENT ON VIEW public.grower_field_boundaries IS
  'Grower-visible outlines for active fields. Retired field boundaries stay in field_boundaries and are not listed here.';

CREATE OR REPLACE VIEW public.grower_field_seasons
WITH (security_barrier = true) AS
SELECT fs.id,
       fs.field_id,
       fs.season,
       fs.field_note
FROM public.field_seasons AS fs
JOIN public.fields AS f ON f.id = fs.field_id
WHERE public.grower_can_see_field(fs.field_id)
  AND f.retired_at IS NULL;

COMMENT ON VIEW public.grower_field_seasons IS
  'Grower-visible seasons for active fields. Seasons on a retired field are kept and not listed here.';

CREATE OR REPLACE VIEW public.grower_probe_assignments
WITH (security_barrier = true) AS
SELECT pa.id,
       pa.field_season_id,
       fs.field_id,
       fs.season,
       pa.probe_id,
       p.serial_number AS probe_serial_number,
       p.year_new AS probe_year_new,
       pa.probe_number,
       pa.label,
       status.value AS probe_status,
       pa.install_date,
       pa.install_lat,
       pa.install_lng,
       pa.placement_lat,
       pa.placement_lng,
       coalesce(pa.elevation, f.elevation) AS elevation,
       coalesce(nullif(pa.soil_type, ''), f.soil_type) AS soil_type,
       pa.removal_date,
       pa.removal_at,
       nullif(btrim(brand.value), '') AS probe_brand,
       owner.name AS owner_billing_entity
FROM public.probe_assignments AS pa
JOIN public.field_seasons AS fs ON fs.id = pa.field_season_id
JOIN public.fields AS f ON f.id = fs.field_id
LEFT JOIN public.probes AS p ON p.id = pa.probe_id
LEFT JOIN public.assignment_probe_status_options AS status ON status.id = pa.probe_status_id
LEFT JOIN public.probe_brand_options AS brand ON brand.id = p.brand_id
LEFT JOIN LATERAL (
  SELECT be.name
  FROM public.probe_billing_entities AS pbe
  JOIN public.billing_entities AS be ON be.id = pbe.billing_entity_id
  WHERE pbe.probe_id = p.id
    AND EXISTS (
      SELECT 1
      FROM public.contact_billing_entities AS cbe
      JOIN public.contact_operations AS co ON co.contact_id = cbe.contact_id
      WHERE cbe.billing_entity_id = be.id
        AND co.operation_id = public.grower_operation_id()
    )
  ORDER BY pbe.position, be.id
  LIMIT 1
) AS owner ON true
WHERE public.grower_can_see_field(fs.field_id)
  AND f.retired_at IS NULL;

COMMENT ON VIEW public.grower_probe_assignments IS
  'Grower-visible probe placements on active fields. Assignments on a retired field stay in probe_assignments and are not listed here.';

CREATE OR REPLACE VIEW public.grower_water_recs
WITH (security_barrier = true) AS
SELECT wr.id,
       wr.field_season_id,
       fs.field_id,
       fs.season,
       wr.date,
       wr.recommendation,
       wr.suggested_water_day,
       wr.report_type,
       wr.priority
FROM public.water_recs AS wr
JOIN public.field_seasons AS fs ON fs.id = wr.field_season_id
JOIN public.fields AS f ON f.id = fs.field_id
WHERE public.grower_can_see_field(fs.field_id)
  AND f.retired_at IS NULL;

COMMENT ON VIEW public.grower_water_recs IS
  'Grower-visible water recommendations for active fields. Recs on a retired field are kept and not listed here.';

CREATE OR REPLACE VIEW public.grower_water_rec_pivot_snapshots
WITH (security_barrier = true) AS
SELECT s.water_rec_id,
       row_number() OVER (PARTITION BY s.water_rec_id ORDER BY s.pivot_serial)::integer AS pivot_index,
       s.arm_angle,
       s.pivot_on,
       s.captured_at
FROM public.water_rec_pivot_snapshots AS s
JOIN public.water_recs AS wr ON wr.id = s.water_rec_id
JOIN public.field_seasons AS fs ON fs.id = wr.field_season_id
JOIN public.fields AS f ON f.id = fs.field_id
WHERE public.grower_can_see_field(fs.field_id)
  AND f.retired_at IS NULL;

COMMENT ON VIEW public.grower_water_rec_pivot_snapshots IS
  'Grower-visible locked pivot positions for active fields.';

COMMIT;
