// Cached full probe list shared by Probe lookup and Rack scan.
// The phone keeps one copy so a scan can resolve serials without a round trip.

export interface ProbeIndexEntry {
  id: number;
  serialNumber: string;
  brand: string;
  billingEntity: string;
  rack: string;
  rackSlot: string;
  currentField: string;
  statusId: number | null;
  status: string;
}

export interface ProbeIndexCache {
  results: ProbeIndexEntry[];
  racks: string[];
  builtAt: number;
}

export const PROBE_INDEX_KEY = 'af-probe-index-supabase-v2';

export function readProbeIndexCache(): ProbeIndexCache | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PROBE_INDEX_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ProbeIndexCache>;
    if (!Array.isArray(parsed.results) || parsed.results.length === 0) return null;
    return {
      results: parsed.results,
      racks: Array.isArray(parsed.racks) ? parsed.racks.filter((rack): rack is string => typeof rack === 'string' && rack.trim() !== '') : [],
      builtAt: typeof parsed.builtAt === 'number' ? parsed.builtAt : 0,
    };
  } catch {
    return null;
  }
}

export function writeProbeIndexCache(cache: ProbeIndexCache) {
  try {
    window.localStorage.setItem(PROBE_INDEX_KEY, JSON.stringify(cache));
  } catch { /* private mode / quota */ }
}

export async function fetchProbeIndex(): Promise<ProbeIndexCache | null> {
  const res = await fetch('/api/installer/probe-index', { cache: 'no-store' });
  if (!res.ok) return null;
  const data = await res.json();
  if (!Array.isArray(data.results) || data.results.length === 0) return null;
  const cache: ProbeIndexCache = {
    results: data.results as ProbeIndexEntry[],
    racks: Array.isArray(data.racks)
      ? data.racks.filter((rack: unknown): rack is string => typeof rack === 'string' && rack.trim() !== '')
      : [],
    builtAt: typeof data.builtAt === 'number' ? data.builtAt : Date.now(),
  };
  writeProbeIndexCache(cache);
  return cache;
}
