import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { swap16 } from './fixtures/legacy-module.mjs';
import { frameAt } from './fixtures/attached-frame.mjs';

// Emulate only the browser's permission decision. The historical UI, consent
// controls, orientation handler and fullscreen implementation are the originals.
function motionConsent() {
  if (window === top) return;
  window.choice = 'denied';
  window.requests = 0;
  function requestPermission() {
    window.requests++;
    return Promise.resolve(window.choice);
  }
  for (const sensor of [DeviceMotionEvent, DeviceOrientationEvent]) {
    Object.defineProperty(sensor, 'requestPermission', { value: requestPermission });
  }
}

async function motion(frame) {
  await frame.waitForFunction(() => window.__torus?.ready);
  const state = () => frame.evaluate(() => [window.__torus.getGyroState(), window.requests]);
  assert.deepEqual(await state(), ['prompt', 0]);
  const toggle = frame.getByTestId('gyro-toggle');
  await toggle.click();
  await frame.waitForFunction(() => window.__torus.getGyroState() === 'denied');
  assert.deepEqual(await state(), ['denied', 2]);
  await frame.evaluate(() => { window.choice = 'granted'; });
  await toggle.click();
  await frame.waitForFunction(() => window.__torus.getGyroState() === 'on');
  assert.deepEqual(await state(), ['on', 4]);
  const initial = await frame.evaluate(() => {
    const { x } = window.__torus.getGravity();
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { beta: 15, gamma: 48 }));
    return x;
  });
  await frame.waitForFunction(x => Math.abs(window.__torus.getGravity().x - x) > 0.1, initial);
  await toggle.click();
  await frame.waitForFunction(() => window.__torus.getGyroState() === 'off');
}

export async function exerciseHistoricalTorus(page) {
  const debug = await page.context().newCDPSession(page);
  await debug.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await page.addStyleTag({ content: 'iframe { width: 900px; height: 660px }' });
  const emulate = await page.addInitScript(motionConsent);
  try {
    await page.evaluate(() => window.openHistoricalTorus());
    const frame = await frameAt(page, page.locator('iframe[data-instance="historical"]'));
    const delegated = await frame.evaluate(() =>
      ['accelerometer', 'gyroscope', 'fullscreen'].map(key => document.featurePolicy.allowsFeature(key)));
    assert.deepEqual(delegated, [true, true, true]);
    await motion(frame);
    await frame.getByRole('button', { name: 'Enter fullscreen' }).click();
    await frame.waitForFunction(() => !!document.fullscreenElement);
    await frame.getByRole('button', { name: 'Exit fullscreen' }).click();
    await page.waitForFunction(() => !document.fullscreenElement);
  } finally {
    await page.evaluate(() => window.closeHistoricalTorus?.());
    await emulate.dispose();
    await debug.detach();
  }
}

// A handwritten INC-only effect must see just the historical callback facade.
// Its actual endpoint carries native FLOW blocks in both directions.
async function openSwap({ html, hash }) {
  const { DeviceHost, configure, clock } = window.surfaceFixture;
  const host = new DeviceHost(document.querySelector('main'));
  window.legacyGuard = { host };
  const handle = await host.mount('swap', html, { title: 'Swap', protocol: 'napplet', hash });
  const messages = [], closed = [];
  Object.assign(window.legacyGuard, { handle, messages, closed });
  handle.onClosed(reason => closed.push(reason));
  handle.onMessage(value => {
    messages.push(value);
    if (value.type === 'hello') handle.send(configure);
    if (value.type === 'ready') {
      const input = Float32Array.from({ length: clock.frames * 2 }, (_, index) => index % 2 ? -0.25 : 0.125);
      handle.send({ type: 'render', ...clock, events: [], input }, true);
    }
  });
  return { hash: handle.hash, protocol: handle.protocol, projection: handle.projection };
}

function inspectGuest() {
  const forbidden = ['nostr', 'fetch', 'WebSocket', 'Worker', 'SharedWorker', 'RTCDataChannel', 'RTCPeerConnection',
    'XMLHttpRequest', 'crypto', 'AudioContext', 'localStorage', 'sessionStorage', 'indexedDB', 'DOMParser', 'XSLTProcessor'];
  const sinks = [
    () => document.createElement('iframe'),
    () => document.createElementNS('http://www.w3.org/1999/xhtml', 'prefix:frame'),
    () => document.createElement('link'),
    () => document.createRange().createContextualFragment('<object/>'),
    () => { document.createElement('div').innerHTML = '<iframe>'; },
  ];
  return {
    origin: window.origin, referrer: document.referrer, services: Object.keys(window.napplet),
    inc: Object.keys(window.napplet.inc.channel), frozen: Object.isFrozen(window.napplet),
    exposed: forbidden.filter(name => window[name] !== undefined),
    accepted: sinks.filter(attempt => {
      try { attempt(); return true; } catch (error) { return !(error instanceof TypeError); }
    }).length,
  };
}

export async function exerciseLegacyGuard(page) {
  const hash = createHash('sha256').update(swap16).digest('hex');
  try {
    const identity = await page.evaluate(openSwap, { html: swap16, hash });
    assert.deepEqual(identity, { hash, protocol: 'napplet', projection: 'iframe' });
    await page.waitForFunction(() => {
      const { messages, closed } = window.legacyGuard;
      if (closed.length || messages.some(message => message.type === 'fault')) throw new Error('Rejected SWAP16');
      return messages.some(message => message.type === 'block');
    }, undefined, { timeout: 8000 });
    const frame = await frameAt(page, page.locator('iframe[data-instance="swap"]'));
    assert.deepEqual(await frame.evaluate(inspectGuest), {
      origin: 'null', referrer: '', services: ['flow'], inc: ['onOpened'], frozen: true, exposed: [], accepted: 0,
    });
    const receipt = await page.evaluate(() => {
      const { messages, handle } = window.legacyGuard;
      const { clock } = window.surfaceFixture;
      const { t0, frames, pcm } = messages[2];
      const exact = t0 === clock.t0 && frames === clock.frames && pcm.length === 2 * frames &&
        pcm.every((sample, index) => sample === Math.fround((index % 2 ? 4096 : 8192) / 32767));
      handle.frame.allow = "microphone 'none'";
      return { exact, types: messages.map(message => message.type), source: messages[0].transport };
    });
    assert.deepEqual(receipt, { exact: true, types: ['hello', 'ready', 'block'], source: 'legacy' });
    await page.waitForFunction(() => window.legacyGuard.closed.length > 0, undefined, { timeout: 1500 });
    assert.deepEqual(await page.evaluate(() => ({
      closed: window.legacyGuard.closed.length, attached: window.legacyGuard.handle.frame.isConnected,
    })), { closed: 1, attached: false });
  } finally {
    await page.evaluate(() => { window.legacyGuard?.host.dispose(); delete window.legacyGuard; });
  }
}
