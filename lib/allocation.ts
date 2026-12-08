/** User-entered inches allowed per year. Blank is not set. Nothing here is computed. */

export function parseAllocationInches(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(n) || n < 0 || n > 9999.99) {
    throw new Error('Allocation must be a number of inches');
  }
  return Math.round(n * 100) / 100;
}

export function formatAllocation(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const text = (Math.round(value * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
  return `${text} in/yr`;
}
