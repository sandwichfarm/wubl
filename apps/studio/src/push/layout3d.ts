/**
 * Where each control sits on the 3D Push, in centimetres from the middle of the top face (x right, z towards
 * the player). Drawn by eye from the hardware and the flat panel: it should read as a Push, not pass for one.
 */
import { CC, P3, padNote, sceneCC, type PushModel } from './protocol.ts';

export const BODY = { w: 38, d: 31.8 };
export const PITCH = 2.8;
export const GRID = { x: -13.8, z: -7.5, size: 8 * PITCH };

export interface Control3D {
  kind: 'pad' | 'button' | 'light' | 'knob' | 'strip';
  /** The MIDI address: a pad's note, otherwise a CC. A `light` is a button that glows all over. */
  id: number;
  x: number; z: number; w: number; d: number;
  text: string;
  /** What pressing a knob sends. */
  press?: number;
}
export interface Layout3D { controls: Control3D[]; screen: { x: number; z: number; w: number; d: number } }

type Cell = [id: number, text: string];

export function layout3d(model: PushModel): Layout3D {
  const one = model === 'push1', three = model === 'push3';
  const controls: Control3D[] = [];
  const add = (kind: Control3D['kind'], id: number, x: number, z: number, w: number, d: number, text = '', press?: number) =>
    controls.push({ kind, id, x, z, w, d, text, ...(press !== undefined && { press }) });
  const knob = (id: number, x: number, z: number, size = 1.5, press?: number) => add('knob', id, x, z, size, size, '', press);
  /** Rows of one, two or three buttons, spread over a column. */
  const rows = (x: number, width: number, z: number, step: number, d: number, list: Cell[][]) => list.forEach((cells, r) => {
    const w = width / cells.length;
    cells.forEach(([id, text], c) => add('button', id, x - width / 2 + w * (c + 0.5), z + step * r, w - 0.2, d, text));
  });

  const column = (c: number) => GRID.x + PITCH * (c + 0.5);
  const line = (r: number) => GRID.z + PITCH * (r + 0.5);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) add('pad', padNote(x, y), column(x), line(y), PITCH - 0.3, PITCH - 0.3);
    add('light', sceneCC(y), 9.65, line(y), 1.6, PITCH - 0.5);
  }
  // Push 1 has both button rows under its LCD. On Push 2 and 3 the screen separates them.
  const rowZ = one ? { upper: -8.35, track: -9.55 } : { upper: -13.05, track: -8.25 };
  for (let c = 0; c < 8; c++) {
    knob(CC.encoder + c, column(c), -14.6);
    add('light', CC.upper + c, column(c), rowZ.upper, PITCH - 0.4, 0.7);
    add('light', CC.track + c, column(c), rowZ.track, PITCH - 0.4, 0.7);
  }
  add('strip', 0, -14.85, GRID.z + GRID.size / 2, 1.2, GRID.size - 0.3);

  const left = -17.1, right = 14.65, L = 2.8, R = 7.4;
  if (three) {
    knob(CC.masterEncoder, left, -14.5, 1.5, P3.volumePress);
    rows(left, L, -12.9, 1.05, 0.85, [
      [[P3.sets, 'SETS'], [CC.setup, 'SETUP']], [[P3.learn, 'LEARN'], [P3.save, 'SAVE']], [[CC.undo, 'UNDO'], [CC.user, 'USER']],
      [[P3.lock, 'LOCK'], [CC.stop, 'STOP']], [[CC.mute, 'MUTE'], [CC.solo, 'SOLO']],
    ]);
    knob(CC.tempo, left, -6.2, 1.5, P3.tempoPress);
    rows(left, L, -4.3, 1.5, 1.15, [[[CC.tapTempo, 'TAP TEMPO']], [[CC.metronome, 'METRONOME']]]);
    rows(left, L, -0.4, 1.5, 1.15, [
      [[CC.quantize, 'QUANTIZE']], [[CC.fixedLength, 'FIXED LEN']], [[CC.automate, 'AUTOMATE']], [[P3.new, 'NEW']], [[P3.capture, 'CAPTURE']],
    ]);

    add('button', P3.jogLeft, right - 2.9, -13.2, 1.2, 1.6, '‹');
    knob(P3.jog, right, -13.2, 3.2, P3.jogPress);
    add('button', P3.jogRight, right + 2.9, -13.2, 1.2, 1.6, '›');
    rows(right, R, -10.6, 1.1, 0.85, [
      [[CC.device, 'DEVICE'], [CC.mix, 'MIX']], [[CC.clip, 'CLIP'], [P3.sessionScreen, 'SCENE']],
      [[P3.add, '+ ADD'], [P3.swap, 'SWAP']], [[CC.master, 'MAIN']],
    ]);
    cross(-4.3, P3.center);
    rows(right, R, -0.4, 1.5, 1.15, [
      [[CC.session, 'SESSION'], [CC.note, 'NOTE']], [[CC.scale, 'SCALE'], [CC.layout, 'LAYOUT']], [[CC.repeat, 'REPEAT'], [CC.accent, 'ACCENT']],
      [[CC.double, 'DOUBLE'], [CC.duplicate, 'DUPLICATE']], [[CC.convert, 'CONVERT'], [CC.delete, 'DELETE']], ...navigation,
    ]);
  } else {
    knob(CC.tempo, left - 0.75, -14.5, 1.3);
    knob(CC.swing, left + 0.75, -14.5, 1.3);
    rows(left, L, -12.6, 1.25, 1, [[[CC.tapTempo, 'TAP TEMPO']], [[CC.metronome, 'METRONOME']], [[CC.delete, 'DELETE']], [[CC.undo, 'UNDO']]]);
    rows(left, L, -7, 1.5, 1.15, [
      [[CC.addDevice, '+ DEVICE']], [[CC.addTrack, '+ TRACK']], [[CC.duplicate, 'DUPLICATE']], [[CC.new, 'NEW']], [[CC.double, 'DOUBLE']],
      [[CC.quantize, 'QUANTIZE']], [[CC.fixedLength, 'FIXED LEN']], [[CC.automate, 'AUTOMATE']], [[CC.repeat, 'REPEAT']], [[CC.accent, 'ACCENT']],
    ]);

    knob(CC.masterEncoder, right, -14.4, 1.7);
    rows(right, R, -12.5, 1.2, 0.95, [
      [[CC.master, 'MASTER']], [[CC.mix, one ? 'TRACK' : 'MIX'], [CC.device, 'DEVICE']], [[CC.clip, 'CLIP'], [CC.browse, 'BROWSE']],
      one ? [[CC.volume, 'VOL'], [CC.panSend, 'PAN/SEND']] : [[CC.layout, 'LAYOUT'], [CC.convert, 'CONVERT']],
    ]);
    rows(right, R, -7, 1.5, 1.15, [[[CC.session, 'SESSION'], [CC.note, 'NOTE']], [[CC.scale, 'SCALE']], ...navigation]);
    cross(1.2);
    rows(right, R, 5.2, 1.5, 1.15, [[[CC.mute, 'MUTE'], [CC.solo, 'SOLO']], [[CC.stop, 'STOP CLIP']]]);
  }
  rows(left, L, 12.2, 1.95, 1.6, [[[CC.record, 'REC']], [[CC.play, 'PLAY']]]);
  rows(right, R, 14.15, 1, 1.6, [[[CC.select, 'SELECT'], [CC.shift, 'SHIFT']]]);

  function cross(z: number, center?: number) {
    add('button', CC.up, right, z - 1.5, 2, 1.2, '↑');
    add('button', CC.left, right - 2.3, z, 2, 1.2, '←');
    add('button', CC.right, right + 2.3, z, 2, 1.2, '→');
    add('button', CC.down, right, z + 1.5, 2, 1.2, '↓');
    if (center !== undefined) add('button', center, right, z, 2, 1.2, '●');
  }
  return { controls, screen: one ? { x: column(3.5), z: -11.85, w: GRID.size, d: 3 } : { x: column(3.5), z: -10.65, w: GRID.size, d: GRID.size / 6 } };
}

const navigation: Cell[][] = [
  [[CC.octaveDown, 'OCT−'], [CC.octaveUp, 'OCT+']], [[CC.pageLeft, '‹ PAGE'], [CC.pageRight, 'PAGE ›']],
];
