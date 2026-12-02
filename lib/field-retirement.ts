/** A field is active while retired_at is empty. */
export type FieldRetirementStamp = { retired_at?: string | null };

export type FieldNameLink = { id: number; name: string };

export function isActiveField(field: FieldRetirementStamp | null | undefined): boolean {
  return !!field && (field.retired_at == null || field.retired_at === '');
}

export function activeFields<T extends FieldRetirementStamp>(fields: readonly T[]): T[] {
  return fields.filter((field) => isActiveField(field));
}

export function mergedIntoLink(field: {
  merged_into_field?: { id: number; value?: string }[] | null;
} | null | undefined): FieldNameLink | null {
  const link = field?.merged_into_field?.[0];
  if (!link || !Number.isSafeInteger(link.id) || link.id <= 0) return null;
  const name = (link.value || '').trim();
  return { id: link.id, name: name || 'Field' };
}

/**
 * Places that list or query fields for current work. Each one calls
 * isActiveField or activeFields so a retired field stays out of the list.
 * History screens that only label an existing probe, repair, invoice, or
 * pivot are listed separately in tests/field-retirement.test.cjs.
 */
export const ACTIVE_FIELD_QUERY_FILES = [
  'lib/fields-data.ts',
  'app/map/page.tsx',
  'app/operations/page.tsx',
  'app/crm/page.tsx',
  'app/cropx/page.tsx',
  'app/route/page.tsx',
  'app/install/page.tsx',
  'app/workflows/WorkflowScreen.tsx',
  'app/water-recs/page.tsx',
  'app/approvals/page.tsx',
  'app/review/[token]/[season]/page.tsx',
  'app/approve/[token]/[season]/page.tsx',
  'app/field-info/[token]/[season]/page.tsx',
  'app/api/installer/fields/route.ts',
  'app/api/installer/map-fields/route.ts',
  'app/api/installer/assignments/route.ts',
  'app/api/installer/summary/route.ts',
  'app/api/installer/locations/route.ts',
  'app/api/bookings/route.ts',
  'app/api/probe-assignments/route.ts',
] as const;
