const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const f = require('./supabase/harness.cjs');

const root = path.join(__dirname, '..');
const { activeFields, isActiveField, ACTIVE_FIELD_QUERY_FILES } = f.load('lib/field-retirement.ts');

const HISTORY_FIELD_LABEL_FILES = [
  'app/probes/page.tsx',
  'app/racks/page.tsx',
  'app/repairs/page.tsx',
  'app/billing/page.tsx',
  'app/valley-pivots/page.tsx',
  'app/api/installer/history/route.ts',
  'app/api/installer/probe-index/route.ts',
  'app/api/installer/probe-search/route.ts',
  'app/api/installer/removals/route.ts',
  'app/api/installer/repairs/route.ts',
  'lib/field-retirement-action.ts',
  'lib/data.ts',
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test('active field helper treats only a timestamp as retired', () => {
  assert.equal(isActiveField({ retired_at: null }), true);
  assert.equal(isActiveField({ retired_at: '' }), true);
  assert.equal(isActiveField({ retired_at: '2026-12-02T00:00:00.000Z' }), false);
  assert.equal(isActiveField(null), false);
  assert.deepEqual(activeFields([{ id: 1, retired_at: null }, { id: 2, retired_at: 'x' }]).map((row) => row.id), [1]);
});

test('every field query is an active list or a history label', () => {
  const query = /getCachedRows<Field>|getRows<Field>|getRow<Field>|getCachedFields\(|\bgetFields\(/;
  const active = new Set(ACTIVE_FIELD_QUERY_FILES);
  const history = new Set(HISTORY_FIELD_LABEL_FILES);
  const seen = new Set();
  for (const file of walk(path.join(root, 'app')).concat(walk(path.join(root, 'lib')))) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    const source = fs.readFileSync(file, 'utf8');
    if (!query.test(source)) continue;
    seen.add(rel);
    if (active.has(rel)) {
      assert.match(source, /isActiveField|activeFields/, rel);
    } else {
      assert.equal(history.has(rel), true, `unclassified field query: ${rel}`);
    }
  }
  for (const rel of active) assert.equal(seen.has(rel), true, `missing query: ${rel}`);
  const mapFields = fs.readFileSync(path.join(root, 'app/map/staff-map-fields.ts'), 'utf8');
  assert.match(mapFields, /isActiveField/);
});

test('retire and merge guards, audit, and grower hiding', async () => {
  await f.initialize();
  const a = f.load('lib/supabase/adapter.ts');
  const { authorizeActor } = f.load('lib/supabase/api.ts');
  await f.db.exec("INSERT INTO user_role_options(value) VALUES ('admin'),('installer')");
  const office = await a.createRow('users', {
    email: 'office@example.invalid',
    name: 'Office User',
    password_hash: 'fixture-hash',
    active: true,
    role: 'admin',
  });
  const crew = await a.createRow('users', {
    email: 'crew@example.invalid',
    name: 'Crew User',
    password_hash: 'fixture-hash',
    active: true,
    role: 'installer',
  });
  const operation = await a.createRow('operations', { name: '3W' });
  const billing = await a.createRow('billing_entities', { name: '3W Billing' });
  await a.createRow('contacts', { name: '3W Contact', operations: [operation.id], billing_entity: [billing.id] });
  const plantation = await a.createRow('fields', { name: 'Plantation', acres: 40, billing_entity: [billing.id] });
  const west = await a.createRow('fields', { name: '#08 West', acres: 61, billing_entity: [billing.id] });
  const other = await a.createRow('fields', { name: 'Other Quarter', billing_entity: [billing.id] });
  const year = new Date().getFullYear();
  const season = await a.createRow('field_seasons', { field: [plantation.id], season: year });
  await a.createRow('probe_assignments', { field_season: [season.id], probe_number: 1, label: 'NE' });

  await assert.rejects(
    () => f.db.query('SELECT public.retire_field($1, $2, $3, $4, $5)', [plantation.id, null, null, crew.id, crew.name]),
    /Office user required/,
  );
  assert.throws(
    () => authorizeActor({ kind: 'crew', id: crew.id, name: crew.name, role: 'installer' }, `/api/fields/${plantation.id}/retire`, 'POST'),
    /Office access required/,
  );
  authorizeActor({ kind: 'staff', id: office.id, name: office.name, role: 'admin' }, `/api/fields/${plantation.id}/retire`, 'POST');

  await assert.rejects(a.updateRow('fields', plantation.id, { retired_at: new Date().toISOString() }), /retire action/);
  await assert.rejects(
    () => f.db.query('SELECT public.retire_field($1, $2, $3, $4, $5)', [west.id, west.id, 'nope', office.id, office.name]),
    /itself|fields_no_self_merge|self/,
  );

  await f.db.query('SELECT public.retire_field($1, $2, $3, $4, $5)', [other.id, null, 'Sold', office.id, office.name]);
  await assert.rejects(
    () => f.db.query('SELECT public.retire_field($1, $2, $3, $4, $5)', [plantation.id, other.id, null, office.id, office.name]),
    /retired field/,
  );
  await assert.rejects(
    () => f.db.query('SELECT public.retire_field($1, $2, $3, $4, $5)', [other.id, null, null, office.id, office.name]),
    /already retired/,
  );

  const beforeProbes = (await f.db.query('SELECT count(*)::int AS n FROM public.probe_assignments WHERE field_season_id = $1', [season.id])).rows[0].n;
  const beforeSeasons = (await f.db.query('SELECT count(*)::int AS n FROM public.field_seasons WHERE field_id = $1', [plantation.id])).rows[0].n;
  await f.db.query('SELECT public.retire_field($1, $2, $3, $4, $5)', [plantation.id, west.id, 'Merged into one field', office.id, office.name]);

  const retired = (await f.db.query('SELECT retired_at, retired_reason, merged_into_field_id FROM public.fields WHERE id = $1', [plantation.id])).rows[0];
  assert.ok(retired.retired_at);
  assert.equal(retired.retired_reason, 'Merged into one field');
  assert.equal(Number(retired.merged_into_field_id), west.id);
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM public.probe_assignments WHERE field_season_id = $1', [season.id])).rows[0].n, beforeProbes);
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM public.field_seasons WHERE field_id = $1', [plantation.id])).rows[0].n, beforeSeasons);

  const log = (await f.db.query(
    'SELECT field_name, merged_into_name, actor_name, retired_reason FROM public.field_retirement_log WHERE field_id = $1',
    [plantation.id],
  )).rows[0];
  assert.equal(log.field_name, 'Plantation');
  assert.equal(log.merged_into_name, '#08 West');
  assert.equal(log.actor_name, 'Office User');
  assert.equal(log.retired_reason, 'Merged into one field');

  await assert.rejects(
    () => f.db.query('INSERT INTO public.field_seasons (field_id, season) VALUES ($1, $2)', [plantation.id, year + 1]),
    /retired field/,
  );
  await assert.rejects(
    () => f.db.query('INSERT INTO public.probe_assignments (field_season_id, probe_number) VALUES ($1, 2)', [season.id]),
    /retired field/,
  );

  await f.db.query("SELECT set_config('app.grower_operation_id', $1, false)", [String(operation.id)]);
  const growerNames = (await f.db.query('SELECT name FROM public.grower_fields ORDER BY name')).rows.map((row) => row.name);
  assert.deepEqual(growerNames, ['#08 West']);
  const growerProbes = (await f.db.query('SELECT count(*)::int AS n FROM public.grower_probe_assignments WHERE field_id = $1', [plantation.id])).rows[0].n;
  assert.equal(growerProbes, 0);
  const officeProbes = (await f.db.query('SELECT count(*)::int AS n FROM public.probe_assignments pa JOIN public.field_seasons fs ON fs.id = pa.field_season_id WHERE fs.field_id = $1', [plantation.id])).rows[0].n;
  assert.equal(officeProbes, beforeProbes);

  const survivor = await a.getRow('fields', west.id);
  assert.equal(survivor.merged_into_field.length, 0);
  const source = await a.getRow('fields', plantation.id);
  assert.equal(source.merged_into_field[0].value, '#08 West');
  assert.ok(source.retired_at);

  const cycleA = await a.createRow('fields', { name: 'Cycle A' });
  const cycleB = await a.createRow('fields', { name: 'Cycle B' });
  await f.db.exec('BEGIN');
  try {
    await f.db.exec('ALTER TABLE public.fields DROP CONSTRAINT fields_merge_requires_retired');
    await f.db.query('UPDATE public.fields SET merged_into_field_id = $2 WHERE id = $1', [cycleA.id, cycleB.id]);
    await assert.rejects(
      () => f.db.query('UPDATE public.fields SET merged_into_field_id = $2 WHERE id = $1', [cycleB.id, cycleA.id]),
      /cycle/,
    );
  } finally {
    await f.db.exec('ROLLBACK');
  }
});
