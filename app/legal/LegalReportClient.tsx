'use client';

import { useEffect, useMemo, useState } from 'react';
import SearchableSelect from '@/components/SearchableSelect';
import BoundaryPrintMap from '@/components/legal/BoundaryPrintMap';
import { formatAllocation } from '@/lib/allocation';
import { legalDownloadName, legalGeoJSON, legalKml, type LegalExportField } from '@/lib/legal-export';

export type LegalOperationOption = { id: number; name: string };

type ReportField = LegalExportField & { id: number };

function download(filename: string, mime: string, body: string) {
  const blob = new Blob([body], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function coord(field: ReportField): string {
  if (field.latitude == null || field.longitude == null) return '—';
  return `${field.latitude.toFixed(5)}, ${field.longitude.toFixed(5)}`;
}

export default function LegalReportClient({ operations }: { operations: LegalOperationOption[] }) {
  const [operationId, setOperationId] = useState('');
  const [fields, setFields] = useState<ReportField[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(false);

  const operation = operations.find((item) => String(item.id) === operationId) || null;

  useEffect(() => {
    if (!operationId) {
      setFields([]);
      setPicked(new Set());
      return;
    }
    let cancel = false;
    setFields([]);
    setPicked(new Set());
    setLoading(true);
    fetch(`/api/legal-locations?operationId=${operationId}`)
      .then((response) => (response.ok ? response.json() : { fields: [] }))
      .then((body: { fields?: ReportField[] }) => {
        if (cancel) return;
        const next = body.fields || [];
        setFields(next);
        setPicked(new Set(next.map((field) => field.id)));
      })
      .catch(() => {
        if (!cancel) {
          setFields([]);
          setPicked(new Set());
        }
      })
      .finally(() => {
        if (!cancel) setLoading(false);
      });
    return () => { cancel = true; };
  }, [operationId]);

  const shown = useMemo(
    () => fields.filter((field) => picked.has(field.id)),
    [fields, picked],
  );

  const toggle = (id: number) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const save = (kind: 'geojson' | 'kml') => {
    if (!operation) return;
    const filename = legalDownloadName(operation.name, kind);
    if (kind === 'geojson') {
      download(filename, 'application/geo+json', legalGeoJSON(shown));
      return;
    }
    download(filename, 'application/vnd.google-earth.kml+xml', legalKml(operation.name, shown));
  };

  return (
    <div className="page-container legal-report">
      <div className="page-header">
        <h1 className="page-title">{operation?.name || 'Legal locations'}</h1>
        <div className="legal-tools no-print">
          <SearchableSelect
            value={operationId}
            onChange={setOperationId}
            options={operations.map((item) => ({ value: String(item.id), label: item.name }))}
            placeholder="Operation"
            style={{ minWidth: 220 }}
          />
          <button type="button" className="btn" onClick={() => window.print()} disabled={!shown.length}>Print</button>
          <button type="button" className="btn" onClick={() => save('geojson')} disabled={!shown.length}>GeoJSON</button>
          <button type="button" className="btn" onClick={() => save('kml')} disabled={!shown.length}>KML</button>
        </div>
      </div>

      {operation && fields.length > 0 && (
        <div className="legal-picks no-print">
          {fields.map((field) => (
            <label key={field.id}>
              <input
                type="checkbox"
                checked={picked.has(field.id)}
                onChange={() => toggle(field.id)}
              />
              {field.name}
            </label>
          ))}
        </div>
      )}

      {loading ? null : (
        <div className="legal-grid">
          {shown.map((field) => (
            <article key={field.id} className="legal-card">
              <h2>{field.name}</h2>
              <dl>
                <div>
                  <dt>Legal</dt>
                  <dd>{field.legal || '—'}</dd>
                </div>
                <div>
                  <dt>Acres</dt>
                  <dd>{field.acres == null ? '—' : field.acres}</dd>
                </div>
                <div>
                  <dt>Centroid</dt>
                  <dd>{coord(field)}</dd>
                </div>
                <div>
                  <dt>Allocation</dt>
                  <dd>{formatAllocation(field.allocationInPerYear)}</dd>
                </div>
              </dl>
              <BoundaryPrintMap geometry={field.geometry} />
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
