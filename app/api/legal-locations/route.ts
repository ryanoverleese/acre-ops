import { NextRequest, NextResponse } from 'next/server';
import { withApiAuth } from '@/lib/supabase/api';
import { loadFieldLegal, loadLegalReport } from '@/lib/legal-locations';
import { DataError, positiveId } from '@/lib/supabase/registry';

export const GET = withApiAuth(async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const fieldId = params.get('fieldId');
  const operationId = params.get('operationId');

  if (fieldId) {
    const legal = await loadFieldLegal(positiveId(fieldId));
    return NextResponse.json({ legal });
  }

  if (!operationId) throw new DataError('Choose an operation', 400);
  const rawIds = params.get('fieldIds');
  const fieldIds = rawIds
    ? rawIds.split(',').filter(Boolean).map((id) => positiveId(id))
    : undefined;
  if (fieldIds && fieldIds.length > 500) throw new DataError('Too many fields', 400);
  const fields = await loadLegalReport(positiveId(operationId), fieldIds);
  return NextResponse.json({ fields });
});
