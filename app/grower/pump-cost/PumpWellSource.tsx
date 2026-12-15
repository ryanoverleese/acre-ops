'use client';

import { useEffect, useRef, useState } from 'react';
import { formatWellNumber, wellFill } from '@/lib/irrigation-wells';

const STORAGE_KEY = 'acre-pump-well-v1';

type FieldChoice = {
  id: number;
  name: string;
  operationId: number;
  operationName: string | null;
  acres: number | null;
};

type Well = {
  registration: string;
  gpm: number | null;
  staticFt: number | null;
  pumpingFt: number | null;
  year: number | null;
  inside: boolean;
  distanceFeet: number;
};

type Match = {
  mode: 'fill' | 'pick';
  expanded: boolean;
  chosen: Well | null;
  near: Well[];
  more: Well[];
};

function readPicks(): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

function writePick(fieldId: number, registration: string) {
  const picks = readPicks();
  picks[String(fieldId)] = registration;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(picks));
}

function levels(well: Well): string | null {
  if (well.staticFt != null && well.pumpingFt != null) {
    return `${formatWellNumber(well.staticFt)}/${formatWellNumber(well.pumpingFt)} ft`;
  }
  if (well.pumpingFt != null) return `${formatWellNumber(well.pumpingFt)} ft`;
  return null;
}

export default function PumpWellSource({
  resetKey,
  onApply,
  onField,
}: {
  resetKey: number;
  onApply: (next: { flow: string | null; lift: string | null; staticNote: string | null }) => void;
  onField: (field: { id: number; acres: number | null } | null) => void;
}) {
  const [fields, setFields] = useState<FieldChoice[]>([]);
  const [fieldId, setFieldId] = useState('');
  const [match, setMatch] = useState<Match | null>(null);
  const [chosen, setChosen] = useState<Well | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [changing, setChanging] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const onApplyRef = useRef(onApply);
  const onFieldRef = useRef(onField);
  onApplyRef.current = onApply;
  onFieldRef.current = onField;

  useEffect(() => {
    setFieldId('');
    setMatch(null);
    setChosen(null);
    setExpanded(false);
    setChanging(false);
    setUnavailable(false);
    onFieldRef.current(null);
  }, [resetKey]);

  useEffect(() => {
    let cancel = false;
    fetch('/api/grower-wells')
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { fields?: FieldChoice[] } | null) => {
        if (!cancel && Array.isArray(body?.fields)) setFields(body.fields);
      })
      .catch(() => {});
    return () => { cancel = true; };
  }, []);

  useEffect(() => {
    if (!fieldId) {
      setMatch(null);
      setChosen(null);
      setUnavailable(false);
      return;
    }
    const field = fields.find((item) => String(item.id) === fieldId);
    if (!field) return;
    const controller = new AbortController();
    setUnavailable(false);
    setMatch(null);
    setChosen(null);
    const params = new URLSearchParams({ field: fieldId });
    if (field.operationName) params.set('op', String(field.operationId));
    fetch(`/api/grower-wells?${params}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error('unavailable');
        return res.json() as Promise<Match>;
      })
      .then((body) => {
        if (controller.signal.aborted) return;
        const near = Array.isArray(body.near) ? body.near : [];
        const more = Array.isArray(body.more) ? body.more : [];
        const next: Match = {
          mode: body.mode === 'fill' ? 'fill' : 'pick',
          expanded: Boolean(body.expanded),
          chosen: body.chosen ?? null,
          near,
          more,
        };
        setMatch(next);
        setExpanded(next.expanded);
        const saved = readPicks()[fieldId];
        const remembered = [...near, ...more].find((well) => well.registration === saved);
        if (remembered) {
          setChosen(remembered);
          setChanging(false);
          onApplyRef.current(wellFill(remembered));
          return;
        }
        if (next.mode === 'fill' && next.chosen) {
          setChosen(next.chosen);
          setChanging(false);
          onApplyRef.current(wellFill(next.chosen));
          return;
        }
        setChanging(true);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        if (!controller.signal.aborted) setUnavailable(true);
      });
    return () => controller.abort();
  }, [fieldId, fields]);

  const choose = (well: Well) => {
    if (!fieldId) return;
    writePick(Number(fieldId), well.registration);
    setChosen(well);
    setChanging(false);
    onApply(wellFill(well));
  };

  const showList = match != null && (match.mode === 'pick' || changing) && (chosen == null || changing);
  const shown = match == null ? [] : (expanded ? [...match.near, ...match.more] : match.near);
  const showChosen = chosen != null && !changing;

  return (
    <div className="pump-well-source">
      {fields.length > 0 && (
        <label className="pump-field" htmlFor="pump-field">
          <span className="pump-label">Field</span>
          <span className="pump-control">
            <select
              id="pump-field"
              value={fieldId}
              onChange={(event) => {
                const id = event.target.value;
                setFieldId(id);
                const field = fields.find((item) => String(item.id) === id);
                onFieldRef.current(field ? { id: field.id, acres: field.acres } : null);
              }}
            >
              <option value="" />
              {fields.map((field) => (
                <option key={`${field.operationId}-${field.id}`} value={field.id}>
                  {field.operationName ? `${field.name} · ${field.operationName}` : field.name}
                </option>
              ))}
            </select>
          </span>
        </label>
      )}
      {unavailable && <div className="pump-unavailable" role="status">Wells unavailable</div>}
      {showChosen && chosen && (
        <button type="button" className="pump-well-chosen" onClick={() => setChanging(true)}>
          <span>{chosen.registration}</span>
          {chosen.gpm != null && <span>{formatWellNumber(chosen.gpm)} gpm</span>}
          {levels(chosen) && <span>{levels(chosen)}</span>}
          {chosen.year != null && <span>{chosen.year}</span>}
          <span className="pump-well-change">Change</span>
        </button>
      )}
      {showList && (
        <>
          <ul className="pump-wells">
            {shown.map((well) => (
              <li key={well.registration}>
                <button
                  type="button"
                  className={chosen?.registration === well.registration ? 'is-selected' : undefined}
                  onClick={() => choose(well)}
                >
                  <span>{well.registration}</span>
                  {well.gpm != null && <span>{formatWellNumber(well.gpm)} gpm</span>}
                  {!well.inside && <span>{well.distanceFeet} ft</span>}
                </button>
              </li>
            ))}
          </ul>
          {match && !expanded && match.more.length > 0 && (
            <button type="button" className="pump-more" onClick={() => setExpanded(true)}>More</button>
          )}
        </>
      )}
    </div>
  );
}
