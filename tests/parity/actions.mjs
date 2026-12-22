// node tests/parity/actions.mjs --reference=../wubl-before [--platform=web|desktop|both] [--control]
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { agents } from './actions/agents.mjs';
import { authority } from './actions/authority.mjs';
import { context } from './actions/context.mjs';
import { discovery } from './actions/discovery.mjs';
import { matrix } from './actions/matrix.mjs';
import { addressModule, guestSurface } from './actions/modules.mjs';
import { music } from './actions/music.mjs';
import { performance } from './actions/performance.mjs';
import { permissions } from './actions/permissions.mjs';
import { playback } from './actions/playback.mjs';
import { projects } from './actions/projects.mjs';
import { recordTake } from './actions/record.mjs';
import { frozenAudio, render } from './actions/render.mjs';
import { samples, sourceTone } from './actions/samples.mjs';
import { connect } from './actions/session.mjs';
import { sound } from './actions/sound.mjs';
import { Replay } from './actions/trace.mjs';
import { workbench } from './actions/workbench.mjs';
import { revision, verifyReference } from './reference.mjs';
import { visit } from './upgrade/session.mjs';

const { values } = parseArgs({ options: {
  reference: { type: 'string' }, platform: { type: 'string', default: 'both' }, control: { type: 'boolean' },
} });
assert.ok(values.reference, 'Supply a built --reference=<directory>');
assert.ok(['web', 'desktop', 'both'].includes(values.platform));
const base = resolve(values.reference);
verifyReference(base);
const candidate = values.control ? base : resolve('.');
const tone = await sourceTone(base);
const output = resolve('test-results/parity/actions');
await mkdir(output, { recursive: true });

async function record(platform, root, ported) {
  const profile = await mkdtemp(join(tmpdir(), 'wubl actions '));
  try {
    return await visit({ platform, root, profile, ported, engine: 'chromium' }, async page => {
      const session = await connect(page, platform);
      const trace = new Replay(page, session.call, ported);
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
      await performance(trace);
      const approvalStillVisible = await sound(trace);
      await frozenAudio(trace);
      await recordTake(trace);
      await guestSurface(trace);
      await addressModule(trace);
      const hits = await session.finish(ported);
      await trace.connected(false);
      return { steps: trace.steps, snapshots: trace.snapshots, extra: trace.extra, hits, catalog: session.catalog, approvalStillVisible };
    });
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

async function compare(platform) {
  const label = platform + (values.control ? '-control' : '');
  const file = suffix => join(output, label + suffix);
  for (const suffix of ['.json', '.md']) await rm(file(suffix), { force: true });
  const before = await record(platform, base, false);
  const after = await record(platform, candidate, !values.control);
  assert.deepEqual(after.catalog, before.catalog, 'Tool definitions changed');
  assert.equal(before.extra.length, 0);
  assert.equal(after.extra.length, values.control ? 0 : 4);
  const approvalStillVisible = { before: before.approvalStillVisible, after: after.approvalStillVisible };
  assert.ok(!approvalStillVisible.after || approvalStillVisible.before, 'Approval card newly stale after completion');
  const summary = { revision, platform, control: !!values.control, hits: after.hits, catalog: after.catalog,
    extra: after.extra, before: before.steps, after: after.steps, approvalStillVisible };
  await writeFile(file('.json'), JSON.stringify(summary, null, 2) + '\n');
  assert.equal(after.steps.length, before.steps.length);
  for (const [i, step] of before.steps.entries()) {
    if (step.sha !== after.steps[i].sha) {
      const expected = before.snapshots[i], actual = after.snapshots[i];
      let offset = 0;
      while (offset < expected.length && expected[offset] === actual[offset]) offset++;
      const field = expected.slice(0, offset).match(/"[A-Za-z0-9_]+":/g)?.slice(-4).join(' ');
      assert.fail('Step ' + (i + 1) + ' ' + step.label + ' differs at ' + offset + ' after ' + field);
    }
    assert.deepEqual(after.steps[i], step);
  }
  const { text, totals } = matrix(summary);
  await writeFile(file('.md'), text);
  console.log(JSON.stringify({ label, checkpoints: before.steps.length, ...totals, candidateOnly: after.extra.length, hits: after.hits }));
}

for (const platform of values.platform === 'both' ? ['web', 'desktop'] : [values.platform]) await compare(platform);
