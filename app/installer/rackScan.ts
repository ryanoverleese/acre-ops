// Hands-free rack scan. Locations are probe_rack rows (rack text + slot),
// the same board the racks page and installer lookup treat as live.
// probes.rack_id is the old dropdown and is not used here.
// Nothing in this module writes to Acre Ops.

export const STATUS_RMA = 4;
export const STATUS_RETIRED = 5;

const STORAGE_KEY = 'af-rack-scan-v1';

export type ScanPhase = 'pick' | 'scan' | 'review';
export type StockFlag = 'RMA' | 'Retired';

export interface RackScanStore {
  rack: string | null;
  phase: ScanPhase;
  scans: Record<string, string[]>;
}

export interface CatalogProbe {
  serial: string;
  rack: string | null;
  slot: number | null;
  statusId: number | null;
}

export interface DiffRow {
  serial: string;
  /** Rack and slot together when a location exists ("8A slot 6"). */
  place: string;
  /** Second location, also "rack slot n", when the scan and the listing disagree. */
  also?: string;
  flag: StockFlag | null;
}

export interface RackDiff {
  matched: DiffRow[];
  missing: DiffRow[];
  extra: DiffRow[];
}

export function compareRacks(a: string, b: string): number {
  const parse = (rack: string) => {
    const match = /^(\d+)\s*(.*)$/.exec(rack.trim());
    return match
      ? { n: Number(match[1]), rest: match[2] }
      : { n: Number.MAX_SAFE_INTEGER, rest: rack };
  };
  const left = parse(a);
  const right = parse(b);
  if (left.n !== right.n) return left.n - right.n;
  return left.rest.localeCompare(right.rest);
}

/** Probe QR payload is "V" plus the serial. Anything else is ignored. */
export function serialFromProbeQr(payload: string): string | null {
  const match = /^V(\d+)$/i.exec(payload.trim());
  return match ? match[1] : null;
}

export function placeLabel(rack: string, slot: number | string): string {
  return `${rack} slot ${slot}`;
}

export function stockFlag(statusId: number | null): StockFlag | null {
  if (statusId === STATUS_RMA) return 'RMA';
  if (statusId === STATUS_RETIRED) return 'Retired';
  return null;
}

/** RMA and Retired stay visible in the diff but are not in-stock counts. */
export function countInStock(rows: DiffRow[]): number {
  return rows.reduce((sum, row) => sum + (row.flag == null ? 1 : 0), 0);
}

export function catalogFromIndex(entries: Array<{
  serialNumber?: string;
  rack?: string;
  rackSlot?: string;
  statusId?: number | null;
}>): CatalogProbe[] {
  const seen = new Set<string>();
  const catalog: CatalogProbe[] = [];
  for (const entry of entries) {
    const serial = String(entry.serialNumber ?? '').trim();
    if (!serial || seen.has(serial)) continue;
    seen.add(serial);
    const rack = entry.rack && entry.rack !== '—' ? entry.rack.trim() : null;
    const slotRaw = entry.rackSlot != null && entry.rackSlot !== '—' && entry.rackSlot !== ''
      ? Number(entry.rackSlot)
      : NaN;
    const statusRaw = entry.statusId == null ? null : Number(entry.statusId);
    catalog.push({
      serial,
      rack,
      slot: Number.isFinite(slotRaw) ? slotRaw : null,
      statusId: statusRaw != null && Number.isFinite(statusRaw) ? statusRaw : null,
    });
  }
  return catalog;
}

export function diffRack(side: string, serials: string[], catalog: CatalogProbe[]): RackDiff {
  const bySerial = new Map<string, CatalogProbe>();
  for (const probe of catalog) bySerial.set(probe.serial, probe);
  const scanned = new Set(serials);
  const matched: DiffRow[] = [];
  const extra: DiffRow[] = [];

  serials.forEach((serial, index) => {
    const scannedPlace = placeLabel(side, index + 1);
    const probe = bySerial.get(serial);
    if (!probe) {
      extra.push({ serial, place: 'Not in Acre Ops', also: `scanned ${scannedPlace}`, flag: null });
      return;
    }
    const flag = stockFlag(probe.statusId);
    if (probe.rack === side && probe.slot != null) {
      const listedPlace = placeLabel(side, probe.slot);
      matched.push({
        serial,
        place: scannedPlace,
        also: probe.slot !== index + 1 ? `listed ${listedPlace}` : undefined,
        flag,
      });
      return;
    }
    if (probe.rack && probe.slot != null) {
      extra.push({
        serial,
        place: placeLabel(probe.rack, probe.slot),
        also: `scanned ${scannedPlace}`,
        flag,
      });
      return;
    }
    extra.push({ serial, place: 'Not on a rack', also: `scanned ${scannedPlace}`, flag });
  });

  const missing: DiffRow[] = [];
  for (const probe of catalog) {
    if (probe.rack !== side || probe.slot == null || scanned.has(probe.serial)) continue;
    missing.push({
      serial: probe.serial,
      place: placeLabel(side, probe.slot),
      flag: stockFlag(probe.statusId),
    });
  }
  missing.sort((a, b) => slotOf(a.place) - slotOf(b.place) || a.serial.localeCompare(b.serial));

  return { matched, missing, extra };
}

function slotOf(place: string): number {
  const match = /(\d+)\s*$/.exec(place);
  return match ? Number(match[1]) : 0;
}

function cleanSerials(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !/^\d+$/.test(item) || out.includes(item)) continue;
    out.push(item);
  }
  return out;
}

export function emptyRackScanStore(): RackScanStore {
  return { rack: null, phase: 'pick', scans: {} };
}

export function loadRackScanStore(): RackScanStore {
  if (typeof window === 'undefined') return emptyRackScanStore();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyRackScanStore();
    const parsed = JSON.parse(raw) as Partial<RackScanStore>;
    const scans: Record<string, string[]> = {};
    if (parsed.scans && typeof parsed.scans === 'object') {
      for (const [rack, serials] of Object.entries(parsed.scans)) {
        const clean = cleanSerials(serials);
        if (rack.trim() && clean.length) scans[rack] = clean;
      }
    }
    const phase: ScanPhase = parsed.phase === 'scan' || parsed.phase === 'review' ? parsed.phase : 'pick';
    const rack = typeof parsed.rack === 'string' && parsed.rack.trim() ? parsed.rack : null;
    if ((phase === 'scan' || phase === 'review') && !rack) return { rack: null, phase: 'pick', scans };
    return { rack, phase, scans };
  } catch {
    return emptyRackScanStore();
  }
}

export function writeRackScanStore(store: RackScanStore) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch { /* private mode / quota */ }
}
