'use client';

import { useEffect, useState } from 'react';

export default function FieldLegalRow({ fieldId }: { fieldId: number }) {
  const [legal, setLegal] = useState<string | null>(null);

  useEffect(() => {
    let cancel = false;
    setLegal(null);
    fetch(`/api/legal-locations?fieldId=${fieldId}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { legal?: string | null } | null) => {
        if (!cancel) setLegal(body?.legal?.trim() || null);
      })
      .catch(() => {
        if (!cancel) setLegal(null);
      });
    return () => { cancel = true; };
  }, [fieldId]);

  return (
    <div className="detail-row">
      <span className="detail-label">Legal</span>
      <span className="detail-value detail-value-wrap">{legal || '—'}</span>
    </div>
  );
}
