// A functional check. Only the governor's input is synthetic. Run separately
// from the timing sweeps, where adaptive quality is always disabled.
import assert from 'node:assert/strict';
import { recoverTier } from './quality-recovery.mjs';
import { artifacts, verifyArtifacts } from './artifacts.mjs';
import { launch, ready } from './lib.mjs';
import { launchBenchmark as desktop, exportScene } from '../../../apps/desktop/test/session.mjs';

async function piano(page) {
  await ready(page, 16);
  await page.evaluate(() => {
    const s = window.__wubl, p = s.project;
    s.replaceProject({
      ...p, bpm: 120, masterVolume: -12, masterEffects: [], returns: [], arrangement: undefined,
      tracks: [{ ...p.tracks[0], id: 'performance', name: 'PIANO', slots: p.tracks[0].slots.map(() => null),
        volume: -3, pan: 0, mute: false, solo: false, sends: [], effects: [],
        instrument: { id: 'acoustic', kind: 'piano', params: { quality: 2 } },
      }],
    });
    s.track = 0;
    s.createClip(0, 1, 1);
    s.setClipNotes(0, 1, () => [48,55,60,63].map((pitch,i) => ({ tick: i * 120, dur: 1440, pitch, vel: 0.8 })));
    s.setHorizonLock(40);
  });
  await ready(page, 1);
}

async function observe(page) {
  await page.evaluate(() => {
    const s = window.__wubl, st = s.studio, device = st.devices.get('acoustic');
    if (!device?.quality) throw Error('Piano did not advertise its acoustic tiers');
    const { handle } = device, send = handle.send.bind(handle);
    const changes = [];
    handle.send = (message, ...args) => {
      if (message.type === 'render' && !message.offline) {
        for (const event of message.events) {
          if (event.kind === 'param' && event.id === 'quality') changes.push(event.value);
        }
      }
      return send(message, ...args);
    };
    let timer;
    window.__qualityCheck = {
      changes,
      busy(on) {
        clearInterval(timer);
        if (on) timer = setInterval(() => st.governor.mainThreadBusy(11, 512), 30);
      },
    };
    if (!s.playing) s.togglePlay();
    window.__qualityCheck.busy(true);
  });
}

async function state(page, fps, reduced, value, requested) {
  await page.waitForFunction(({fps, reduced, value}) => {
    const p = window.__wubl.studio.performanceReport;
    return p.active && p.fps === fps && p.reduced === reduced &&
      (value === null || window.__qualityCheck.changes.at(-1) === value);
  }, {fps, reduced, value}, { timeout: 25000 });
  const result = await page.evaluate(() => {
    const s = window.__wubl, p = s.studio.performanceReport;
    return { fps:p.fps, reduced:p.reduced, enabled:p.adaptiveQuality,
      requested:s.project.tracks[0].instrument.params.quality, sent:window.__qualityCheck.changes.slice(),
      locked:p.locked && p.horizonMs === 40, playing:s.playing, streaming:s.devices[0].status === 'streaming' };
  });
  assert.equal(result.requested, requested);
  assert.ok(result.locked && result.playing && result.streaming);
  return result;
}

async function check(session) {
  const { page } = session;
  await piano(page);
  const original = await exportScene(page);
  await observe(page);
  const initial = await state(page, 15, 0, null, 2);
  assert.ok(!initial.enabled && initial.sent.every(tier => tier === 2));
  if (fault) return { initial, recovery: await page.evaluate(recoverTier,fault) };
  await page.evaluate(() => window.__wubl.studio.setAdaptiveQuality(true));
  const reduced = await state(page, 15, 1, 1, 2);
  await page.evaluate(() => window.__qualityCheck.busy(false));
  const restored = await state(page, 60, 0, 2, 2);
  assert.ok(restored.enabled);
  await page.evaluate(() => window.__qualityCheck.busy(true));
  await state(page, 15, 1, 1, 2);
  await page.evaluate(() => window.__wubl.setParam('acoustic', 'quality', 1));
  const edited = await state(page, 15, 1, 0, 1);
  await page.evaluate(() => window.__wubl.studio.setAdaptiveQuality(false));
  const disabled = await state(page, 15, 0, 1, 1);
  assert.equal(disabled.enabled, false);
  await page.evaluate(() => {
    window.__wubl.setParam('acoustic', 'quality', 2);
    window.__wubl.studio.setAdaptiveQuality(true);
  });
  await state(page, 15, 1, 1, 2);
  const exported = await exportScene(page);
  assert.equal(exported.sha, original.sha, 'Live tier change leaked into the exported scene');
  assert.deepEqual(session.errors, []);
  return { initial, reduced, restored, edited, disabled, original, exported };
}

const fault = process.env.QUALITY_FAULT;
if (fault) {
  assert.ok(['before','after','withdrawn','patch'].includes(fault));
  process.env.WUBL_SINK_WORKER = '1';
}
const native = process.env.TARGET === 'desktop';
const build = artifacts(process.env.DIST);
if (native && (!build.helperHash || build.nativeBuildHash !== build.buildHash)) throw Error('Package and DIST must match');
const channel = native ? 'electron-native' : process.env.CHANNEL ?? 'headless-shell';
const session = native ? await desktop('desktop') : await launch({ dist:process.env.DIST, channel:process.env.CHANNEL, query:fault ? '?sink=worker' : '' });
try {
  if (native) assert.equal(session.info.driver, 'simulated');
  const results = await check(session);
  assert.deepEqual(session.errors, []);
  verifyArtifacts(build, process.env.DIST);
  console.log(JSON.stringify({...build, channel, driver:session.info?.driver ?? 'muted-web', version:session.version, ...results}));
  if (fault) {
    const r = results.recovery;
    assert.ok(r.streaming && r.resumed === 1 && r.blocks > 0 && r.lost > 0 && !r.reduced);
    assert.equal(r.priorReplays,0);
    assert.equal(r.before,2);
    assert.equal(r.requested,2);
    assert.equal(r.after,r.requested);
    if (fault === 'patch') {
      assert.equal(r.touch.before,-17);
      assert.equal(r.touch.original,0);
      assert.equal(r.touch.after,r.touch.original);
    }
  }
} finally { await session.close(); }
