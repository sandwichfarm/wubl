// Send messages while the exact packaged workers are still waiting for Wasm.
import { resolve } from 'node:path';
import { distribution } from './fixtures/static-distribution.mjs';
import { launchBrowser } from './fixtures/static-probe.mjs';
import { startupWorkers, workerStart } from './fixtures/worker-exchange.mjs';

const dist = resolve(process.env.DIST || 'apps/studio/dist');
for (const engine of (process.env.WUBL_ENGINES || 'chromium').split(',')) {
  const browser = await launchBrowser(engine.trim());
  try {
    for (const name of startupWorkers) {
      const host = await distribution(dist, '/app/');
      try {
        const { wasm } = await workerStart({ browser, name, dist, host, hold: 150 });
        console.log(name, 'received cold and warm messages with', wasm.length, 'delayed Wasm fetches');
      } finally {
        host.close();
      }
    }
  } finally {
    await browser.close();
  }
}
