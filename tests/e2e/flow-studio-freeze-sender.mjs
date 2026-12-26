// Opt-in regression reproducer. Run from this checkout after building Studio.
// WUBL_DIST=/path/to/older/studio/dist node tests/e2e/flow-studio-freeze-sender.mjs
// The receiving vocoder must still hear a frozen source. This test fails on #196.
import { launchBrowser } from './fixtures/static-probe.mjs';
import { visitStudio } from './fixtures/flow-studio-browser.mjs';
import { arrange, freezeSender, verifySender } from './fixtures/flow-studio-graph.mjs';

async function reproduce(page) {
  await arrange(page);
  await page.waitForFunction(() => {
    const s = window.__wubl;
    return s.devices.length === 3 && s.devices.every(d => d.status === 'streaming');
  });
  return freezeSender(page);
}

const browser = await launchBrowser('chromium');
try {
  const report = await visitStudio(browser, '/', reproduce);
  console.log(JSON.stringify({ browser: browser.version(), ...report }));
  verifySender(report);
} finally { await browser.close(); }
