// A single candidate run for web-cdp.mjs. The separate before/after command
// keeps its clean, uninstrumented profiles and full checkpoint comparisons.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { PARITY } from '../../apps/studio/src/agent/parity.ts';
import { signedInstrument } from '../parity/actions/modules.mjs';
import { replayActions } from '../parity/actions/replay.mjs';
import { sourceTone } from '../parity/actions/samples.mjs';
import { checkStudio } from './studio/browser.mjs';

async function actions(page) {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const tone = await sourceTone(root);
  const instrument = await signedInstrument(root);
  const result = await replayActions(page, { platform: 'web', ported: true, tone, instrument, root });
  const accepted = new Set(result.steps.flatMap(step => step.kind === 'denial' ? [] : step.rows));
  const missing = PARITY.filter((_, i) => !accepted.has(i + 1)).map(row => row.action);
  assert.deepEqual(missing, ['Sign in or out with ChatGPT (ChatGPT plan connection, desktop app)', 'Plug in MIDI hardware']);
  console.log(JSON.stringify({ checkpoints: result.steps.length, accepted: accepted.size, tools: result.catalog.count,
    extraDenials: result.extra.length, wasmCalls: result.hits }));
}

await checkStudio([{ exercise: actions }]);
