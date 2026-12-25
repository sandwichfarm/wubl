import assert from 'node:assert/strict';
import { archive } from './song.mjs';
import { shareConversations } from './conversations.mjs';

async function permission(page, fresh) {
  const result = await page.evaluate(async fresh => {
    const s = window.__wubl;
    const before = s.project;
    let message;
    try {
      const change = fresh ? { bpm: before.bpm + 1 } : { name: 'replaced' };
      await s.transact(w => w.edit(p => ({ ...p, ...change })), { actor: 'agent', atomic: true });
    } catch (error) {
      message = error.message;
    }
    return { mode: s.agentMode, message, unchanged: before === s.project };
  }, fresh);
  assert.equal(result.mode, fresh ? 'collaborate' : 'suggest');
  assert.match(result.message, fresh ? /^the tempo is locked$/ : /SUGGEST/);
  assert.ok(result.unchanged);
}

// Read the actual on-disk databases, including older versions which the current studio
// doesn't read at startup. Wait for every read transaction before allowing a restart.
async function library(page, fixture, fresh) {
  return page.evaluate(async ({ sample, kind, fresh }) => {
    const read = req => new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const row = async (name, table, key) => {
      const db = await read(indexedDB.open(name));
      try {
        const store = db.transaction(table).objectStore(table);
        return await read(key === undefined ? store.getAllKeys() : store.get(key));
      } finally {
        db.close();
      }
    };
    const digest = async data => {
      const bytes = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('');
    };
    const json = x => digest(new TextEncoder().encode(JSON.stringify(x)));
    const id = localStorage.getItem('wubl.openProject');
    const info = await row('wubl', 'meta', id);
    const others = {};
    for (const key of await row('wubl', 'projects')) {
      if (key === id || key === 'current') continue;
      others[key] = await json(await row('wubl', 'projects', key));
    }
    const versions = [];
    for (const v of info.versions) {
      const song = await row('wubl', 'versions', id + '@' + v.n);
      versions.push({ ...v, bytes: await json(song) });
    }
    const chats = {};
    if (!fresh) {
      for (const key of await row('wubl-agent', 'meta')) {
        const head = await row('wubl-agent', 'meta', key);
        const body = await row('wubl-agent', 'body', key);
        if (head.project !== id || !body?.entries?.length) throw Error('Orphaned chat');
        chats[head.title] = await json([head, body]);
      }
    }
    const saved = await row('wubl', 'projects', id);
    const current = await row('wubl', 'projects', 'current');
    const module = await row('wubl-modules', 'bytes', kind);
    const rec = await row('wubl-samples', 'bytes', sample);
    const meta = await row('wubl-samples', 'meta', sample);
    const s = window.__wubl;
    return {
      id, title: info.name, created: info.created, versions, others, chats,
      saved: await json(saved), current: await json(current), project: await json(s.project),
      bpm: s.project.bpm, music: await json({ ...s.project, name: '', bpm: 0 }),
      sample: 'sha256:' + await digest(rec.pcm), sampleMeta: meta,
      kind: 'sha256:' + await digest(new TextEncoder().encode(module.html)),
      loaded: s.loaded.find(m => m.address === kind),
      octave: s.octave, preset: s.userPresets.STAGE, mode: localStorage.getItem('wubl.agentMode'),
      kept: JSON.parse(localStorage.getItem('wubl.settings'))?.['keys.octave'],
    };
  }, { ...fixture, fresh });
}

export async function waitForPlayback(page, fixture) {
  await page.waitForFunction(({ sample, kind, track }) => {
    const s = window.__wubl;
    return s.isLocked('tempo') && s.devices.every(d => d.status === 'streaming') &&
      s.devices.some(d => d.kind === kind && d.hello?.name === 'FUZZSAW' && d.hello.protocol === '0.6.0') &&
      [...s.studio.devices.values()].some(d => d.info.track === track && d.sent.has(sample));
  }, fixture);
}

async function playback(page, fixture) {
  await waitForPlayback(page, fixture);
  const stems = await page.evaluate(async track => {
    const outs = [0, track].map(i => ({ only: new Set([i]), tap: 'post-fx' }));
    const { pcm } = await window.__wubl.studio.renderBuffers([{ row: 0, bars: 1 }], 0, outs);
    return Promise.all(pcm.map(async channel => {
      if (!channel.some(x => Math.abs(x) > 0.001)) throw Error('Silent imported stem');
      const hash = await crypto.subtle.digest('SHA-256', channel);
      return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('');
    }));
  }, fixture.track);
  assert.equal(stems.length, 2);
  assert.notEqual(stems[0], stems[1]);
  return stems;
}

export async function inspect(page, fixture, version, fresh = false) {
  const stems = await playback(page, fixture);
  const profile = await library(page, fixture, fresh);
  assert.equal(profile.title, 'night train ' + version);
  assert.equal(profile.bpm, 120 + version);
  assert.equal(Object.keys(profile.others).length, 1, 'Expected the original demo to remain');
  assert.equal(profile.kind, fixture.kind);
  assert.equal(profile.loaded.role, 'instrument');
  assert.equal(profile.sample, fixture.sample);
  assert.equal(profile.sampleMeta.name, 'stereo.wav');
  assert.equal(profile.current, profile.project, 'Autosave diverged from loaded project');
  assert.equal(profile.saved, profile.project, 'Open project diverged from loaded project');
  await permission(page, fresh);
  if (fresh) {
    assert.equal(profile.versions.length, 0);
    assert.equal(profile.preset, undefined);
    assert.equal(profile.octave, 4);
    assert.notEqual(profile.mode, 'suggest');
  } else {
    assert.equal(profile.mode, 'suggest');
    assert.equal(profile.octave, version === 1 ? 6 : 5);
    assert.equal(profile.kept, profile.octave);
    assert.ok(profile.preset);
    assert.equal(Object.keys(profile.chats).length, version);
    assert.equal(profile.versions.length, version);
    assert.equal(profile.versions[0].label, 'take ' + version);
    assert.equal(profile.versions[0].bytes, profile.project);
  }
  const saved = await archive(page, fixture);
  assert.equal(saved.members['modules.json'], fresh ? saved.imported : saved.loaded);
  const shared = fresh ? undefined : await shareConversations(page, fixture, version, saved.members);
  return { profile, stems, ...saved, shared };
}
