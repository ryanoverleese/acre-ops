import { withApiAuth } from '@/lib/supabase/api';
import { dataRequest } from '@/lib/supabase/api';
import { parseAllocationInches } from '@/lib/allocation';
import { allocationColumnReady } from '@/lib/legal-locations';
import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { addSpaceVariants, bustTableCache } from '@/lib/supabase/adapter';
import { fetchSoilType, fetchElevation } from '@/lib/geo';


interface RouteParams {
  params: Promise<{ id: string }>;
}

export const PATCH = withApiAuth(async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const fieldId = parseInt(id, 10);

    if (isNaN(fieldId)) {
      return NextResponse.json(
        { error: 'Invalid field ID' },
        { status: 400 }
      );
    }

    const body = await request.json();

    // Build the update payload - only include fields that were provided
    const updateData: Record<string, unknown> = {};

    if (body.name !== undefined) updateData.name = body.name;
    if (body.acres !== undefined) updateData.acres = body.acres;
    if (body.lat !== undefined) updateData.lat = body.lat;
    if (body.lng !== undefined) updateData.lng = body.lng;
    if (body.notes !== undefined) updateData.notes = body.notes;
    if (body.elevation !== undefined) updateData.elevation = body.elevation;
    if (body.pivot_acres !== undefined) updateData.pivot_acres = body.pivot_acres;
    if (body.water_source !== undefined) updateData.water_source = body.water_source;
    if (body.fuel_source !== undefined) updateData.fuel_source = body.fuel_source;
    if (body.soil_type !== undefined) updateData.soil_type = body.soil_type;
    if (body.placement_notes !== undefined) updateData.placement_notes = body.placement_notes;
    if (body.irrigation_type !== undefined) updateData.irrigation_type = body.irrigation_type;
    if (body.row_direction !== undefined) updateData.row_direction = body.row_direction;
    if (body.nrcs_field !== undefined) updateData.nrcs_field = body.nrcs_field;
    if (body.billing_entity !== undefined) {
      if (!Array.isArray(body.billing_entity)) {
        const existing = await dataRequest({table:'fields',id:fieldId});
        if (!existing.ok) return existing;
        if ((await existing.json()).billing_entity.length > 1) return NextResponse.json({error:'This field has multiple billing entities. Submit the complete billing selection; no links were changed.'},{status:409});
      }
      updateData.billing_entity = Array.isArray(body.billing_entity) ? body.billing_entity : body.billing_entity ? [Number(body.billing_entity)] : [];
    }
    // Drip irrigation fields
    if (body.drip_tubing_direction !== undefined) updateData.drip_tubing_direction = body.drip_tubing_direction;
    if (body.drip_tubing_spacing !== undefined) updateData.drip_tubing_spacing = body.drip_tubing_spacing;
    if (body.drip_emitter_spacing !== undefined) updateData.drip_emitter_spacing = body.drip_emitter_spacing;
    if (body.drip_zones !== undefined) updateData.drip_zones = body.drip_zones;
    if (body.drip_gpm !== undefined) updateData.drip_gpm = body.drip_gpm;
    if (body.drip_depth !== undefined) updateData.drip_depth = body.drip_depth;
    // PLSS location fields
    if (body.plss_township !== undefined) updateData.plss_township = body.plss_township;
    if (body.plss_range !== undefined) updateData.plss_range = body.plss_range;
    if (body.plss_section !== undefined) updateData.plss_section = body.plss_section;
    if (body.plss_description !== undefined) updateData.plss_description = body.plss_description;
    if (body.allocation_in_per_year !== undefined) {
      let allocation: number | null;
      try {
        allocation = parseAllocationInches(body.allocation_in_per_year);
      } catch {
        return NextResponse.json({ error: 'Allocation must be a number of inches' }, { status: 400 });
      }
      if (await allocationColumnReady()) updateData.allocation_in_per_year = allocation;
      else if (allocation != null) {
        return NextResponse.json({ error: 'Allocation is not stored yet' }, { status: 400 });
      }
    }

    // Auto-fetch soil type and elevation when lat/lng are provided and not explicitly set
    if (body.lat !== undefined && body.lng !== undefined) {
      try {
        const [soilType, elevation] = await Promise.all([
          body.soil_type === undefined ? fetchSoilType(body.lat, body.lng) : Promise.resolve(null),
          body.elevation === undefined ? fetchElevation(body.lat, body.lng) : Promise.resolve(null),
        ]);
        if (soilType) updateData.soil_type = soilType;
        if (elevation) updateData.elevation = elevation;
      } catch {
        // Don't fail the save if soil/elevation lookup fails
      }
    }

    // Add space variants for Database field name compatibility
    const patchData = addSpaceVariants(updateData);

    const url = { table: 'fields', id: fieldId };

    const response = await dataRequest(url, { method: 'PATCH', body: JSON.stringify(patchData) });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Database API error:', response.status, errorText);
      console.error('Update payload was:', JSON.stringify(patchData, null, 2));
      return NextResponse.json(
        { error: `Failed to update field: ${errorText}` },
        { status: response.status }
      );
    }

    const updatedField = await response.json();

    // Bust the Next.js cache so a page refresh picks up the change immediately
    bustTableCache('fields');
    revalidatePath('/fields');

    return NextResponse.json(updatedField);
  } catch (error) {
    console.error('Error updating field:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
});

export const GET = withApiAuth(async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const fieldId = parseInt(id, 10);

    if (isNaN(fieldId)) {
      return NextResponse.json(
        { error: 'Invalid field ID' },
        { status: 400 }
      );
    }

    const url = { table: 'fields', id: fieldId };

    const response = await dataRequest(url, {  });

    if (!response.ok) {
      return NextResponse.json(
        { error: 'Field not found' },
        { status: response.status }
      );
    }

    const field = await response.json();

    return NextResponse.json(field);
  } catch (error) {
    console.error('Error fetching field:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
});

export const DELETE = withApiAuth(async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const fieldId = parseInt(id, 10);

    if (isNaN(fieldId)) {
      return NextResponse.json(
        { error: 'Invalid field ID' },
        { status: 400 }
      );
    }

    const url = { table: 'fields', id: fieldId };
    const response = await dataRequest(url, { method: 'DELETE' });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Database API error:', response.status, errorText);
      return NextResponse.json(
        { error: 'Failed to delete field' },
        { status: response.status }
      );
    }

    bustTableCache('fields');
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting field:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
});
