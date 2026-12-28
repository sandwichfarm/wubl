interface Axis {
  count: number;
  offset: number;
  size: number;
  step: number;
  cursor: number;
}

/** One extra row or lane on either side, plus the cursor even after an off-screen jump. */
export function trackerIndices({ count, offset, size, step, cursor }: Axis): number[] {
  const start = Math.max(0, Math.floor(offset / step) - 1);
  const end = Math.min(count, Math.ceil((offset + size) / step) + 1);
  const indices = Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
  if (cursor >= 0 && cursor < count && (cursor < start || cursor >= end)) indices.push(cursor);
  return indices;
}

/** Keep the real cursor control mounted, including while its window is being revealed. */
export function trackerSlice(indices: number[], cursor: number, limit: number): number[] {
  if (limit >= indices.length) return indices;
  const shown = indices.slice(0, limit);
  // A jump during fill can need one extra row. Replacing the last admitted row
  // would detach a focused button when ArrowDown crosses the current boundary.
  if (!shown.includes(cursor) && indices.includes(cursor)) shown.push(cursor);
  return shown;
}

// Keep each row intact. A cell contains three buttons. A very wide window gets one full row.
export function trackerBatch(columns: number): number {
  return Math.max(1, Math.floor(72 / Math.max(1, columns)));
}

interface Fill {
  limit: number;
  demand: number;
  columns: number;
  draw: (limit: number) => void;
}

/** One pending batch per grid. Only advance a count, never replay a captured cursor or scene. */
export function queueTrackerRows({ limit, demand, columns, draw }: Fill): (() => void) | undefined {
  if (limit >= demand) return;
  let active = true;
  const timer = setTimeout(() => {
    if (active) draw(limit + trackerBatch(columns));
  }, 12);
  return () => {
    active = false;
    clearTimeout(timer);
  };
}
