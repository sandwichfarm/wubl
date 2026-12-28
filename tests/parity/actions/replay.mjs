import assert from 'node:assert/strict';
import { agents } from './agents.mjs';
import { authority } from './authority.mjs';
import { context } from './context.mjs';
import { discovery } from './discovery.mjs';
import { flowDraft } from './flow-draft.mjs';
import { addressModule, guestSurface } from './modules.mjs';
import { music } from './music.mjs';
import { performance } from './performance.mjs';
import { permissions } from './permissions.mjs';
import { playback } from './playback.mjs';
import { projects } from './projects.mjs';
import { recordTake } from './record.mjs';
import { frozenAudio, render } from './render.mjs';
import { samples } from './samples.mjs';
import { connect } from './session.mjs';
import { sound } from './sound.mjs';
import { Replay } from './trace.mjs';
import { workbench } from './workbench.mjs';

// Run the same assertions in a production comparison and in a coverage browser.
// The two-checkout command additionally compares every checkpoint and tool definition.
export async function replayActions(page, { platform, ported, tone, instrument, root }) {
  const session = await connect(page, platform);
  const trace = new Replay(page, session.call, ported, instrument);
  await trace.connected(true, platform === 'web');
  await authority(trace);
  await music(trace);
  await agents(trace);
  await permissions(trace);
  await discovery(trace);
  await context(trace);
  await projects(trace);
  await playback(trace);
  await workbench(trace);
  await render(trace);
  await samples(trace, tone);
  await performance(trace, root);
  const approvalStillVisible = await sound(trace);
  await frozenAudio(trace);
  await recordTake(trace);
  await guestSurface(trace);
  await addressModule(trace, instrument);
  const hits = await session.finish(ported);
  await trace.connected(false);
  assert.equal(trace.extra.length, ported ? 4 : 0);
  const builds = Object.fromEntries(trace.symbols.builds);
  const supplemental = ported && platform === 'web' ? await flowDraft(page, root) : [];
  return { steps: [...trace.steps, ...supplemental], supplemental, snapshots: trace.snapshots, extra: trace.extra, builds, hits,
    catalog: session.catalog, definitions: session.definitions, approvalStillVisible };
}
