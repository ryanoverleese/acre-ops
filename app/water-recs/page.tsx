import { getRows, getCachedRows, getCachedAllSelectOptions } from '@/lib/supabase/adapter';
import type { WaterRec, FieldSeason, Field, Operation, Contact, ProbeAssignment } from '@/lib/types';
import { buildOperationMap, buildBillingToOperationMaps } from '@/lib/data-mappings';
import { effectiveFieldAcresOrZero, loadBoundaryAcresByFieldId } from '@/lib/field-acres';
import { isActiveField } from '@/lib/field-retirement';
import WaterRecsClient from './WaterRecsClient';
import { valleyEnabled } from '@/lib/valley/client';
import { loadRecPivotSnapshots } from '@/lib/valley/pivot-lock';

import { staffMetadata } from '@/lib/site-metadata';

export const metadata = staffMetadata('waterRecs');

export const dynamic = 'force-dynamic';

export interface ReportField {
  fieldSeasonId: number;
  fieldId: number;
  fieldName: string;
  crop: string;
  acres: number;
  fieldNote: string;
  hybridVariety: string;
  plantingDate: string;
}

export interface OperationGroup {
  id: number;
  name: string;
  fields: ReportField[];
}

export interface WaterRecRecord {
  id: number;
  fieldSeasonId: number;
  date: string;
  recommendation: string;
  suggestedWaterDay: string;
  priority: boolean;
  reportType: string;
}

export default async function WaterRecsPage() {
  const currentYear = new Date().getFullYear();

  try {
    // water_recs and field_seasons are edited FROM this page (recs + season
    // notes), so they read uncached — tag revalidation doesn't reliably purge
    // Netlify's cache, and Ryan must see his own saves on return. The other
    // tables aren't edited here and stay cached for speed.
    const [operations, rawFields, fieldSeasons, contacts, waterRecs, probeAssignments, selectOptions, boundaryAcres, pivotSnapshots] = await Promise.all([
      getCachedRows<Operation>('operations', undefined, 600),
      getCachedRows<Field>('fields', undefined, 120),
      getRows<FieldSeason>('field_seasons'),
      getCachedRows<Contact>('contacts', undefined, 600),
      getRows<WaterRec>('water_recs'),
      getCachedRows<ProbeAssignment>('probe_assignments', undefined, 120),
      getCachedAllSelectOptions(['water_recs']),
      loadBoundaryAcresByFieldId(),
      // Locked pivot positions saved with recs. Empty (never an error) when
      // the snapshot migration has not been applied yet.
      loadRecPivotSnapshots(),
    ]);

    // Get water day options from Baserow single_select field
    const waterDayOptions = (selectOptions.water_recs?.suggested_water_day || []).map(o => o.value);

    const operationMap = buildOperationMap(operations);
    const { billingToOperationIds } = buildBillingToOperationMaps(contacts, operationMap);

    // Build field → operation mapping
    const fieldToOperation = new Map<number, number[]>();
    const fieldMap = new Map(rawFields.map(f => [f.id, f]));
    rawFields.forEach(field => {
      fieldToOperation.set(field.id, [...new Set((field.billing_entity || []).flatMap(be => billingToOperationIds.get(be.id) || []))]);
    });

    // Find field_seasons with at least one installed probe
    const installedFieldSeasons = new Set<number>();
    probeAssignments.forEach(pa => {
      const status = (pa.probe_status?.value || '').toLowerCase();
      // Removed probes stay out; otherwise a recorded install counts even if the status label is stale
      const removed = status === 'removed' || !!pa.removal_date;
      if (!removed && (status === 'installed' || !!pa.install_date)) {
        const fsId = pa.field_season?.[0]?.id;
        if (fsId) installedFieldSeasons.add(fsId);
      }
    });

    // Group active field_seasons by operation
    const opFieldsMap = new Map<number, ReportField[]>();

    fieldSeasons.forEach(fs => {
      const fieldId = fs.field?.[0]?.id;
      if (!fieldId) return;
      if (String(fs.season) !== String(currentYear)) return;
      if (!installedFieldSeasons.has(fs.id)) return;

      const opIds = fieldToOperation.get(fieldId) || [];

      const field = fieldMap.get(fieldId);
      if (!field || !isActiveField(field)) return;

      for (const opId of opIds) {
      if (!opFieldsMap.has(opId)) opFieldsMap.set(opId, []);
      opFieldsMap.get(opId)!.push({
        fieldSeasonId: fs.id,
        fieldId: field.id,
        fieldName: field.name || 'Unknown',
        crop: fs.crop?.value || '',
        acres: effectiveFieldAcresOrZero(field.acres, boundaryAcres.get(field.id)),
        fieldNote: fs.field_note || '',
        hybridVariety: fs.hybrid_variety || '',
        plantingDate: fs.planting_date || '',
      });
      }
    });

    const operationGroups: OperationGroup[] = [];
    for (const [opId, fields] of opFieldsMap) {
      operationGroups.push({
        id: opId,
        name: operationMap.get(opId) || 'Unknown',
        fields: fields.sort((a, b) => a.fieldName.localeCompare(b.fieldName)),
      });
    }
    operationGroups.sort((a, b) => a.name.localeCompare(b.name));

    // Process water recs
    const fieldSeasonMap = new Map(fieldSeasons.map(fs => [fs.id, fs]));
    const processedRecs: WaterRecRecord[] = waterRecs.map(wr => {
      const fsId = wr.field_season?.[0]?.id || 0;
      return {
        id: wr.id,
        fieldSeasonId: fsId,
        date: wr.date || '',
        recommendation: wr.recommendation || '',
        suggestedWaterDay: wr.suggested_water_day || '',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        priority: !!(wr as any).priority,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        reportType: (wr as any).report_type || '',
      };
    });

    // Also build a fieldSeasonId → operation mapping for water rec filtering
    const fsToOperation = new Map<number, number[]>();
    fieldSeasons.forEach(fs => {
      const fieldId = fs.field?.[0]?.id;
      if (fieldId) {
        const opId = fieldToOperation.get(fieldId);
        if (opId) fsToOperation.set(fs.id, opId);
      }
    });

    // Build fieldSeasonId → fieldName mapping for water recs display
    const fsToFieldName = new Map<number, string>();
    fieldSeasons.forEach(fs => {
      const fieldId = fs.field?.[0]?.id;
      if (fieldId) {
        const field = fieldMap.get(fieldId);
        if (field) fsToFieldName.set(fs.id, field.name || 'Unknown');
      }
    });

    return (
      <WaterRecsClient
        operations={operationGroups}
        waterRecs={processedRecs}
        currentSeason={currentYear}
        fsToOperation={Object.fromEntries(fsToOperation)}
        fsToFieldName={Object.fromEntries(fsToFieldName)}
        waterDayOptions={waterDayOptions}
        valleyEnabled={valleyEnabled()}
        pivotSnapshots={pivotSnapshots}
      />
    );
  } catch (error) {
    console.error('Error loading reports page:', error);
    return (
      <WaterRecsClient
        operations={[]}
        waterRecs={[]}
        currentSeason={currentYear}
        fsToOperation={{}}
        fsToFieldName={{}}
        waterDayOptions={['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']}
        valleyEnabled={valleyEnabled()}
      />
    );
  }
}
