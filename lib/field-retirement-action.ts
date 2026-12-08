import 'server-only';
import { getRow, getRows } from './supabase/adapter';
import type { Actor } from './supabase/api';
import { query, touched, transaction } from './supabase/database';
import { DataError, positiveId } from './supabase/registry';
import type { Field } from './types';
import { activeFields, isActiveField, mergedIntoLink, type FieldNameLink } from './field-retirement';
import { loadFieldLegal } from './legal-locations';

export type FieldRecordPage = {
  id: number;
  name: string;
  acres: number | null;
  retiredAt: string | null;
  reason: string | null;
  mergedInto: FieldNameLink | null;
  mergedFrom: FieldNameLink[];
  targets: FieldNameLink[];
  legal: string | null;
  allocationInPerYear: number | null;
};

function fieldLabel(field: { id: number; name?: string | null }): FieldNameLink {
  const name = (field.name || '').trim();
  return { id: field.id, name: name || 'Field' };
}

/** Direct field page, including a retired field that is off the active list. */
export async function loadFieldRecordPage(id: number): Promise<FieldRecordPage | null> {
  let field: Field;
  try {
    field = await getRow<Field>('fields', positiveId(id));
  } catch (error) {
    if (error instanceof DataError && error.status === 404) return null;
    throw error;
  }
  const all = await getRows<Field>('fields');
  const mergedFrom = all
    .filter((row) => row.merged_into_field?.[0]?.id === field.id)
    .map((row) => fieldLabel(row))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
  const targets = activeFields(all)
    .map((row) => fieldLabel(row))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
  const allocation = field.allocation_in_per_year;
  const allocationInPerYear = allocation == null || !Number.isFinite(Number(allocation)) ? null : Number(allocation);
  let legal: string | null = null;
  try { legal = await loadFieldLegal(field.id); } catch { legal = null; }
  return {
    id: field.id,
    name: field.name || 'Field',
    acres: field.acres == null ? null : Number(field.acres),
    retiredAt: field.retired_at || null,
    reason: field.retired_reason?.trim() || null,
    mergedInto: mergedIntoLink(field),
    mergedFrom,
    targets,
    legal,
    allocationInPerYear,
  };
}

/**
 * Retire a field, or retire it by merging it into another active field.
 * Office staff only. The database function rechecks the actor and the guards.
 */
export async function retireOrMergeField(
  current: Actor,
  fieldId: unknown,
  mergeIntoFieldId: unknown,
  reason: unknown,
): Promise<void> {
  if (current.kind !== 'staff') throw new DataError('Office access required', 403);
  const id = positiveId(fieldId);
  let target: number | null = null;
  if (mergeIntoFieldId != null && mergeIntoFieldId !== '') target = positiveId(mergeIntoFieldId);
  if (target === id) throw new DataError('A field cannot merge into itself', 400);
  const reasonText = reason == null || reason === '' ? null : String(reason);
  if (reasonText && reasonText.trim().length > 500) throw new DataError('Retirement reason is too long', 400);

  const field = await getRow<Field>('fields', id);
  if (!isActiveField(field)) throw new DataError('Field is already retired', 409);
  if (target != null) {
    const into = await getRow<Field>('fields', target);
    if (!isActiveField(into)) throw new DataError('Cannot merge into a retired field', 400);
  }

  await transaction(async () => {
    await query('SELECT public.retire_field($1, $2, $3, $4, $5)', [
      id,
      target,
      reasonText,
      current.id,
      current.name,
    ]);
    touched('fields');
  });
}
