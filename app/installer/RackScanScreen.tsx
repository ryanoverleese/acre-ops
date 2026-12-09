'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchProbeIndex, readProbeIndexCache, type ProbeIndexEntry } from './probeIndex';
import {
  catalogFromIndex,
  compareRacks,
  countInStock,
  diffRack,
  loadRackScanStore,
  serialFromProbeQr,
  writeRackScanStore,
  type DiffRow,
  type RackScanStore,
} from './rackScan';

type ScannerControls = { stop: () => void };

function createBeepContext(): AudioContext {
  const Ctx = window.AudioContext
    || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) throw new Error('no audio');
  const ctx = new Ctx();
  void ctx.resume();
  // A one-sample buffer played inside the tap unlocks later beeps on iOS.
  const buffer = ctx.createBuffer(1, 1, 22050);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start(0);
  return ctx;
}

function beep(ctx: AudioContext | null) {
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') void ctx.resume();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 988;
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.06, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);
  } catch { /* ignore */ }
}

function vibrate() {
  try {
    navigator.vibrate?.(50);
  } catch { /* iOS Safari has no vibrate */ }
}

function prepareVideo(video: HTMLVideoElement) {
  video.muted = true;
  video.defaultMuted = true;
  video.autoplay = true;
  video.playsInline = true;
  video.setAttribute('muted', 'true');
  video.setAttribute('autoplay', 'true');
  video.setAttribute('playsinline', 'true');
  video.setAttribute('webkit-playsinline', 'true');
  video.disablePictureInPicture = true;
}

export default function RackScanScreen({ onBack }: { onBack: () => void }) {
  const [store, setStore] = useState<RackScanStore>(() => loadRackScanStore());
  const storeRef = useRef(store);
  const [reload, setReload] = useState(0);

  const [entries, setEntries] = useState<ProbeIndexEntry[] | null>(() => readProbeIndexCache()?.results ?? null);
  const [racks, setRacks] = useState<string[] | null>(() => {
    const cached = readProbeIndexCache();
    return cached && cached.racks.length ? [...cached.racks].sort(compareRacks) : null;
  });
  const [indexError, setIndexError] = useState(false);
  const [live, setLive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<ScannerControls | null>(null);
  const startToken = useRef(0);
  const audioRef = useRef<AudioContext | null>(null);

  const update = useCallback((recipe: (prev: RackScanStore) => RackScanStore) => {
    const next = recipe(storeRef.current);
    storeRef.current = next;
    writeRackScanStore(next);
    setStore(next);
  }, []);

  const stopCamera = useCallback(() => {
    startToken.current += 1;
    try { controlsRef.current?.stop(); } catch { /* already stopped */ }
    controlsRef.current = null;
    setLive(false);
    setStarting(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const apply = (results: ProbeIndexEntry[], nextRacks: string[]) => {
      if (cancelled) return;
      setEntries(results);
      setRacks([...nextRacks].sort(compareRacks));
      setIndexError(false);
    };
    const cached = readProbeIndexCache();
    if (cached) apply(cached.results, cached.racks);
    (async () => {
      try {
        const fresh = await fetchProbeIndex();
        if (cancelled) return;
        if (!fresh) {
          if (!cached?.results.length) setIndexError(true);
          return;
        }
        apply(fresh.results, fresh.racks);
      } catch {
        if (!cancelled && !cached?.results.length) setIndexError(true);
      }
    })();
    return () => { cancelled = true; };
  }, [reload, store.phase === 'review']);

  useEffect(() => {
    if (store.phase !== 'scan') return;
    void import('@zxing/browser');
    const onHide = () => {
      if (document.visibilityState === 'hidden') stopCamera();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      stopCamera();
    };
  }, [store.phase, stopCamera]);

  const accept = useCallback((text: string) => {
    const rack = storeRef.current.rack;
    if (!rack) return;
    const serial = serialFromProbeQr(text);
    if (!serial) return;
    const current = storeRef.current.scans[rack] ?? [];
    if (current.includes(serial)) return;
    const next = [...current, serial];
    update(prev => ({ ...prev, scans: { ...prev.scans, [rack]: next } }));
    beep(audioRef.current);
    vibrate();
  }, [update]);

  const startCamera = useCallback(() => {
    const video = videoRef.current;
    if (!video || !navigator.mediaDevices?.getUserMedia) {
      setCamError('Camera unavailable');
      return;
    }
    try {
      if (!audioRef.current) audioRef.current = createBeepContext();
      else void audioRef.current.resume();
    } catch { /* beep stays silent; scanning still works */ }

    prepareVideo(video);
    const token = ++startToken.current;
    try { controlsRef.current?.stop(); } catch { /* */ }
    controlsRef.current = null;
    setCamError(null);
    setLive(false);
    setStarting(true);

    // Request the rear camera inside the tap. Awaiting the decoder first
    // drops the user-gesture and iOS Safari rejects getUserMedia.
    const streamPromise = navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    });

    void (async () => {
      let stream: MediaStream | null = null;
      try {
        stream = await streamPromise;
        if (token !== startToken.current) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        const { BrowserQRCodeReader } = await import('@zxing/browser');
        const preview = videoRef.current;
        if (token !== startToken.current || !preview) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        prepareVideo(preview);
        const reader = new BrowserQRCodeReader(undefined, {
          delayBetweenScanAttempts: 180,
          delayBetweenScanSuccess: 120,
          tryPlayVideoTimeout: 8000,
        });
        const controls = await reader.decodeFromStream(stream, preview, (result) => {
          if (result) accept(result.getText());
        });
        if (token !== startToken.current) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
        setLive(true);
      } catch (err) {
        stream?.getTracks().forEach(track => track.stop());
        if (token !== startToken.current) return;
        const name = err instanceof DOMException ? err.name : '';
        setCamError(name === 'NotAllowedError' || name === 'SecurityError' ? 'Camera blocked' : 'Camera unavailable');
        setLive(false);
      } finally {
        if (token === startToken.current) setStarting(false);
      }
    })();
  }, [accept]);

  const rack = store.rack;
  const serials = rack ? (store.scans[rack] ?? []) : [];
  const last = serials.length ? serials[serials.length - 1] : null;

  const catalog = useMemo(() => (entries ? catalogFromIndex(entries) : null), [entries]);
  const diff = useMemo(
    () => (catalog && rack ? diffRack(rack, serials, catalog) : null),
    [catalog, rack, serials],
  );

  const openRack = (next: string) => {
    stopCamera();
    update(prev => ({ ...prev, rack: next, phase: 'scan' }));
  };

  const undo = () => {
    if (!rack || serials.length === 0) return;
    const next = serials.slice(0, -1);
    update(prev => {
      const scans = { ...prev.scans };
      if (next.length === 0) delete scans[rack];
      else scans[rack] = next;
      return { ...prev, scans };
    });
  };

  const clear = () => {
    if (!rack || serials.length === 0) return;
    update(prev => {
      const scans = { ...prev.scans };
      delete scans[rack];
      return { ...prev, scans };
    });
  };

  const back = () => {
    if (store.phase === 'review') {
      update(prev => ({ ...prev, phase: 'scan' }));
      return;
    }
    if (store.phase === 'scan') {
      stopCamera();
      update(prev => ({ ...prev, phase: 'pick' }));
      return;
    }
    onBack();
  };

  return (
    <div className="af-screen">
      <div className="af-topbar">
        <button
          type="button"
          onClick={back}
          style={{ color: 'var(--field-green)', padding: 6, display: 'flex', alignItems: 'center', background: 'none', border: 'none', cursor: 'pointer', minWidth: 44, minHeight: 44 }}
          aria-label="Back"
        >
          <svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6" /></svg>
        </button>
        <div style={{ textAlign: 'center' }}>
          <div className="af-topbar-title">{store.phase === 'pick' ? 'Rack scan' : rack}</div>
        </div>
        {store.phase === 'scan' ? (
          <button
            type="button"
            onClick={() => update(prev => ({ ...prev, phase: 'review' }))}
            style={{
              minWidth: 72, minHeight: 44, padding: '8px 14px',
              background: 'var(--field-green)', color: 'var(--bone)',
              borderRadius: 8, fontWeight: 700, fontSize: 15,
              letterSpacing: '0.06em', textTransform: 'uppercase',
            }}
          >
            Done
          </button>
        ) : <div style={{ width: 44 }} />}
      </div>

      {store.phase === 'pick' && (
        <div className="af-body" style={{ padding: '14px 14px 24px', background: 'var(--bone)' }}>
          {racks == null && !indexError && (
            <div style={{ textAlign: 'center', padding: '48px 0', color: 'var(--stone-500)', fontSize: 18 }}>…</div>
          )}
          {indexError && racks == null && (
            <div style={{ textAlign: 'center', padding: '48px 12px' }}>
              <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 14 }}>Couldn&apos;t load racks</div>
              <button
                type="button"
                onClick={() => { setIndexError(false); setReload(n => n + 1); }}
                style={{
                  minHeight: 52, minWidth: 140, padding: '0 18px',
                  background: 'var(--bone-raised)', color: 'var(--ink)',
                  border: '1.5px solid var(--stone-300)', borderRadius: 10,
                  fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase',
                }}
              >
                Retry
              </button>
            </div>
          )}
          {racks && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              {racks.map(side => {
                const count = store.scans[side]?.length ?? 0;
                return (
                  <button
                    key={side}
                    type="button"
                    onClick={() => openRack(side)}
                    style={{
                      minHeight: 76,
                      background: 'var(--bone-raised)',
                      border: '1px solid var(--border-1)',
                      borderRadius: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 2,
                      color: 'var(--ink)',
                    }}
                  >
                    <span style={{ fontSize: 24, fontWeight: 700, letterSpacing: '0.01em', lineHeight: 1 }}>{side}</span>
                    {count > 0 && (
                      <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--field-green)', fontVariantNumeric: 'tabular-nums' }}>{count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {store.phase === 'scan' && rack && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: 'var(--bone)' }}>
          <div style={{ flex: 1, minHeight: 180, position: 'relative', background: '#141414' }}>
            <video
              ref={videoRef}
              muted
              autoPlay
              playsInline
              aria-hidden
              style={{ width: '100%', height: '100%', objectFit: 'cover', background: '#141414', pointerEvents: 'none' }}
            />
            {live && (
              <div style={{
                position: 'absolute', left: '14%', right: '14%', top: '12%', bottom: '12%',
                border: '2px solid rgba(246,242,234,0.9)', borderRadius: 16, pointerEvents: 'none',
              }} />
            )}
            {!live && (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                {camError && <div style={{ color: '#F6F2EA', fontSize: 16, fontWeight: 700 }}>{camError}</div>}
                <button
                  type="button"
                  onClick={startCamera}
                  disabled={starting}
                  style={{
                    minWidth: 180, minHeight: 72, padding: '0 28px',
                    background: 'var(--field-green)', color: 'var(--bone)',
                    borderRadius: 12, fontWeight: 700, fontSize: 20,
                    letterSpacing: '0.06em', textTransform: 'uppercase',
                    opacity: starting ? 0.6 : 1,
                  }}
                >
                  {starting ? '…' : 'Start'}
                </button>
              </div>
            )}
          </div>
          <div style={{ padding: '14px 16px 16px', flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 44, fontWeight: 700, lineHeight: 0.95, letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums' }}>
                  {last ?? '—'}
                </div>
                <div style={{ marginTop: 6, fontSize: 18, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                  {last ? `${rack} slot ${serials.length}` : rack}
                </div>
              </div>
              <div style={{ fontSize: 40, fontWeight: 700, lineHeight: 1, color: 'var(--field-green)', fontVariantNumeric: 'tabular-nums' }}>
                {serials.length}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <button
                type="button"
                onClick={undo}
                disabled={serials.length === 0}
                style={{
                  flex: 1, minHeight: 52,
                  background: 'var(--bone-raised)', color: 'var(--ink)',
                  border: '1.5px solid var(--stone-300)', borderRadius: 10,
                  fontWeight: 700, fontSize: 15, letterSpacing: '0.06em', textTransform: 'uppercase',
                  opacity: serials.length === 0 ? 0.4 : 1,
                }}
              >
                Undo last
              </button>
              <button
                type="button"
                onClick={clear}
                disabled={serials.length === 0}
                style={{
                  minWidth: 104, minHeight: 52,
                  background: 'var(--bone-raised)', color: 'var(--ink)',
                  border: '1.5px solid var(--stone-300)', borderRadius: 10,
                  fontWeight: 700, fontSize: 15, letterSpacing: '0.06em', textTransform: 'uppercase',
                  opacity: serials.length === 0 ? 0.4 : 1,
                }}
              >
                Clear
              </button>
            </div>
          </div>
        </div>
      )}

      {store.phase === 'review' && rack && (
        <div className="af-body" style={{ padding: '0 0 28px', background: 'var(--bone)' }}>
          <div style={{
            margin: '12px 14px 0',
            background: 'var(--dry)',
            color: '#fff',
            textAlign: 'center',
            fontWeight: 700,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            fontSize: 13,
            padding: '11px 12px',
            borderRadius: 8,
          }}>
            Review only, not saved
          </div>
          {diff == null && !indexError && (
            <div style={{ textAlign: 'center', padding: '48px 0', color: 'var(--stone-500)', fontSize: 18 }}>…</div>
          )}
          {diff == null && indexError && (
            <div style={{ textAlign: 'center', padding: '48px 16px', fontSize: 16, fontWeight: 700 }}>Couldn&apos;t load Acre Ops</div>
          )}
          {diff && (
            <div style={{ padding: '16px 14px 0', display: 'flex', flexDirection: 'column', gap: 18 }}>
              <DiffSection title="Matched" rows={diff.matched} />
              <DiffSection title="Missing" rows={diff.missing} />
              <DiffSection title="Extra" rows={diff.extra} />
              <div style={{
                background: 'var(--bone-raised)',
                border: '1px solid var(--border-1)',
                borderRadius: 12,
                padding: '14px',
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                opacity: 0.55,
              }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 16 }}>Apply</div>
                  <div style={{ fontSize: 12, color: 'var(--stone-500)', marginTop: 2 }}>Not wired</div>
                </div>
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  aria-pressed="false"
                  aria-label="Apply, not wired"
                  style={{
                    width: 48, height: 28, borderRadius: 14, border: 'none', padding: 0,
                    background: 'var(--stone-100)', position: 'relative', cursor: 'not-allowed',
                  }}
                >
                  <span style={{
                    position: 'absolute', top: 3, left: 3,
                    width: 22, height: 22, borderRadius: 11,
                    background: 'var(--bone-raised)',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                  }} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DiffSection({ title, rows }: { title: string; rows: DiffRow[] }) {
  const count = countInStock(rows);
  return (
    <section>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', padding: '0 4px 8px' }}>
        <div className="af-eyebrow">{title}</div>
        <div style={{ fontSize: 22, fontWeight: 700, fontVariantNumeric: 'tabular-nums', lineHeight: 1 }}>{count}</div>
      </div>
      {rows.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {rows.map(row => (
            <div
              key={row.serial}
              style={{
                padding: '12px 14px',
                background: 'var(--bone-raised)',
                border: '1px solid var(--border-1)',
                borderRadius: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontSize: 18, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{row.serial}</span>
                {row.flag && (
                  <span style={{
                    fontSize: 11,
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    color: row.flag === 'Retired' ? 'var(--stone-700)' : 'var(--stressed)',
                    background: row.flag === 'Retired' ? 'var(--stone-50)' : 'color-mix(in oklab, var(--stressed) 14%, white)',
                    borderRadius: 999,
                    padding: '3px 8px',
                  }}>{row.flag}</span>
                )}
              </div>
              <div style={{ marginTop: 4, fontSize: 15, fontWeight: 600 }}>{row.place}</div>
              {row.also && <div style={{ marginTop: 2, fontSize: 14, color: 'var(--stone-700)' }}>{row.also}</div>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
