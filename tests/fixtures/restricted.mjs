import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const origin = 'https://wubl.invalid/';
const body = '<!doctype html><meta http-equiv="Content-Security-Policy" content="frame-src \'none\'; connect-src \'none\'"><body hidden></body>';

// Use the checked-in host test entry in both coverage and parity checks. No
// network access or application pin is available to an authored document.
export async function runRestricted(root, requests) {
  const { outputFiles } = await build({
    entryPoints: [join(root, 'packages/host/test/instrument-browser.mjs')],
    bundle: true, write: false, format: 'iife', target: 'es2022', legalComments: 'none',
  });
  const browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.route(/^https?:/, route => route.request().url() === origin
      ? route.fulfill({ contentType: 'text/html', body }) : route.abort());
    await page.goto(origin);
    await page.addScriptTag({ content: outputFiles[0].text });
    const results = [];
    for (const { html, request } of requests) {
      const digest = createHash('sha256').update(html).digest('hex');
      results.push(await page.evaluate(data => window.exercise(data), { html, digest, request }));
    }
    return results;
  } finally { await browser.close(); }
}
