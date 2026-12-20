import { expect, it } from 'vitest';
import { PINNED, revealTrack, timelineRows, visibleTracks } from '../src/ui/timeline-rows.ts';

it('fits the CSS lanes and accounts for automation and the add-track control', () => {
  const fitted = timelineRows([1,0,2],null,424,true);
  expect(fitted.tops).toEqual([58,172,222]);
  expect(fitted.trackHeight).toBe(50);
  expect(fitted.grid).toBe('22px 18px 18px minmax(26px, 1fr) 64px minmax(26px, 1fr) minmax(26px, 1fr) 64px 64px 24px');
  expect(visibleTracks(fitted,0,424)).toEqual({from:0,to:3});
  const full = timelineRows(Array(64).fill(0),null,500,false);
  expect(full.grid.endsWith('24px')).toBe(false);
  expect(full.trackHeight).toBe(26);
  expect(full.tops[63]).toBe(PINNED + 63*26);
});

it('culls hidden rows and avoids mounting every preview in automation-only views', () => {
  const rows = timelineRows([0,5,0,0],32,150,true);
  expect(visibleTracks(rows,0,150)).toEqual({from:0,to:2});
  expect(visibleTracks(rows,96,150)).toEqual({from:2,to:3});
  expect(visibleTracks(rows,384,150)).toEqual({from:2,to:4});
  expect(visibleTracks(timelineRows([],null,0,true),0,0)).toEqual({from:0,to:1});
});

it('scrolls only far enough to reveal a selected track', () => {
  expect(revealTrack(120,32,200,0)).toBeNull();
  expect(revealTrack(120,32,200,74)).toBe(62);
  expect(revealTrack(300,32,200,0)).toBe(132);
  expect(revealTrack(300,180,120,0)).toBe(242);
});
