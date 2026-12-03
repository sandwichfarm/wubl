import { DESTS, DL_TIMES, FX, SOURCES, TABLES } from './params.ts';

/**
 * Factory presets: original patches, written as changes from INIT. Loading one
 * sets every param (the rest go back to their defaults), so a preset is a
 * complete patch. Unheard by a person so far: tuned by reading, not by ear.
 */

const T = (name: (typeof TABLES)[number]): number => TABLES.indexOf(name);
const DL = (name: (typeof DL_TIMES)[number]): number => DL_TIMES.indexOf(name);
const S = (name: (typeof SOURCES)[number]): number => SOURCES.indexOf(name);
const DST = (name: string): number => DESTS.findIndex((d) => d.name === name) + 1;
/** Matrix slot `n` (1-based): source → destination at `amt` %, optionally bipolar. */
const route = (n: number, src: (typeof SOURCES)[number], dst: string, amt: number, bi = false): Record<string, number> =>
  ({ [`x${n}src`]: S(src), [`x${n}dst`]: DST(dst), [`x${n}amt`]: amt, [`x${n}bi`]: bi ? 1 : 0 });
const order = (...names: (typeof FX)[number][]): Record<string, number> => {
  const rest = FX.filter((f) => !names.includes(f));
  return Object.fromEntries([...names, ...rest].map((f, k) => [`fx${k + 1}`, FX.indexOf(f)]));
};

export const PRESETS: readonly { name: string; values: Record<string, number> }[] = [
  { name: 'INIT', values: {} },
  { name: 'GLASS SUPERSAW', values: {
    atable: T('BASIC'), apos: 66.7, auni: 9, adet: 38, ablend: 80, bon: 1, btable: T('BASIC'), bpos: 66.7, boct: 1, buni: 5, bdet: 25, blevel: 45,
    fon: 1, ftype: 1, fcut: 6500, fres: 12, e1a: 4, e1d: 900, e1s: 80, e1r: 420,
    chon: 1, chmix: 30, dlon: 1, dltime: DL('1/8D'), dlmix: 22, dlmode: 1, rvon: 1, rvmix: 22, ...order('CHORUS', 'DELAY', 'REVERB'),
  } },
  { name: 'REESE ROLL', values: {
    atable: T('BASIC'), apos: 66.7, auni: 2, adet: 55, bon: 1, btable: T('DUAL SAW'), bpos: 40, buni: 2, bdet: 40, aoct: -1, boct: -1,
    fon: 1, ftype: 8, fcut: 700, fres: 25, fdrive: 30, fb: 1, subon: 1, subshape: 0, suboct: -2, sublevel: 60, subdirect: 1,
    l1div: 4, l1shape: 0, ...route(1, 'LFO 1', 'FIL CUT', 25, true), ...route(2, 'LFO 1', 'B POS', 40, true),
    dion: 1, dimode: 0, didrive: 30, dimix: 60, vmode: 2, porta: 60,
  } },
  { name: 'GROWL GATE', values: {
    atable: T('GROWL'), apos: 20, aoct: -1, auni: 3, adet: 15, awarp: 6, awamt: 20, subon: 1, sublevel: 55, suboct: -2,
    l1div: 11, l1shape: 7, l1n0: 0, l1n1: 100, l1n2: 30, l1n3: 85, l1n4: 0, l1n5: 70, l1n6: 100, l1n7: 20,
    ...route(1, 'LFO 1', 'A POS', 70), ...route(2, 'LFO 1', 'A WARP', 45), ...route(3, 'LFO 1', 'FIL CUT', 40),
    fon: 1, ftype: 9, fcut: 600, fres: 45, fdrive: 40, fs: 0,
    dion: 1, dimode: 4, didrive: 35, dimix: 50, coon: 1, comode: 1, cothresh: -24, coratio: 6, eqon: 1, eqlow: 3, eqhigh: 2,
    ...order('DIST', 'COMP', 'EQ'), vmode: 1, porta: 25,
  } },
  { name: 'WOBBLE 1/8', values: {
    atable: T('BASIC'), apos: 70, aoct: -1, auni: 2, adet: 20, bon: 1, btable: T('SYNC'), bpos: 30, boct: -1, blevel: 50,
    fon: 1, fb: 1, ftype: 1, fcut: 180, fres: 55, fdrive: 25,
    l1div: 11, l1shape: 0, ...route(1, 'LFO 1', 'FIL CUT', 72), ...route(2, 'LFO 1', 'B POS', 50),
    subon: 1, suboct: -2, sublevel: 50, subdirect: 1, dion: 1, dimode: 1, didrive: 25, dimix: 70, vmode: 1,
  } },
  { name: 'PLUCK KEYS', values: {
    atable: T('PWM'), apos: 25, auni: 3, adet: 15, bon: 1, btable: T('BASIC'), bpos: 33, boct: 1, blevel: 35,
    fon: 1, fb: 1, ftype: 1, fcut: 400, fres: 20, e1a: 1, e1d: 420, e1s: 0, e1r: 300, e2a: 0.5, e2d: 260, e2s: 0,
    ...route(1, 'ENV 2', 'FIL CUT', 60), ...route(2, 'VELO', 'FIL CUT', 20), dlon: 1, dltime: DL('1/8'), dlmix: 25, dlmode: 1, rvon: 1, rvmix: 18,
  } },
  { name: 'SLOW PRISM PAD', values: {
    atable: T('SHIMMER'), apos: 30, auni: 6, adet: 30, bon: 1, btable: T('FORMANT'), bpos: 50, buni: 4, bdet: 25, blevel: 55,
    e1a: 1800, e1d: 3000, e1s: 85, e1r: 2600, fon: 1, fb: 1, ftype: 0, fcut: 2400, fres: 15,
    l1rate: 0.12, ...route(1, 'LFO 1', 'A POS', 40, true), l2rate: 0.07, ...route(2, 'LFO 2', 'B POS', 35, true), ...route(3, 'LFO 2', 'FIL CUT', 15, true),
    hyon: 1, hymix: 40, chon: 1, chmix: 35, rvon: 1, rvsize: 85, rvmix: 45, ...order('HYPER', 'CHORUS', 'REVERB'),
  } },
  { name: 'TALKBOX', values: {
    atable: T('FORMANT'), apos: 0, auni: 2, adet: 10, l1div: 9, l1shape: 1, ...route(1, 'LFO 1', 'A POS', 100),
    fon: 1, ftype: 15, fcut: 1000, fres: 40, fvar: 0, ...route(2, 'LFO 1', 'FIL VAR', 80), vmode: 2, porta: 80, chon: 1, chmix: 25,
  } },
  { name: 'FM BELLS', values: {
    atable: T('BELL'), apos: 60, arand: 0, bon: 1, btable: T('BASIC'), bpos: 0, boct: 2, blevel: 30, awarp: 13, awamt: 15,
    e1a: 1, e1d: 2200, e1s: 0, e1r: 1800, e2d: 900, e2s: 0, ...route(1, 'ENV 2', 'A POS', -50), ...route(2, 'ENV 2', 'A WARP', 30),
    rvon: 1, rvsize: 75, rvmix: 35, dlon: 1, dltime: DL('1/4'), dlmix: 20, dlmode: 1,
  } },
  { name: 'DIGITAL ARP', values: {
    atable: T('DIGITAL'), apos: 40, bon: 1, btable: T('CHIP'), bpos: 20, boct: 1, blevel: 40,
    e1a: 0.5, e1d: 180, e1s: 20, e1r: 120, e2d: 150, e2s: 0, ...route(1, 'ENV 2', 'A POS', 50), ...route(2, 'NOTE', 'B POS', 60),
    dion: 1, dimode: 6, didrive: 30, dimix: 50, dlon: 1, dltime: DL('1/16D'), dlfb: 55, dlmix: 30, dlmode: 1,
  } },
  { name: 'DRAWBAR', values: {
    atable: T('ORGAN'), apos: 45, auni: 2, adet: 8, e1a: 3, e1d: 100, e1s: 100, e1r: 60,
    l1rate: 5.5, ...route(1, 'LFO 1', 'A PITCH', 1, true), ...route(2, 'MACRO 1', 'A POS', 55), chon: 1, chrate: 5, chmix: 40, eqon: 1, eqlow: 2, eqmid: -2,
  } },
  { name: 'DEEP SUB', values: {
    aon: 0, subon: 1, subshape: 0, suboct: -1, sublevel: 90, noon: 0, e1a: 2, e1d: 1000, e1s: 100, e1r: 80,
    bon: 1, btable: T('BASIC'), bpos: 15, blevel: 20, coon: 1, cothresh: -12, coratio: 3, vmode: 2, porta: 40,
  } },
  { name: 'NOISE RISER', values: {
    aon: 0, noon: 1, nocolor: 0, nolevel: 70, fon: 1, fn: 1, ftype: 4, fcut: 300, fres: 50,
    e1a: 4000, e1d: 100, e1s: 100, e1r: 1200, e2a: 6000, e2s: 100, ...route(1, 'ENV 2', 'FIL CUT', 85), ...route(2, 'ENV 2', 'NOISE PCH', 40),
    phon: 1, phmix: 50, rvon: 1, rvsize: 90, rvmix: 50, ...order('PHASER', 'REVERB'),
  } },
  { name: 'SYNC SCREAM', values: {
    atable: T('BASIC'), apos: 66.7, awarp: 1, awamt: 30, auni: 4, adet: 18, e2d: 700, e2s: 10, ...route(1, 'ENV 2', 'A WARP', 55), ...route(2, 'MACRO 1', 'A WARP', 40),
    fon: 1, ftype: 10, fcut: 5000, fres: 25, fdrive: 45, dion: 1, dimode: 1, didrive: 20, dimix: 40, vmode: 2, porta: 70, rvon: 1, rvmix: 15,
  } },
  { name: 'ACID LINE', values: {
    atable: T('BASIC'), apos: 66.7, arand: 0, aoct: -1, fon: 1, ftype: 9, fcut: 280, fres: 75, fdrive: 30, fvar: 40,
    e1a: 0.5, e1d: 300, e1s: 60, e1r: 40, e2a: 0.5, e2d: 220, e2s: 0, ...route(1, 'ENV 2', 'FIL CUT', 55), ...route(2, 'VELO', 'FIL CUT', 25),
    vmode: 2, porta: 70, dion: 1, dimode: 0, didrive: 30, dimix: 60, dlon: 1, dltime: DL('1/8D'), dlmix: 20,
  } },
  { name: 'CHIPTUNE LEAD', values: {
    atable: T('CHIP'), apos: 15, arand: 0, l1rate: 6, l1delay: 250, l1rise: 300, ...route(1, 'LFO 1', 'A PITCH', 1.5, true),
    e1a: 0.5, e1d: 400, e1s: 70, e1r: 60, vmode: 2, porta: 30, dlon: 1, dltime: DL('1/8'), dlmix: 20,
  } },
  { name: 'MACRO MORPH', values: {
    atable: T('ADDITIVE'), apos: 10, auni: 5, adet: 22, bon: 1, btable: T('COMB'), bpos: 10, buni: 3, blevel: 50,
    ...route(1, 'MACRO 1', 'A POS', 80), ...route(2, 'MACRO 1', 'B POS', 80), ...route(3, 'MACRO 2', 'FIL CUT', 60), ...route(4, 'MACRO 3', 'VERB MIX', 70), ...route(5, 'MACRO 4', 'DIST DRV', 70),
    fon: 1, fb: 1, ftype: 1, fcut: 600, fres: 25, rvon: 1, rvmix: 0, dion: 1, didrive: 0, dimix: 100, dimode: 1, m2: 40,
  } },
];
