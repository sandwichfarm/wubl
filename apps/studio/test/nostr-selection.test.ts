import { describe, expect, it } from 'vitest';
import { ASSUMED_UPLOAD_BPS, estimateOf, roughDuration, selectionOf, type SelectableItem } from '../src/nostr/selection.ts';

const it_ = (key: string, kind: SelectableItem['kind'], o: Partial<SelectableItem> = {}): SelectableItem =>
  ({ key, kind, title: key, send: true, dependsOn: [], files: [], events: kind === 'module' ? 2 : 1, ...o });
const items = [
  it_('module:fx', 'module', { files: [{ sha256: 'a', size: 81_000 }] }),
  it_('sample:dust', 'sample', { files: [{ sha256: 'b', size: 3_100_000 }] }),
  it_('preset:fx:SOFT', 'preset', { dependsOn: ['module:fx'] }),
  it_('clip:b', 'clip', { dependsOn: ['sample:dust'] }),
  it_('module:keys', 'module', { send: false }),
  it_('song:tram', 'song', { dependsOn: ['module:fx', 'sample:dust', 'clip:b', 'module:keys'], files: [{ sha256: 'c', size: 48_000 }] }),
];

describe('Publish window selection', () => {
  it('ticks everything that would send; the song locks in the parts it names', () => {
    const s = selectionOf(items, new Set());
    expect([...s.ticked].sort()).toEqual(['clip:b', 'module:fx', 'preset:fx:SOFT', 'sample:dust', 'song:tram']);
    expect([...s.locked.keys()].sort()).toEqual(['module:fx', 'sample:dust']);
    expect(s.locked.has('preset:fx:SOFT')).toBe(false); // the song never names presets: untick one to keep it
    expect(s.locked.get('sample:dust')).toBe('song:tram');
    expect(s.locked.has('clip:b')).toBe(false); // clips point at the song, the song does not name them
    expect(s.locked.has('module:keys')).toBe(false); // published: nothing to send
  });

  it('a locked part cannot be unticked while the song is ticked', () => {
    const s = selectionOf(items, new Set(['sample:dust', 'clip:b']));
    expect(s.ticked.has('sample:dust')).toBe(true);
    expect(s.ticked.has('clip:b')).toBe(false);
  });

  it('untick the song to publish parts alone; a ticked part still takes what it depends on', () => {
    const s = selectionOf(items, new Set(['song:tram', 'module:fx', 'sample:dust', 'clip:b']));
    expect([...s.ticked].sort()).toEqual(['module:fx', 'preset:fx:SOFT']);
    expect(s.locked.get('module:fx')).toBe('preset:fx:SOFT');
  });

  it('estimates bytes across servers at the assumed rate and counts events, song last', () => {
    const s = selectionOf(items, new Set());
    const e = estimateOf(items, s.ticked, 2);
    expect(e.files).toBe(3);
    expect(e.bytes).toBe(81_000 + 3_100_000 + 48_000);
    expect(e.uploadBytes).toBe(e.bytes * 2);
    expect(e.uploadSeconds).toBeCloseTo(e.bytes * 2 / ASSUMED_UPLOAD_BPS);
    expect(e.partEvents).toBe(5);
    expect(e.songEvents).toBe(1);
    expect(e.events).toBe(6);
    expect(e.items).toBe(5);
    const none = estimateOf(items, new Set(['preset:fx:SOFT']), 2);
    expect(none).toMatchObject({ files: 0, uploadSeconds: 0, events: 1, song: false });
  });

  it('rough durations', () => {
    expect(roughDuration(0.2)).toBe('<1 s');
    expect(roughDuration(38)).toBe('~40 s');
    expect(roughDuration(200)).toBe('~3 min');
    expect(roughDuration(7200)).toBe('~2 h');
  });
});
