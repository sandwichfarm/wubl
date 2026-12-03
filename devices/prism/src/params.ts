import type { PageSpec, ParamSpec } from '@wubl/device';

/**
 * prism's parameters. They are the whole patch: the shell saves only parameter
 * values, so the mod matrix, FX order, drawn LFO nodes and voicing all live here.
 * Ids are a save format: never rename one.
 */

export const TABLES = ['BASIC', 'PWM', 'ADDITIVE', 'FORMANT', 'SYNC', 'FM', 'BELL', 'GROWL', 'DIGITAL', 'ORGAN', 'COMB', 'SHIMMER', 'FOLD', 'BUZZ', 'DUAL SAW', 'CHIP'] as const;
export const WARPS = ['OFF', 'SYNC', 'SYNC WIN', 'BEND+', 'BEND-', 'BEND+/-', 'PWM', 'ASYM+', 'ASYM-', 'ASYM+/-', 'FLIP', 'MIRROR', 'QUANTIZE', 'FM', 'AM', 'RM'] as const;
export const SUB_SHAPES = ['SINE', 'RND RECT', 'TRI', 'SAW', 'SQR', 'PULSE'] as const;
export const NOISES = ['WHITE', 'PINK', 'BROWN', 'BLUE', 'DIGITAL', 'CRACKLE'] as const;
export const FILTERS = ['LP12', 'LP24', 'HP12', 'HP24', 'BP12', 'BP24', 'NOTCH', 'PEAK', 'LADDER', 'ACID', 'DIRTY', 'COMB+', 'COMB-', 'FLANGE', 'PHASER', 'FORMANT', 'RING MOD', 'S&H'] as const;
export const LFO_SHAPES = ['SINE', 'TRI', 'SAW UP', 'SAW DN', 'SQUARE', 'S&H', 'SMOOTH', 'DRAW'] as const;
export const LFO_MODES = ['TRIG', 'ENV', 'OFF'] as const;
/** LFO and delay timing. HZ means "use RATE". Values are in beats. */
export const DIVS = ['HZ', '8 BAR', '4 BAR', '2 BAR', '1 BAR', '1/2', '1/2T', '1/4D', '1/4', '1/4T', '1/8D', '1/8', '1/8T', '1/16D', '1/16', '1/16T', '1/32', '1/64'] as const;
export const DIV_BEATS = [0, 32, 16, 8, 4, 2, 4 / 3, 1.5, 1, 2 / 3, 0.75, 0.5, 1 / 3, 0.375, 0.25, 1 / 6, 0.125, 0.0625];
/** Delay times: 1 BAR down to 1/64 (DIVS from DL_OFFSET); the delay line holds 4 s, a bar at 60 BPM. */
export const DL_OFFSET = 4;
export const DL_TIMES = DIVS.slice(DL_OFFSET);
export const VOICE_MODES = ['POLY', 'MONO', 'LEGATO'] as const;
export const UNI_MODES = ['LINEAR', 'SUPER', 'EXP', 'RANDOM'] as const;
export const DISTS = ['TUBE', 'SOFT', 'HARD', 'DIODE', 'LIN FOLD', 'SIN FOLD', 'DOWNSMPL', 'RECTIFY'] as const;
export const FX = ['HYPER', 'DIST', 'FLANGER', 'PHASER', 'CHORUS', 'DELAY', 'COMP', 'EQ', 'FILTER', 'REVERB'] as const;
export const FX_ON = ['hyon', 'dion', 'flon', 'phon', 'chon', 'dlon', 'coon', 'eqon', 'xfon', 'rvon'] as const;
export const MATRIX_SLOTS = 12;
export const LFO_NODES = 8;

export const SOURCES = ['OFF', 'ENV 1', 'ENV 2', 'ENV 3', 'LFO 1', 'LFO 2', 'LFO 3', 'LFO 4', 'VELO', 'NOTE', 'MACRO 1', 'MACRO 2', 'MACRO 3', 'MACRO 4', 'RAND 1', 'RAND 2'] as const;
export const SRC = { OFF: 0, ENV1: 1, LFO1: 4, VELO: 8, NOTE: 9, MACRO1: 10, RAND1: 14 } as const;

/**
 * Modulation destinations: the param each one moves (in its 0..1 travel), or a
 * virtual pitch offset (±24 semitones at full amount). `voice` ones are per note;
 * the rest follow the most recent note (Serum does the same for FX).
 */
export const DESTS: readonly { name: string; param: string | null; voice: boolean }[] = [
  { name: 'A POS', param: 'apos', voice: true }, { name: 'A PITCH', param: null, voice: true }, { name: 'A LEVEL', param: 'alevel', voice: true },
  { name: 'A PAN', param: 'apan', voice: true }, { name: 'A WARP', param: 'awamt', voice: true }, { name: 'A DETUNE', param: 'adet', voice: true },
  { name: 'A BLEND', param: 'ablend', voice: true }, { name: 'A PHASE', param: 'aphase', voice: true },
  { name: 'B POS', param: 'bpos', voice: true }, { name: 'B PITCH', param: null, voice: true }, { name: 'B LEVEL', param: 'blevel', voice: true },
  { name: 'B PAN', param: 'bpan', voice: true }, { name: 'B WARP', param: 'bwamt', voice: true }, { name: 'B DETUNE', param: 'bdet', voice: true },
  { name: 'B BLEND', param: 'bblend', voice: true }, { name: 'B PHASE', param: 'bphase', voice: true },
  { name: 'SUB LEVEL', param: 'sublevel', voice: true }, { name: 'SUB PAN', param: 'subpan', voice: true },
  { name: 'NOISE LVL', param: 'nolevel', voice: true }, { name: 'NOISE PCH', param: 'nopitch', voice: true },
  { name: 'FIL CUT', param: 'fcut', voice: true }, { name: 'FIL RES', param: 'fres', voice: true }, { name: 'FIL DRIVE', param: 'fdrive', voice: true },
  { name: 'FIL VAR', param: 'fvar', voice: true }, { name: 'FIL MIX', param: 'fmix', voice: true }, { name: 'FIL PAN', param: 'fpan', voice: true },
  { name: 'LFO1 RATE', param: 'l1rate', voice: true }, { name: 'LFO2 RATE', param: 'l2rate', voice: true },
  { name: 'LFO3 RATE', param: 'l3rate', voice: true }, { name: 'LFO4 RATE', param: 'l4rate', voice: true },
  { name: 'MASTER', param: 'master', voice: false },
  { name: 'HYPER MIX', param: 'hymix', voice: false }, { name: 'DIST DRV', param: 'didrive', voice: false }, { name: 'DIST MIX', param: 'dimix', voice: false },
  { name: 'FLANGE MIX', param: 'flmix', voice: false }, { name: 'PHASER FRQ', param: 'phfreq', voice: false }, { name: 'CHORUS MIX', param: 'chmix', voice: false },
  { name: 'DELAY FB', param: 'dlfb', voice: false }, { name: 'DELAY MIX', param: 'dlmix', voice: false }, { name: 'FXFIL CUT', param: 'xfcut', voice: false },
  { name: 'VERB SIZE', param: 'rvsize', voice: false }, { name: 'VERB MIX', param: 'rvmix', voice: false },
];
export const DEST_NAMES = ['OFF', ...DESTS.map((d) => d.name)];
/** Option values (1-based; 0 is OFF) of the two virtual pitch destinations. */
export const DEST = { APITCH: 2, BPITCH: 10 } as const;

const OFFON = ['OFF', 'ON'] as const;
const sw = (id: string, name: string, def: 0 | 1): ParamSpec => ({ id, name, min: 0, max: 1, default: def, step: 1, options: OFFON });
const pct = (id: string, name: string, def: number): ParamSpec => ({ id, name, min: 0, max: 100, default: def, unit: '%' });
const bip = (id: string, name: string, def = 0): ParamSpec => ({ id, name, min: -100, max: 100, default: def });
const ms = (id: string, name: string, min: number, max: number, def: number): ParamSpec => ({ id, name, min, max, default: def, curve: 'exp', unit: 'ms' });
const opt = (id: string, name: string, options: readonly string[], def = 0): ParamSpec => ({ id, name, min: 0, max: options.length - 1, default: def, step: 1, options });
const int = (id: string, name: string, min: number, max: number, def: number, unit?: string): ParamSpec => ({ id, name, min, max, default: def, step: 1, ...(unit ? { unit } : {}) });

function osc(x: 'a' | 'b'): ParamSpec[] {
  const X = x.toUpperCase();
  return [
    sw(`${x}on`, `${X} ON`, x === 'a' ? 1 : 0), opt(`${x}table`, `${X} TABLE`, TABLES, x === 'a' ? 0 : 0),
    pct(`${x}pos`, `${X} POS`, x === 'a' ? 33 : 0),
    int(`${x}oct`, `${X} OCT`, -4, 4, 0), int(`${x}semi`, `${X} SEMI`, -12, 12, 0, 'st'), { id: `${x}fine`, name: `${X} FINE`, min: -100, max: 100, default: 0, unit: 'ct' },
    int(`${x}uni`, `${X} UNISON`, 1, 16, 1), pct(`${x}det`, `${X} DETUNE`, 25), pct(`${x}blend`, `${X} BLEND`, 75),
    { id: `${x}phase`, name: `${X} PHASE`, min: 0, max: 360, default: 0 }, pct(`${x}rand`, `${X} RAND`, 100),
    opt(`${x}warp`, `${X} WARP`, WARPS), pct(`${x}wamt`, `${X} WARPAMT`, 0),
    bip(`${x}pan`, `${X} PAN`), pct(`${x}level`, `${X} LEVEL`, 75),
  ];
}
function env(i: number): ParamSpec[] {
  return [
    ms(`e${i}a`, `E${i} ATK`, 0.5, 32000, i === 1 ? 1 : 1), ms(`e${i}h`, `E${i} HOLD`, 0.1, 32000, 0.1), ms(`e${i}d`, `E${i} DEC`, 1, 32000, i === 1 ? 1000 : 1000),
    pct(`e${i}s`, `E${i} SUS`, i === 1 ? 100 : 0), ms(`e${i}r`, `E${i} REL`, 1, 32000, i === 1 ? 15 : 15),
    bip(`e${i}ac`, `E${i} A.CRV`, 0), bip(`e${i}dc`, `E${i} D.CRV`, -60), bip(`e${i}rc`, `E${i} R.CRV`, -60),
  ];
}
function lfo(i: number): ParamSpec[] {
  return [
    opt(`l${i}shape`, `L${i} SHAPE`, LFO_SHAPES), opt(`l${i}mode`, `L${i} MODE`, LFO_MODES), opt(`l${i}div`, `L${i} SYNC`, DIVS, 8),
    { id: `l${i}rate`, name: `L${i} RATE`, min: 0.02, max: 40, default: 2, curve: 'exp', unit: 'Hz' },
    ms(`l${i}rise`, `L${i} RISE`, 0.1, 16000, 0.1), ms(`l${i}delay`, `L${i} DELAY`, 0.1, 16000, 0.1),
    pct(`l${i}smooth`, `L${i} SMOOTH`, 0), { id: `l${i}phase`, name: `L${i} PHASE`, min: 0, max: 360, default: 0 },
  ];
}
// The DRAW shape's nodes start as a triangle-ish hump, so DRAW does something on first pick.
const NODE_DEFAULTS = [0, 50, 100, 75, 50, 25, 12, 0];

export const params: readonly ParamSpec[] = [
  ...osc('a'), ...osc('b'),
  sw('subon', 'SUB ON', 0), opt('subshape', 'SUB SHAPE', SUB_SHAPES), int('suboct', 'SUB OCT', -4, 4, -1), bip('subpan', 'SUB PAN'),
  pct('sublevel', 'SUB LEVEL', 75), sw('subdirect', 'SUB DIRECT', 0),
  sw('noon', 'NOISE ON', 0), opt('nocolor', 'NOISE TYPE', NOISES), pct('nopitch', 'NOISE PCH', 100), sw('nokey', 'NOISE KEY', 0),
  bip('nopan', 'NOISE PAN'), pct('nolevel', 'NOISE LVL', 25),
  sw('fon', 'FIL ON', 0), opt('ftype', 'FIL TYPE', FILTERS, 1),
  { id: 'fcut', name: 'CUTOFF', min: 20, max: 20000, default: 1200, curve: 'exp', unit: 'Hz' },
  pct('fres', 'RES', 10), pct('fdrive', 'DRIVE', 0), pct('fvar', 'VAR', 0), pct('fmix', 'FIL MIX', 100), bip('fpan', 'FIL PAN'), pct('fkey', 'KEYTRK', 0),
  sw('fa', 'FIL A', 1), sw('fb', 'FIL B', 0), sw('fn', 'FIL N', 0), sw('fs', 'FIL S', 0),
  ...env(1), ...env(2), ...env(3),
  ...lfo(1), ...lfo(2), ...lfo(3), ...lfo(4),
  ...[1, 2, 3, 4].flatMap((i) => NODE_DEFAULTS.map((d, k) => pct(`l${i}n${k}`, `L${i} N${k + 1}`, d))),
  pct('m1', 'MACRO 1', 0), pct('m2', 'MACRO 2', 0), pct('m3', 'MACRO 3', 0), pct('m4', 'MACRO 4', 0),
  ...Array.from({ length: MATRIX_SLOTS }, (_, s) => [
    opt(`x${s + 1}src`, `M${s + 1} SRC`, SOURCES), opt(`x${s + 1}dst`, `M${s + 1} DEST`, DEST_NAMES),
    bip(`x${s + 1}amt`, `M${s + 1} AMT`), opt(`x${s + 1}bi`, `M${s + 1} TYPE`, ['UNI', 'BI']),
  ]).flat(),
  pct('master', 'MASTER', 80), int('poly', 'POLY', 1, 16, 8), opt('vmode', 'VOICING', VOICE_MODES),
  ms('porta', 'PORTA', 1, 4000, 1), opt('unimode', 'UNI MODE', UNI_MODES, 1), pct('uniwidth', 'UNI WIDTH', 80),
  // FX
  sw('hyon', 'HYPER', 0), pct('hydet', 'HY DETUNE', 25), { id: 'hyrate', name: 'HY RATE', min: 0.05, max: 10, default: 0.6, curve: 'exp', unit: 'Hz' }, pct('hymix', 'HY MIX', 50),
  sw('dion', 'DIST', 0), opt('dimode', 'DIST MODE', DISTS), pct('didrive', 'DIST DRV', 25), pct('dimix', 'DIST MIX', 100),
  sw('flon', 'FLANGER', 0), { id: 'flrate', name: 'FL RATE', min: 0.02, max: 10, default: 0.25, curve: 'exp', unit: 'Hz' }, bip('flfb', 'FL FB', 50), pct('flmix', 'FL MIX', 50),
  sw('phon', 'PHASER', 0), { id: 'phrate', name: 'PH RATE', min: 0.02, max: 10, default: 0.3, curve: 'exp', unit: 'Hz' },
  { id: 'phfreq', name: 'PH FREQ', min: 100, max: 10000, default: 800, curve: 'exp', unit: 'Hz' }, bip('phfb', 'PH FB', 40), pct('phmix', 'PH MIX', 50),
  sw('chon', 'CHORUS', 0), { id: 'chrate', name: 'CH RATE', min: 0.02, max: 8, default: 0.8, curve: 'exp', unit: 'Hz' }, pct('chdepth', 'CH DEPTH', 40), pct('chmix', 'CH MIX', 50),
  sw('dlon', 'DELAY', 0), opt('dltime', 'DL TIME', DL_TIMES, DL_TIMES.indexOf('1/8')), pct('dlfb', 'DL FB', 40), opt('dlmode', 'DL MODE', ['NORMAL', 'PINGPONG']), pct('dlmix', 'DL MIX', 30),
  sw('coon', 'COMP', 0), { id: 'cothresh', name: 'CO THRESH', min: -48, max: 0, default: -18, unit: 'dB' }, { id: 'coratio', name: 'CO RATIO', min: 1, max: 20, default: 4, curve: 'exp' },
  opt('comode', 'CO MODE', ['SINGLE', 'MULTI']), pct('comix', 'CO MIX', 100),
  sw('eqon', 'EQ', 0), { id: 'eqlow', name: 'EQ LOW', min: -18, max: 18, default: 0, unit: 'dB' }, { id: 'eqmid', name: 'EQ MID', min: -18, max: 18, default: 0, unit: 'dB' }, { id: 'eqhigh', name: 'EQ HIGH', min: -18, max: 18, default: 0, unit: 'dB' },
  sw('xfon', 'FX FILTER', 0), opt('xftype', 'FXF TYPE', FILTERS, 0), { id: 'xfcut', name: 'FXF CUT', min: 20, max: 20000, default: 5000, curve: 'exp', unit: 'Hz' }, pct('xfres', 'FXF RES', 10), pct('xfmix', 'FXF MIX', 100),
  sw('rvon', 'REVERB', 0), pct('rvsize', 'RV SIZE', 60), pct('rvdamp', 'RV DAMP', 50), pct('rvwidth', 'RV WIDTH', 100), pct('rvmix', 'RV MIX', 25),
  ...FX.map((_, k) => opt(`fx${k + 1}`, `FX ${k + 1}`, FX, k)),
];

/** Pages: the encoder view of the main controls. The matrix, LFO nodes and FX order are listed in PARAMS without a page. */
export const pages: readonly PageSpec[] = [
  { name: 'A', params: ['atable', 'apos', 'awamt', 'alevel'] },
  { name: 'A UNI', params: ['auni', 'adet', 'ablend', 'apan'] },
  { name: 'A PITCH', params: ['aoct', 'asemi', 'afine', 'awarp'] },
  { name: 'A PHASE', params: ['aon', 'aphase', 'arand', 'ablend'] },
  { name: 'B', params: ['btable', 'bpos', 'bwamt', 'blevel'] },
  { name: 'B UNI', params: ['buni', 'bdet', 'bblend', 'bpan'] },
  { name: 'B PITCH', params: ['boct', 'bsemi', 'bfine', 'bwarp'] },
  { name: 'B PHASE', params: ['bon', 'bphase', 'brand', 'bblend'] },
  { name: 'SUB', params: ['subon', 'subshape', 'suboct', 'sublevel'] },
  { name: 'NOISE', params: ['noon', 'nocolor', 'nopitch', 'nolevel'] },
  { name: 'FILTER', params: ['fcut', 'fres', 'fdrive', 'ftype'] },
  { name: 'FIL 2', params: ['fon', 'fvar', 'fmix', 'fkey'] },
  { name: 'ENV 1', params: ['e1a', 'e1d', 'e1s', 'e1r'] },
  { name: 'ENV 2', params: ['e2a', 'e2d', 'e2s', 'e2r'] },
  { name: 'ENV 3', params: ['e3a', 'e3d', 'e3s', 'e3r'] },
  { name: 'LFO 1', params: ['l1shape', 'l1rate', 'l1div', 'l1mode'] },
  { name: 'LFO 2', params: ['l2shape', 'l2rate', 'l2div', 'l2mode'] },
  { name: 'LFO 3', params: ['l3shape', 'l3rate', 'l3div', 'l3mode'] },
  { name: 'LFO 4', params: ['l4shape', 'l4rate', 'l4div', 'l4mode'] },
  { name: 'MACROS', params: ['m1', 'm2', 'm3', 'm4'] },
  { name: 'VOICING', params: ['poly', 'vmode', 'porta', 'master'] },
  { name: 'UNISON', params: ['unimode', 'uniwidth', 'auni', 'buni'] },
];

export const PARAM_INDEX: ReadonlyMap<string, number> = new Map(params.map((p, i) => [p.id, i]));
export const idx = (id: string): number => {
  const i = PARAM_INDEX.get(id);
  if (i === undefined) throw new Error(`prism: no param ${id}`);
  return i;
};
