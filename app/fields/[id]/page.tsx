import { notFound } from 'next/navigation';
import FieldMergeLine from '@/components/fields/FieldMergeLine';
import FieldRetireDialog from '@/components/fields/FieldRetireDialog';
import { loadFieldRecordPage } from '@/lib/field-retirement-action';
import { formatAllocation } from '@/lib/allocation';
import { staffMetadata } from '@/lib/site-metadata';

export const metadata = staffMetadata('fields');
export const dynamic = 'force-dynamic';

export default async function FieldRecordPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[1-9]\d*$/.test(id)) notFound();
  const field = await loadFieldRecordPage(Number(id));
  if (!field) notFound();

  return (
    <main className="field-record-page">
      <a className="field-record-back" href="/fields">Fields</a>
      <h1>{field.name}</h1>
      <dl className="field-record-facts">
        <div>
          <dt>Legal</dt>
          <dd>{field.legal || '—'}</dd>
        </div>
        <div>
          <dt>Allocation</dt>
          <dd>{formatAllocation(field.allocationInPerYear)}</dd>
        </div>
      </dl>
      {field.retiredAt && !field.mergedInto ? <p className="field-merge-line">Retired</p> : null}
      <FieldMergeLine mergedFrom={field.mergedFrom} mergedInto={field.mergedInto} />
      {field.reason ? <p className="field-merge-line">{field.reason}</p> : null}
      {field.retiredAt ? null : (
        <div className="field-record-actions">
          <FieldRetireDialog fieldId={field.id} fieldName={field.name} targets={field.targets} />
        </div>
      )}
    </main>
  );
}
