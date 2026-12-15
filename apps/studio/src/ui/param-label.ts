import { mixDevice, mixStrip, sendParam } from '@wubl/engine';

/** A param's name as the automation UI shows it. A module may repeat a name (drums: TUNE on every voice), so a
 * repeated one is qualified by its id: `kick_tune` → KICK TUNE, an id that does not end in the name → its whole id. */
export function paramLabel(list: readonly { device: string; param: string; name: string }[], o: { device: string; param: string; name: string }): string {
  const dup = list.some((x) => x.device === o.device && x.param !== o.param && x.name === o.name);
  if (!dup) return o.name;
  const id = o.param;
  const tail = o.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const head = id.toLowerCase().endsWith(tail) ? id.slice(0, id.length - tail.length).replace(/[_.\-\s]+$/, '') : id;
  return head ? `${head.replace(/[_.-]+/g, ' ').toUpperCase()} ${o.name}` : o.name;
}

/** One automatable param as the lane picker lists it (`min`..`max` in the param's own units, as lane points hold them). */
export interface AutoParam { device: string; param: string; module: string; name: string; min: number; max: number; def: number }

/** A strip's automatable params: fader (dB), pan (-1..1) and, for a track, a send per return (dB; `sends[k]` feeds
 * return k), named by letter. */
export function stripParams(stripId: string, now: { volume: number; pan: number }, returns: readonly { id: string }[] = [], sends: readonly ({ db: number } | null)[] = []): AutoParam[] {
  const device = mixDevice(stripId);
  return [
    { device, param: 'volume', module: 'mix', name: 'VOLUME', min: -70, max: 6, def: now.volume },
    { device, param: 'pan', module: 'mix', name: 'PAN', min: -1, max: 1, def: now.pan },
    ...returns.map((r, k) => ({ device, param: sendParam(r.id), module: 'mix', name: `SEND ${String.fromCharCode(65 + k)}`, min: -70, max: 6, def: sends[k]?.db ?? -70 })),
  ];
}

/** A lane value as the automation UI shows it: strip faders and sends in dB, pan as L/C/R, anything else as a number. */
export function fmtAutoValue(device: string, param: string, v: number): string {
  if (mixStrip(device) !== null) {
    if (param === 'pan') { const n = Math.round(Math.abs(v) * 100); return n === 0 ? 'C' : `${v < 0 ? 'L' : 'R'}${n}`; }
    if (param === 'volume' || param.startsWith('send:')) return v <= -70 ? '-∞ dB' : `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
  }
  return Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);
}
