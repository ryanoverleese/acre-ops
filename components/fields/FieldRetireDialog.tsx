'use client';

import { useState } from 'react';
import type { FieldNameLink } from '@/lib/field-retirement';

export default function FieldRetireDialog({
  fieldId,
  fieldName,
  targets,
}: {
  fieldId: number;
  fieldName: string;
  targets: FieldNameLink[];
}) {
  const [open, setOpen] = useState(false);
  const [merge, setMerge] = useState(false);
  const [targetId, setTargetId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const choices = targets
    .filter((target) => target.id !== fieldId)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);

  function close() {
    if (busy) return;
    setOpen(false);
    setError('');
  }

  async function confirm() {
    if (merge && !targetId) {
      setError('Choose a field');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/fields/${fieldId}/retire`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mergeIntoFieldId: merge ? Number(targetId) : null,
          reason: reason.trim() || null,
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        setError(typeof body.error === 'string' ? body.error : 'Could not retire this field');
        setBusy(false);
        return;
      }
      window.location.href = `/fields/${fieldId}`;
    } catch {
      setError('Could not retire this field');
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>
        Retire
      </button>
      {open ? (
        <div className="detail-panel-overlay" onClick={close}>
          <div
            className="detail-panel field-retire-panel"
            role="dialog"
            aria-labelledby="field-retire-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="detail-panel-header">
              <h3 id="field-retire-title">Retire {fieldName}</h3>
              <button type="button" className="close-btn" onClick={close} aria-label="Close">
                <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" width="20" height="20">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="detail-panel-content">
              <div className="edit-form">
                <div className="field-retire-switch">
                  <span id="field-merge-switch-label">Merge into another field</span>
                  <button
                    type="button"
                    className="map-ios-switch"
                    role="switch"
                    aria-checked={merge}
                    aria-labelledby="field-merge-switch-label"
                    onClick={() => {
                      setMerge((on) => !on);
                      setError('');
                    }}
                  />
                </div>
                {merge ? (
                  <select
                    className="field-retire-select"
                    aria-label="Field"
                    value={targetId}
                    onChange={(event) => setTargetId(event.target.value)}
                  >
                    <option value="">Choose field</option>
                    {choices.map((target) => (
                      <option key={target.id} value={target.id}>{target.name}</option>
                    ))}
                  </select>
                ) : null}
                <input
                  className="field-retire-reason"
                  aria-label="Reason"
                  placeholder="Reason"
                  value={reason}
                  maxLength={500}
                  onChange={(event) => setReason(event.target.value)}
                />
                {error ? <p className="field-retire-error">{error}</p> : null}
              </div>
            </div>
            <div className="detail-panel-footer">
              <button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={confirm} disabled={busy}>
                {busy ? 'Saving...' : merge ? 'Merge' : 'Retire'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
