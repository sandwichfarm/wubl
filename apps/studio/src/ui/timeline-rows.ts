// Keep the CSS grid, preview culling and overview drag on the same row model.
// Ruler, tempo and markers remain pinned when the track lanes scroll.
const HEADER = [22,18,18];
export const PINNED = HEADER.reduce((sum,n) => sum+n, 0);
const AUTOMATION = 64;
const MIN_TRACK = 26;
const ADD_TRACK = 24;

export function timelineRows(automation: readonly number[], zoom: number | null, height: number, canAdd: boolean) {
  const count = Math.max(1, automation.length);
  const fixed = PINNED + (canAdd ? ADD_TRACK : 0) + automation.reduce((sum,n) => sum+n*AUTOMATION, 0);
  const trackHeight = zoom ?? Math.max(MIN_TRACK, (height-fixed)/count);
  const track = zoom === null ? `minmax(${MIN_TRACK}px, 1fr)` : `${zoom}px`;
  let top = PINNED;
  const tops = automation.map(n => {
    const start = top;
    top += trackHeight + n*AUTOMATION;
    return start;
  });
  const sizes = automation.map(n => track + ` ${AUTOMATION}px`.repeat(n));
  const grid = [...HEADER.map(h => h+'px'), ...sizes, ...(canAdd ? [ADD_TRACK+'px'] : [])].join(' ');
  return {count, tops, trackHeight, grid};
}

export function visibleTracks({ tops, trackHeight, count }: ReturnType<typeof timelineRows>, scroll: number, height: number) {
  const top = scroll + PINNED + 2;
  const bottom = scroll + height - 2;
  let from = 0;
  while (from < tops.length && tops[from]! + trackHeight <= top) from++;
  let to = from;
  while (to < tops.length && tops[to]! < bottom) to++;
  // Scrolling can leave only automation visible. Keep a single adjacent track
  // for overview navigation and the one-row preview margin on either side.
  if (from === to) return {from:Math.min(from,count-1),to:Math.min(from+1,count)};
  return {from,to};
}

export function revealTrack(top: number | undefined, rowHeight: number, viewport: number, scroll: number) {
  if (top === undefined) return null;
  const first = top - PINNED;
  const last = top + rowHeight - viewport;
  if (scroll > first) return first;
  if (scroll < last) return Math.min(first,last);
  return null;
}
