import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPlacements, layoutProof, prepareChains, projections } from './chains.mjs';
import { layoutHash } from '../sweep/lib.mjs';

afterEach(() => { delete globalThis.window; });

function studio() {
  const devices = new Map();
  const s = {
    project:{ tracks:[{ slots:[null,null] }], scenes:[1,2], masterVolume:0 },
    arrangement:{ lanes:[], automation:[] },
    studio:{ devices, ctx:{sampleRate:48000, destination:{channelCount:2}}, syncDevices() {
      devices.clear();
      for (const t of s.project.tracks) {
        for (const d of [t.instrument, ...t.effects].filter(Boolean)) {
          devices.set(d.id, { encoding:'f32', handle:d.pin ?? { hash:'a'.repeat(64) } });
        }
      }
    } },
    builtinPin(kind, projection) {
      const hash = (projection === 'iframe' ? 'b' : 'c').repeat(64);
      return { hash, protocol:'flow', projection };
    },
    replaceProject(p) { s.project = p; },
    createClip(i,j) { s.project.tracks[i].slots[j] = { id:'clip' }; },
    setClipNotes(i,j,notes) { s.project.tracks[i].slots[j].notes = notes(); },
    placeScene(scene,start,bars) {
      assert.deepEqual([scene,start,bars], [1,0,256]);
      s.arrangement.lanes = s.project.tracks.map(t => [{clip:t.slots[scene]}]);
      return true;
    },
  };
  globalThis.window = { __wubl:s };
  return { s, page:{ async evaluate(fn, arg) { return structuredClone(await fn(arg)); } } };
}

test('the legacy and mixed layouts have one patch and score but different artifact receipts', async () => {
  const raw = new Set(), semantic = new Set();
  for (const arm of 'ABCDEF') {
    const {s,page} = studio();
    const spec = { arm, count:16, fixture:'chains' };
    const plan = await prepareChains(page, spec);
    assert.equal(plan.tracks, 8);
    assert.equal(plan.modules, 16);
    assert.equal(s.project.tracks[0].slots[1].notes.length, 4);
    assert.equal(s.project.masterVolume, -40);
    const proof = await layoutProof(page, spec);
    assert.equal(proof.layoutHash, await layoutHash(page));
    assert.deepEqual(proof.placements.map(p => p.pin), plan.placements.map(p => p.pin));
    raw.add(proof.layoutHash);
    semantic.add(proof.semanticLayoutHash);
    s.project.tracks[0].instrument.params.cutoff++;
    assert.notEqual((await layoutProof(page,spec)).semanticLayoutHash, proof.semanticLayoutHash);
  }
  assert.equal(semantic.size, 1);
  assert.equal(raw.size, 4);
});

test('balanced mixed placement, rejected unsupported scenarios and preserved legacy controls', async () => {
  assert.deepEqual(projections('F',8,'chains'), ['iframe','iframe','iframe','wasm','wasm','iframe','wasm','wasm']);
  assert.throws(() => projections('F',18,'chains'));
  assert.throws(() => projections('E',16,'workload'));
  const {s,page} = studio();
  assert.throws(() => prepareChains(page, {count:13}));
  assert.throws(() => prepareChains(page, {count:16, trackLimit:7}));
  for (const layout of ['reference','blend']) {
    await prepareChains(page, {count:16, layout});
    assert.equal(s.project.tracks[0].instrument.kind, 'poly');
    assert.equal(s.project.tracks[0].effects[0].kind, layout === 'blend' ? 'fx-filter' : 'fx-saturate');
  }
  s.builtinPin = () => undefined;
  await assert.rejects(prepareChains(page,{count:16,arm:'E'}), /Missing wasm/);
});

test('extra empty strips in Acid are retained and pins cannot hide another projection or encoding', async () => {
  const {s,page} = studio();
  await prepareChains(page, {count:16,arm:'D'});
  s.project.tracks[0].effects = [];
  for (const t of s.project.tracks.slice(1)) {
    t.instrument = undefined;
    t.effects = [];
  }
  s.studio.syncDevices();
  const spec = { count:1, arm:'D', fixture:'acid' };
  const {placements} = await layoutProof(page,spec);
  assert.equal(placements.length, 1);
  const p = placements[0];
  const check = changes => checkPlacements([{ ...p,...changes }], spec);
  assert.throws(() => check({ mounted:{ ...p.mounted,projection:'wasm' } }));
  assert.throws(() => check({ pin:{ ...p.pin,extra:true } }));
  assert.throws(() => check({ encoding:'i16b64' }));
  assert.throws(() => check({ artifactHash:'8'.repeat(64) }));
  assert.throws(() => check({ pin:null }));
  const fx = { ...p, kind:'fx-saturate', id:'effect' };
  const poly = { ...p, kind:'poly' };
  checkPlacements([poly,fx], {count:2,arm:'D',fixture:'input'});
  assert.throws(() => checkPlacements([fx,poly], {count:2,arm:'D',fixture:'input'}));
  s.studio.ctx.sampleRate = 44100;
  await assert.rejects(layoutProof(page,spec), /rate/);
  s.studio.ctx = undefined;
  assert.equal((await layoutProof(page,spec)).outputRate, null);
  s.placeScene = () => false;
  await assert.rejects(prepareChains(page,{count:16,arm:'D'}), /Missing reference scene/);
});
