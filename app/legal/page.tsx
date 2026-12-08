import LegalReportClient, { type LegalOperationOption } from './LegalReportClient';
import { getRows } from '@/lib/supabase/adapter';
import { staffMetadata } from '@/lib/site-metadata';

export const metadata = staffMetadata('legal');
export const dynamic = 'force-dynamic';

export default async function LegalLocationsPage() {
  const rows = await getRows<{ id: number; name?: string | null }>('operations', { orderBy: 'name' });
  const operations: LegalOperationOption[] = rows
    .map((row) => ({ id: row.id, name: (row.name || '').trim() }))
    .filter((row) => row.name)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);

  return <LegalReportClient operations={operations} />;
}
