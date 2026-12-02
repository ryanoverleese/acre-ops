import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { withApiAuth } from '@/lib/supabase/api';
import { bustTableCache } from '@/lib/supabase/adapter';
import { retireOrMergeField } from '@/lib/field-retirement-action';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export const POST = withApiAuth(async function POST(request: NextRequest, { params }: RouteParams, current) {
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  await retireOrMergeField(current, id, body?.mergeIntoFieldId ?? null, body?.reason ?? null);
  bustTableCache('fields');
  revalidatePath('/fields');
  revalidatePath(`/fields/${id}`);
  if (body?.mergeIntoFieldId) revalidatePath(`/fields/${body.mergeIntoFieldId}`);
  return NextResponse.json({ ok: true });
});
