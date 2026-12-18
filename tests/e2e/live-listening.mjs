// Exercise the real AudioWorklet and the chat adapter. The provider is stubbed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const port = process.env.WUBL_PORT ?? '4317';
const url = `http://127.0.0.1:${port}/`;
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', '--port', port, '--strictPort'], { cwd: root, stdio: 'ignore' });
let browser;

try {
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(url)).ok) break; } catch { /* wait for Vite */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => {
    localStorage.setItem('wubl.connections', JSON.stringify({
      def: 'listen-test', list: [{
        id: 'listen-test', provider: 'openrouter', name: 'Audio connection', model: 'audio-model',
        baseURL: 'https://listen.wubl.test', effort: 'medium', color: '#78CBDB', media: 'all', secret: { plain: 'test-key' },
      }],
    }));
    localStorage.setItem('wubl.vault.skip', '1');
  });
  const requests = [];
  const received = [];
  const calls = [
    { seconds: 2 },
    { seconds: 2, track: 1 },
  ];
  let requestsAt = 0;
  await page.route('https://listen.wubl.test/**', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST' };
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (req.method() !== 'POST') return route.fulfill({ headers, json: { data: [] } });
    const body = req.postDataJSON();
    requests.push(body);
    const media = body.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).find(p => p.type === 'input_audio');
    const tool = body.messages.filter(m => m.role === 'tool').at(-1);
    if (media && tool) received.push({ media: media.input_audio, result: JSON.parse(tool.content) });
    const call = calls[requestsAt++];
    const message = call
      ? { role: 'assistant', content: null, tool_calls: [{ type: 'function', id: `listen${requestsAt}`, function: { name: 'listen_live', arguments: JSON.stringify(call) } }] }
      : { role: 'assistant', content: 'I received stereo audio from the master and the isolated drum strip while the session played.' };
    return route.fulfill({ headers, json: { choices: [{ message, finish_reason: call ? 'tool_calls' : 'stop' }] } });
  });
  await page.goto(`${url}?starter`);
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every(d => d.status === 'streaming'));
  const before = await page.evaluate(() => {
    const s = window.__wubl;
    s.setLayout(l => ({ ...l, right: { open: true, view: 'agent' } }));
    const first = s.project.tracks[0];
    s.setAutomation(`mix:${first.id}`, 'pan', [{ tick: 0, value: -1 }]);
    s.placeScene(0, 0);
    s.togglePlay();
    return s.undoCount;
  });
  const box = page.locator('[data-agent] textarea');
  await box.fill('Listen to the live mix, then isolate the drum strip while the session keeps playing.');
  await box.press('Enter');
  await page.getByText('I received stereo audio from the master and the isolated drum strip while the session played.').waitFor();
  assert.equal(received.length, 2, JSON.stringify(requests.at(-1)?.messages.filter(m => m.role === 'tool')));
  for (const { media, result } of received) {
    assert.equal(media.format, 'wav');
    const wav = Buffer.from(media.data, 'base64');
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.readUInt16LE(22), 2);
    assert.equal(wav.readUInt32LE(24), 48000);
    assert.equal(wav.readUInt32LE(40), 2 * 48000 * 4);
    assert.equal(result.channels, 2);
    let peak = 0;
    for (let i = 44; i < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
    assert(peak > 100, 'actual playback audio reached the provider');
  }
  assert.equal(received[1].result.track, 1);
  const stem = Buffer.from(received[1].media.data, 'base64');
  let rightPeak = 0;
  for (let i = 46; i < stem.length; i += 4) rightPeak = Math.max(rightPeak, Math.abs(stem.readInt16LE(i)));
  assert(rightPeak <= 1, 'post-fader capture follows the panned strip automation');
  assert(received[1].result.start_frame >= received[0].result.start_frame + 2 * 48000);
  assert(await page.evaluate(() => window.__wubl.playing));
  assert.equal(await page.evaluate(() => window.__wubl.undoCount), before);
  if (process.env.WUBL_SHOTS === '1') {
    await page.screenshot({ path: join(root, 'docs/screenshots/agent-live-listening.png') });
  }
  console.log('PASS  real live master and stem arrive as stereo WAV, with playback and history intact');
} finally {
  await browser?.close();
  server.kill();
}
