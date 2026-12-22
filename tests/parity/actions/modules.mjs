import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { finalizeEvent, generateSecretKey, nip19 } from 'nostr-tools';
import { DEVICE_RUNTIME } from '../../../apps/studio/src/generated/device-runtime.ts';
import { wrapModule } from '../../../apps/studio/src/module-source.ts';
import { FUZZSAW } from '../../e2e/fixtures/modules.mjs';

// Both runs see the same signed manifest. Only the ephemeral public address is
// used in the song. The signing key never enters either application.
const bytes = Buffer.from(wrapModule('FUZZSAW', FUZZSAW, DEVICE_RUNTIME));
const hash = createHash('sha256').update(bytes).digest('hex');
const server = 'https://modules.invalid';
const identifier = 'saw-replay';
const event = finalizeEvent({
  kind: 35129, created_at: Math.floor(Date.now() / 1000), content: 'Synth for the replay',
  tags: [['d', identifier], ['title', 'FUZZSAW'], ['x', hash], ['server', server]],
}, generateSecretKey());
const address = nip19.naddrEncode({ kind: event.kind, pubkey: event.pubkey, identifier, relays: ['wss://replay.invalid'] });

export async function addressModule(trace) {
  const { page } = trace;
  let manifests = 0, downloads = 0;
  let valid = true;
  // Intercept the application relay hints and defaults. No socket connects.
  await page.routeWebSocket(/^wss?:/, socket => {
    socket.onMessage(raw => {
      const [type, channel, filter] = JSON.parse(String(raw));
      if (type !== 'REQ') return;
      valid &&= filter.kinds?.[0] === event.kind && filter.authors?.[0] === event.pubkey && filter['#d']?.[0] === identifier;
      manifests++;
      socket.send(JSON.stringify(['EVENT', channel, event]));
      socket.send(JSON.stringify(['EOSE', channel]));
    });
  });
  const url = server + '/' + hash;
  await page.route(url, route => {
    downloads++;
    return route.fulfill({ body: bytes, contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' } });
  });
  try {
    const installed = await trace.run('load_module', { track: 7, address });
    assert.match(installed.message, /FUZZSAW/);
    assert.ok(valid && manifests > 0);
    assert.equal(downloads, 1);
    await page.waitForFunction(kind => window.__wubl.devices.some(d => d.kind === kind && d.status === 'streaming'), address);
    assert.equal((await trace.capture()).project.tracks[6].instrument.kind, address);
  } finally {
    await page.unroute(url);
  }
}

export async function guestSurface(trace) {
  const { page } = trace;
  const target = { track: 2, chain: 2 };
  const added = await trace.run('add_module', { track: 2, module: 'fx-squash' }, 'Add a module');
  assert.equal(added.status, 'streaming');
  const id = (await trace.capture()).project.tracks[1].effects[1].id;
  await trace.run('module.open_window', target);
  const frame = page.locator('iframe[data-instance="' + id + '"]');
  assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
  const heavy = frame.contentFrame().locator('[data-preset="HEAVY"]');
  const hit = await trace.human("Play with a module's own interface", async () => {
    await heavy.click();
    await page.waitForFunction(() => {
      const p = window.__wubl.project.tracks[1].effects[1].params;
      return p.depth === 100 && p.time === 25;
    });
  }, 'Apply the HEAVY preset inside the isolated SQUASH guest');
  assert.equal(hit.project.tracks[1].effects[1].params.depth, 100);
  await heavy.and(frame.contentFrame().locator('.on')).waitFor();
  await trace.run('module.close_window', target);
  await trace.run('remove_module', target, 'Remove a module');
}
