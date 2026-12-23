/** A pull can cover several processor calls only when both sides agree on their size. */
export const OFFLINE_BLOCK_FRAMES = 512;
export const MAX_OFFLINE_BLOCKS = 8;

/** Ignore unknown hints from older or third-party guests without changing their hello. */
export function helloFields(m: Record<string, unknown>) {
  const known = m.transport === undefined || m.transport === 'flow' || m.transport === 'legacy';
  const advertised = m.offlineSpans === undefined || m.offlineSpans === true;
  if (known && advertised) return m;
  const fields = { ...m };
  if (!known) delete fields.transport;
  if (!advertised) delete fields.offlineSpans;
  return fields;
}
