import { buildNotesThread } from '@/lib/notes-thread';
import { fieldOperationLabel } from '@/lib/data-mappings';
import { isActiveField } from '@/lib/field-retirement';
import { withApiAuth } from '@/lib/supabase/api';
import { NextRequest, NextResponse } from 'next/server';
import { getCachedRows, getRows } from '@/lib/supabase/adapter';
import type { Field, FieldSeason, Probe, ProbeAssignment, Operation, BillingEntity, Contact, ProbeRackSlot } from '@/lib/types';
import { buildOperationMap, buildBillingToOperationMaps } from '@/lib/data-mappings';

export const dynamic = 'force-dynamic';

export const GET = withApiAuth(async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const installer = searchParams.get('installer');
  const season = parseInt(searchParams.get('season') || String(new Date().getFullYear()), 10);
  const debug = searchParams.get('debug') === '1';
  const fresh = searchParams.get('fresh') === '1';
  const all = searchParams.get('all') === '1'; // skip installer filter; return all ready-to-install fields

  if (!installer) {
    return NextResponse.json({ error: 'installer param required' }, { status: 400 });
  }

  try {
    // When fresh=1, skip the cache so updates in Baserow (planned_installer,
    // route_order, etc.) show up immediately when the user taps refresh.
    const read = {
      fields: fresh ? getRows<Field>('fields') : getCachedRows<Field>('fields', undefined, 120),
      fieldSeasons: fresh ? getRows<FieldSeason>('field_seasons') : getCachedRows<FieldSeason>('field_seasons', undefined, 60),
      probes: fresh ? getRows<Probe>('probes') : getCachedRows<Probe>('probes', undefined, 120),
      billingEntities: fresh ? getRows<BillingEntity>('billing_entities') : getCachedRows<BillingEntity>('billing_entities', undefined, 300),
      operations: fresh ? getRows<Operation>('operations') : getCachedRows<Operation>('operations', undefined, 300),
      contacts: fresh ? getRows<Contact>('contacts') : getCachedRows<Contact>('contacts', undefined, 300),
      rackSlots: fresh ? getRows<ProbeRackSlot>('probe_rack') : getCachedRows<ProbeRackSlot>('probe_rack', undefined, 120),
      probeAssignments: fresh ? getRows<ProbeAssignment>('probe_assignments') : getCachedRows<ProbeAssignment>('probe_assignments', undefined, 30),
    };
    const [fields, fieldSeasons, probes, billingEntities, operations, probeAssignments, contacts, rackSlots] =
      await Promise.all([
        read.fields,
        read.fieldSeasons,
        read.probes,
        read.billingEntities,
        read.operations,
        read.probeAssignments,
        read.contacts,
        read.rackSlots,
      ]);

    const operationMap = buildOperationMap(operations);
    const probeMap = new Map(probes.map((p) => [p.id, p]));
    const fieldSeasonMap = new Map(fieldSeasons.map((fs) => [fs.id, fs]));
    const fieldMap = new Map(fields.map((f) => [f.id, f]));
    const { billingToOperationIds: billingToOperationMap } = buildBillingToOperationMaps(contacts, operationMap);
    // Map probe id → { rack, slot }
    const probeRackMap = new Map<number, { rack: string; slot: number }>();
    for (const rs of rackSlots) {
      const probeId = rs.probe?.[0]?.id;
      if (probeId) probeRackMap.set(probeId, { rack: rs.rack, slot: rs.rack_slot });
    }

    // Diagnostic counters
    const stepCounts = { totalPA: probeAssignments.length, withFS: 0, inSeason: 0, matchedInstaller: 0, readyOrInstalled: 0 };
    const seenInstallers = new Set<string>();
    const seenSeasons = new Set<number | string>();
    const droppedExamples: Array<{ paId: number; reason: string; fsInstaller?: string; fsSeason?: number | string; ready?: unknown; status?: string }> = [];

    const assignments = probeAssignments
      .filter((pa) => {
        const fsId = pa.field_season?.[0]?.id;
        if (!fsId) { if (droppedExamples.length < 5) droppedExamples.push({ paId: pa.id, reason: 'no field_season link' }); return false; }
        stepCounts.withFS++;
        const fs = fieldSeasonMap.get(fsId);
        if (!fs) { if (droppedExamples.length < 5) droppedExamples.push({ paId: pa.id, reason: 'field_season not found' }); return false; }
        if (fs.season != null) seenSeasons.add(fs.season);
        if (fs.planned_installer?.value) seenInstallers.add(fs.planned_installer.value);
        if (Number(fs.season) !== season) { if (droppedExamples.length < 5) droppedExamples.push({ paId: pa.id, reason: 'season mismatch', fsSeason: fs.season }); return false; }
        stepCounts.inSeason++;
        if (!all && fs.planned_installer?.value !== installer) { if (droppedExamples.length < 5) droppedExamples.push({ paId: pa.id, reason: 'installer mismatch', fsInstaller: fs.planned_installer?.value }); return false; }
        stepCounts.matchedInstaller++;
        // Must be marked ready_to_install on the field_season, OR already installed
        // (keep installed ones visible so they show under the Done filter).
        // When all=1, exclude already-installed to keep the ad-hoc picker clean.
        const status = (pa.probe_status?.value ?? '').toLowerCase();
        const isInstalled = status === 'installed';
        const fieldId = fs.field?.[0]?.id;
        const field = fieldId ? fieldMap.get(fieldId) : null;
        if (field && !isActiveField(field)) return false;
        if (all) {
          // Ad-hoc picker: any field with a probe assigned, not yet installed
          if (isInstalled) return false;
          if (!pa.probe?.[0]?.id) return false;
        } else {
          // Normal route: must be ready_to_install, or already installed (shown under Done filter)
          if (!fs.ready_to_install && !isInstalled) {
            if (droppedExamples.length < 5) droppedExamples.push({ paId: pa.id, reason: 'not ready_to_install', ready: fs.ready_to_install, status });
            return false;
          }
        }
        stepCounts.readyOrInstalled++;
        return true;
      })
      .map((pa) => {
        const fsId = pa.field_season![0].id;
        const fs = fieldSeasonMap.get(fsId)!;
        const fieldId = fs.field?.[0]?.id;
        const field = fieldId ? fieldMap.get(fieldId) : null;

        const operationName = fieldOperationLabel(field, billingToOperationMap, operationMap);

        const probeId = pa.probe?.[0]?.id ?? null;
        const probe = probeId ? probeMap.get(probeId) : null;
        const rackInfo = probeId ? probeRackMap.get(probeId) : null;

        // Baserow can return numeric fields as strings — coerce defensively.
        const toNum = (v: unknown): number => {
          if (typeof v === 'number') return v;
          if (typeof v === 'string' && v.trim() !== '') {
            const n = Number(v);
            return Number.isFinite(n) ? n : 0;
          }
          return 0;
        };
        const lat = toNum(pa.placement_lat ?? field?.lat);
        const lng = toNum(pa.placement_lng ?? field?.lng);

        return {
          id: pa.id,
          fieldSeasonId: fsId,
          fieldId: field?.id ?? 0,
          fieldName: field?.name ?? 'Unknown Field',
          operation: operationName,
          lat,
          lng,
          crop: fs.crop?.value ?? '',
          sideDress: (fs.side_dress?.value ?? ''),
          rowDirection: field?.row_direction?.value ?? '',
          routeOrder: fs.route_order || '',
          plannedInstaller: fs.planned_installer?.value ?? '',
          probeNumber: toNum(pa.probe_number) || 1,
          label: pa.label ?? '',
          probeId,
          probeSerial: probe?.serial_number?.toString() ?? '',
          probeBrand: probe?.brand?.value ?? '',
          probeRack: rackInfo ? rackInfo.rack : '',
          probeRackSlot: rackInfo ? (toNum(rackInfo.slot) || null) : null,
          antennaType: pa.antenna_type?.value ?? '',
          batteryType: pa.battery_type?.value ?? '',
          // Merge any access/install notes from either the field_season or
          // the probe_assignment's placement_notes field so installers see
          // all relevant notes.
          fieldNotes: [fs.notes, pa.placement_notes].filter(Boolean).join('\n\n'),
          installNotes: pa.install_notes ?? '',
          accessNotes: fs.notes ?? '',
          notesThread: buildNotesThread({ fieldNote: fs.field_note, placementNotes: pa.placement_notes, installNotes: pa.install_notes, removalNotes: pa.removal_notes }),
          status: pa.probe_status?.value ?? 'Assigned',
          installGroup: fs.install_group ?? null,
        };
      })
      .sort((a, b) => {
        if (a.routeOrder !== b.routeOrder) return (a.routeOrder || 'zzz').localeCompare(b.routeOrder || 'zzz');
        return a.fieldName.localeCompare(b.fieldName);
      });

    if (debug) {
      return NextResponse.json({
        assignments,
        season,
        requestedInstaller: installer,
        stepCounts,
        seenInstallers: Array.from(seenInstallers).sort(),
        seenSeasons: Array.from(seenSeasons).sort(),
        droppedExamples,
      });
    }

    return NextResponse.json({ assignments, season });
  } catch (error) {
    console.error('installer assignments error:', error);
    return NextResponse.json({ error: 'Failed to fetch assignments' }, { status: 500 });
  }
});
