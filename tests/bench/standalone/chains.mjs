// The same score, insert and track topology run through the frozen applications.
// The same semantic score is checked across all selected projection pins.
import assert from 'node:assert/strict';
import { artifactArm } from './plan.mjs';
import { digestLayout, layoutShape } from '../sweep/lib.mjs';

export function projections(arm, count, fixture) {
  const build = artifactArm(arm);
  assert.ok(Number.isInteger(count) && count > 0);
  assert.ok(['chains', 'acid', 'input', 'workload'].includes(fixture));
  if (fixture === 'chains') assert.equal(count % 8, 0, 'Unbalanced mixed graph');
  if (fixture === 'acid') assert.ok(['A', 'D', 'E', 'I', 'W'].includes(arm));
  if (fixture === 'input' || fixture === 'workload') assert.ok(['A', 'C', 'D', 'I'].includes(arm));
  if (arm === 'F' || arm === 'M') {
    assert.equal(fixture, 'chains');
    // I→I, I→W, W→I, W→W in track order.
    return Array.from({ length: count }, (_, n) => [3, 4, 6, 7].includes(n % 8) ? 'wasm' : 'iframe');
  }
  const compiled = arm === 'E' || arm === 'W';
  const modern = build === 'D' || build === 'I';
  return Array(count).fill(modern ? (compiled ? 'wasm' : 'iframe') : null);
}

// Run in the browser. Preserve the existing reference and blend sweep controls.
async function installPairs({ count, blend, plan }) {
  const s = window.__wubl, p = s.project;
  function selected(device, n) {
    if (!plan?.[n]) return device;
    const pin = s.builtinPin(device.kind, plan[n]);
    if (!pin) throw Error('Missing ' + plan[n] + ' pin for ' + device.kind);
    return { ...device, pin };
  }
  const tracks = Array.from({ length: count / 2 }, (_, i) => ({
    ...p.tracks[0], id:'ref-'+i, name:'Reference '+(i+1), slots:p.tracks[0].slots.map(() => null),
    mute:false, solo:false, sends:[], pan:0, volume:-12,
    instrument: plan
      ? selected({ id:'ref-acid-'+i, kind:'acid', params:{ wave:0, tune:0, slide:20, cutoff:960, reso:.4, envmod:.5, drive:.25, poles:1 } }, 2*i)
      : { id:'ref-poly-'+i, kind:'poly', params:{ atk:1, rel:80, noise:0 } },
    effects: [blend
      ? { id:'ref-fx-'+i, kind:'fx-filter', params:{ drive:24, cutoff:960, mix:100 }, mix:.60, ms:[undefined,'mid','side'][i%3] }
      : selected({ id:'ref-fx-'+i, kind:'fx-saturate', params:{ drive:8, mix:75 } }, 2*i+1)],
  }));
  s.replaceProject({ ...p, bpm:120, masterVolume:-40, masterEffects:[], returns:[], arrangement:undefined, tracks });
  for (let i=0; i<tracks.length; i++) {
    s.createClip(i, 1, 1);
    s.setClipNotes(i, 1, () => [48,55,60,63].map((pitch,j) => ({
      tick: j*120, dur: 3000, pitch:pitch+i%5, vel:.75,
    })));
  }
  if (!s.placeScene(1,0,256)) throw new Error('Missing reference scene');
  await s.studio.syncDevices();
  const result = { modules:count, tracks:tracks.length, notes:[] };
  if (plan) result.placements = tracks.flatMap(t => [t.instrument, ...t.effects])
    .map(({id,kind,pin}) => ({ id, kind, pin:pin ?? null }));
  return result;
}

export function prepareChains(page, { arm, count, layout = 'acid', trackLimit = 64 }) {
  if (count % 2 || count / 2 > trackLimit) throw new Error('Reference layout requires pairs and one track per pair');
  assert.ok(['acid', 'reference', 'blend'].includes(layout));
  const plan = layout === 'acid' ? projections(arm, count, 'chains') : null;
  return page.evaluate(installPairs, { count, blend: layout === 'blend', plan });
}

// Capture actual host handles after ready(). Guest-reported hello fields alone
// cannot prove that a requested projection was mounted.
function mountedDevices() {
  const s = window.__wubl, p = s.project;
  const refs = [...p.tracks, ...(p.returns ?? [])]
    .flatMap(t => [t.instrument, ...t.effects].filter(Boolean)).concat(p.masterEffects ?? []);
  const placements = refs.map(({id, kind, pin}) => {
    const session = s.studio.devices.get(id);
    const handle = session?.handle;
    const mounted = handle?.protocol ? {
      protocol: handle.protocol, projection: handle.projection, hash: handle.hash,
    } : null;
    return { id, kind, pin:pin ?? null, mounted, artifactHash:handle?.hash, encoding:session?.encoding };
  });
  const output = s.studio.output;
  const ctx = s.studio.ctx;
  return { placements, outputRate:ctx?.sampleRate ?? output?.rate ?? null,
    outputChannels:ctx?.destination?.channelCount ?? output?.channels ?? null };
}

// Independently repeatable checks on captured evidence, also used when
// building comparison views. Reject fallback and unrecognized pin fields.
export function checkPlacements(placements, { arm, fixture, count }) {
  const expected = projections(arm, count, fixture);
  assert.equal(placements.length, count, 'Unexpected number of processors');
  assert.equal(new Set(placements.map(p => p.id)).size, count, 'Repeated processor');
  const hashes = new Map();
  for (const [i, {id, kind, pin, mounted, artifactHash, encoding}] of placements.entries()) {
    assert.ok(typeof id === 'string' && id && typeof kind === 'string' && kind);
    assert.match(artifactHash, /^[a-f0-9]{64}$/);
    assert.equal(encoding, 'f32', 'Lossy processor path');
    if (fixture === 'chains') assert.equal(kind, i % 2 ? 'fx-saturate' : 'acid');
    if (fixture === 'acid') assert.equal(kind, 'acid');
    if (fixture === 'input') assert.equal(kind, i === 0 ? 'poly' : 'fx-saturate');
    const key = kind + '/' + expected[i];
    if (hashes.has(key)) assert.equal(artifactHash, hashes.get(key), 'Artifact changed within a graph');
    hashes.set(key, artifactHash);
    if (!expected[i]) {
      assert.equal(pin, null, 'Unexpected pin on a frozen release');
      assert.equal(mounted, null, 'Unexpected protocol on a frozen release');
      continue;
    }
    assert.deepEqual(pin, { protocol:'flow', projection:expected[i], hash:artifactHash });
    assert.deepEqual(mounted, pin, 'Mounted processor does not match the project pin');
  }
  return hashes;
}

export async function layoutProof(page, spec) {
  const shape = await layoutShape(page);
  const layoutHash = digestLayout(shape);
  const { placements, outputRate, outputChannels } = await page.evaluate(mountedDevices);
  if (outputRate !== null) assert.equal(outputRate, 48000, 'Unexpected output rate');
  if (outputChannels !== null) assert.equal(outputChannels, 2, 'Unexpected output channel count');
  checkPlacements(placements, spec);
  const modules = [...shape.tracks, ...(shape.returns ?? [])]
    .flatMap(t => [t.instrument, ...t.effects].filter(Boolean)).concat(shape.masterEffects ?? []);
  assert.equal(modules.length, placements.length);
  for (const [i, device] of modules.entries()) {
    assert.equal(device.kind, placements[i].kind);
    assert.deepEqual(device.pin ?? null, placements[i].pin);
    delete device.pin; // Only the projection-dependent fields on the local copy.
  }
  return { layoutHash, semanticLayoutHash: digestLayout(shape), placements, outputRate, outputChannels };
}
