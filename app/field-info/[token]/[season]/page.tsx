import { fieldBilling } from '@/lib/data-mappings';
import { isActiveField } from '@/lib/field-retirement';
import { effectiveFieldAcresOrZero, loadBoundaryAcresByFieldId } from '@/lib/field-acres';
import { getOperations, getFields, getFieldSeasons, getContacts } from '@/lib/data';
import { getAllSelectOptions } from '@/lib/supabase/adapter';
import type { TableSelectOptions } from '@/lib/types';
import FieldInfoClient from './FieldInfoClient';
import { staffMetadata } from '@/lib/site-metadata';

export const metadata = staffMetadata('fieldInfo');

interface PageProps {
  params: Promise<{
    token: string;
    season: string;
  }>;
  searchParams: Promise<{ q?: string }>;
}

export interface BillingEntityOption {
  id: number;
  name: string;
}

export interface FieldInfoItem {
  fieldId: number;
  fieldSeasonId: number;
  name: string;
  acres: number;
  billingEntityId: number | null;
  billingEntityNames: string[];
  fieldLat: number | null;
  fieldLng: number | null;
  // Current values (may be empty for new customers)
  irrigationType: string;
  rowDirection: string;
  waterSource: string;
  fuelSource: string;
  crop: string;
  sideDress: string;
  hybridVariety: string;
  plantingDate: string;
}

export interface FieldInfoSelectOptions {
  irrigation_type: { value: string; label: string }[];
  row_direction: { value: string; label: string }[];
  water_source: { value: string; label: string }[];
  fuel_source: { value: string; label: string }[];
  crop: { value: string; label: string }[];
  side_dress: { value: string; label: string }[];
}

function toOptions(opts: { id: number; value: string; color: string }[]): { value: string; label: string }[] {
  return (opts || []).map((o) => ({ value: o.value, label: o.value })).sort((a, b) => a.label.localeCompare(b.label));
}

// All possible question keys
const ALL_QUESTION_KEYS = ['name', 'location', 'crop', 'irrigation_type', 'row_direction', 'side_dress', 'water_source', 'fuel_source', 'hybrid_variety', 'planting_date', 'billing_entity'];

export default async function FieldInfoPage({ params, searchParams }: PageProps) {
  const { token, season } = await params;
  const { q } = await searchParams;
  const seasonYear = parseInt(season, 10);

  // Parse visible questions from query param (default: show all)
  const visibleQuestions = q
    ? q.split(',').filter(k => ALL_QUESTION_KEYS.includes(k))
    : ALL_QUESTION_KEYS;

  const [operations, rawFields, fieldSeasons, contacts, boundaryAcres] = await Promise.all([
    getOperations(),
    getFields(),
    getFieldSeasons(),
    getContacts(),
    loadBoundaryAcresByFieldId(),
  ]);

  // Find operation by approval token (reuse same token)
  const operation = operations.find((op) => op.approval_token === token);

  if (!operation) {
    return (
      <div className="approval-page">
        <div className="approval-container">
          <div className="approval-error">
            <h1>Invalid Link</h1>
            <p>This field information link is not valid or has expired.</p>
          </div>
        </div>
      </div>
    );
  }

  // Get billing entities for this operation through contacts
  const billingEntityIds = new Set<number>();
  const billingEntityMap = new Map<number, string>();
  contacts.forEach((contact) => {
    const hasOperation = contact.operations?.some((op) => op.id === operation.id);
    if (hasOperation) {
      contact.billing_entity?.forEach((be) => {
        billingEntityIds.add(be.id);
        billingEntityMap.set(be.id, be.value);
      });
    }
  });

  const billingEntityOptions: BillingEntityOption[] = Array.from(billingEntityMap.entries())
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // Get fields belonging to this operation
  const operationFields = rawFields.filter(
    (f) => isActiveField(f) && f.billing_entity?.some(be => billingEntityIds.has(be.id))
  );
  const fieldIds = new Set(operationFields.map((f) => f.id));

  // Get field seasons for this season
  const operationFieldSeasons = fieldSeasons.filter(
    (fs) => fs.field?.[0]?.id && fieldIds.has(fs.field[0].id) && String(fs.season) === String(seasonYear)
  );

  // Get select options for dropdowns
  let allSelectOptions: Record<string, TableSelectOptions> = {};
  try {
    allSelectOptions = await getAllSelectOptions(['fields', 'field_seasons']);
  } catch (e) {
    console.error('Failed to fetch select options:', e);
  }

  const selectOptions: FieldInfoSelectOptions = {
    irrigation_type: toOptions(allSelectOptions.fields?.irrigation_type || []),
    row_direction: toOptions(allSelectOptions.fields?.row_direction || []),
    water_source: toOptions(allSelectOptions.fields?.water_source || []),
    fuel_source: toOptions(allSelectOptions.fields?.fuel_source || []),
    crop: toOptions(allSelectOptions.field_seasons?.crop || []),
    side_dress: toOptions(allSelectOptions.field_seasons?.side_dress || []),
  };

  // Build field info items
  const items: FieldInfoItem[] = operationFieldSeasons.map((fs) => {
    const field = operationFields.find((f) => f.id === fs.field?.[0]?.id);
    return {
      fieldId: field?.id || 0,
      fieldSeasonId: fs.id,
      name: field?.name || 'Unknown Field',
      acres: effectiveFieldAcresOrZero(field?.acres, field?.id != null ? boundaryAcres.get(field.id) : undefined),
      billingEntityId: fieldBilling(field).singleId,
      billingEntityNames: fieldBilling(field).names,
      fieldLat: field?.lat ?? null,
      fieldLng: field?.lng ?? null,
      irrigationType: field?.irrigation_type?.value || '',
      rowDirection: field?.row_direction?.value || '',
      waterSource: field?.water_source?.value || '',
      fuelSource: field?.fuel_source?.value || '',
      crop: fs.crop?.value || '',
      sideDress: fs.side_dress?.value || '',
      hybridVariety: fs.hybrid_variety || '',
      plantingDate: fs.planting_date || '',
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <FieldInfoClient
      operationName={operation.name}
      season={seasonYear}
      token={token}
      fields={items}
      selectOptions={selectOptions}
      billingEntityOptions={billingEntityOptions}
      visibleQuestions={visibleQuestions}
    />
  );
}
