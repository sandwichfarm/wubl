import './nostr/no-network.ts';
import { expect, it } from 'vitest';
import { emptyClip, emptyProject, projectFileJson, Scheduler } from '@wubl/engine';
import { blossomServers, file, item, parseEvent } from '@wubl/nostr';
import { songZip } from '../src/nostr/open.ts';
import { unpackSong } from '../src/song-file.ts';
import { client, fakeRelays, HUB, now, person } from './nostr/discover-fakes.ts';

it('preserves fractional timing across a block boundary without changing the signed project', async () => {
  const song = emptyProject('Timing');
  const clip = { ...emptyClip(), notes: [
    { tick: 0, dur: 20.8, pitch: 36, vel: 1 },
    { tick: 2.25, dur: 1.5, pitch: 38, vel: 1 },
    { tick: 20.8, dur: 1, pitch: 37, vel: 1 },
  ] };
  const tracks = song.tracks.map((t, i) => i ? t : {
    ...t, instrument: { id: 'kit', kind: 'drums', params: {} },
    slots: t.slots.map((c, j) => j ? c : clip),
  });
  const bytes = new TextEncoder().encode(projectFileJson({ ...song, bpm: 120, tracks }));
  const project = file(bytes, { m: 'application/vnd.wubl.project+json', path: 'project.json', role: 'project' });
  const author = person('composer');
  const signed = author.sign(item(author.pk, { type: 'song', title: song.name, d: 'timing', files: [project] }, now));
  const server = 'https://blossom.test';
  const servers = author.sign(blossomServers(author.pk, [server], now));
  const c = client(fakeRelays({ [HUB]: [servers, signed] }).io);
  try {
    const zip = await songZip(parseEvent(structuredClone(signed)), {
      client: c, providers: { blossom: loc => loc.uri === server + '/' + project.x ? bytes : undefined },
    });
    const imported = unpackSong(zip).project;
    const snapshot = projectFileJson(imported);
    expect(imported.tracks[0]!.slots[0]!.notes).toEqual(clip.notes);
    const scheduler = new Scheduler(imported, 48_000, 512);
    scheduler.launch(0, 0);
    // At 25 frames per tick the note at tick 20.8 starts in the second block.
    expect([scheduler.next().notes[0], scheduler.next().notes[0], scheduler.next().notes[0]]).toEqual([
      [{ t: 0, kind: 'on', note: 36, vel: 1 }, { t: 56, kind: 'on', note: 38, vel: 1 },
        { t: 93, kind: 'off', note: 38 }],
      [{ t: 520, kind: 'off', note: 36 }, { t: 520, kind: 'on', note: 37, vel: 1 },
        { t: 545, kind: 'off', note: 37 }],
      [],
    ]);
    expect(imported.tracks[0]!.slots[0]!.notes).toEqual(clip.notes);
    expect(projectFileJson(imported)).toBe(snapshot);
  } finally {
    c.close();
  }
});
