import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch } from './session.mjs';
import { signedFixture } from './resolve.mjs';

const vectors = JSON.parse(readFileSync(new URL('../../../rust/verification/tests/publications.json', import.meta.url), 'utf8'));
const text = JSON.parse(readFileSync(new URL('../../../rust/verification/tests/manifest-text.json', import.meta.url), 'utf8'));
const unicode = text.cases.map(({ event }) => ({
  event, files: [{ sha256: event.tags[0][1], bytes: [...Buffer.from(text.html)] }],
}));

// Exercise the packaged helper and its private port. No external servers.
const session = await launch('desktop', { simulated: true });
try {
  const { page, errors } = session;
  assert.equal(await page.evaluate(() => window.wublVerification), true);
  const frame = await (await page.locator('iframe[data-instance]').first().elementHandle()).contentFrame();
  assert.equal(await frame.evaluate(() => typeof window.wublVerification), 'undefined');
  const forged = structuredClone(vectors[0]);
  forged.event.content = 'changed after signing';
  const corrupt = structuredClone(vectors.at(-1));
  corrupt.files.at(-1).bytes[0] ^= 1;

  const results = await page.evaluate(async cases => {
    function submit({ event, files }) {
      return new Promise((resolve, reject) => {
        const { port1, port2 } = new MessageChannel();
        const timer = setTimeout(() => reject(new Error('packaged verifier timed out')), 15000);
        const requests = [];
        port1.onmessage = ({ data }) => {
          const message = typeof data === 'string' ? JSON.parse(data) : data;
          if ('get' in message) {
            requests.push(message.get);
            const file = files.find(item => item.sha256 === message.get);
            port1.postMessage(Uint8Array.from(file.bytes));
            return;
          }
          clearTimeout(timer);
          port1.close();
          resolve({ requests, message });
        };
        window.postMessage({ type: 'wubl.verify.attach' }, location.origin, [port2]);
        port1.postMessage(JSON.stringify(event));
      });
    }
    return Promise.all(cases.map(submit));
  }, [...vectors, ...unicode, forged, corrupt]);

  for (const [i, { files, expected }] of vectors.entries()) {
    assert.deepEqual(results[i], { requests: files.map(f => f.sha256), message: expected });
  }
  for (const [i, { event, accepted }] of text.cases.entries()) {
    const { requests, message } = results[vectors.length + i];
    assert.deepEqual(requests, accepted ? [event.tags[0][1]] : []);
    if (accepted) assert.equal(message.html, text.html);
    else assert.match(message.error, /description|lineage/);
  }
  assert.deepEqual(results.at(-2).requests, []);
  assert.match(results.at(-2).message.error, /signature/);
  assert.match(results.at(-1).message.error, /hash/);
  await signedFixture(page);
  assert.deepEqual(errors, []);
} finally {
  await session.close();
}
