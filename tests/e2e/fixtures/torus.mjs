import assert from 'node:assert/strict';
import { attachedFrame } from './attached-frame.mjs';

export async function torusStage(page, instance) {
  const frame = page.locator(`iframe[data-instance="${instance}"]`);
  const element = await frame.elementHandle();
  try {
    // The store publishes meter snapshots separately. Check the same live
    // frame across cold WebGL startup, including any starvation recovery.
    await page.waitForFunction(([node, id]) => {
      const { studio } = window.__wubl;
      if (!node.isConnected || studio.frameOf(id) !== node) throw Error('Torus frame was replaced');
      return studio.deviceInfo(id)?.status === 'streaming';
    }, [element, instance]);
    const status = await element.evaluate((node, id) => {
      const { studio } = window.__wubl;
      const device = studio.deviceInfo(id);
      return {
        kind: device?.kind, current: studio.frameOf(id) === node,
        attached: node.isConnected && !!node.contentWindow, sandbox: node.getAttribute('sandbox'),
      };
    }, instance);
    assert.deepEqual(status, { kind: 'torus', current: true, attached: true, sandbox: 'allow-scripts' });
    const stage = await attachedFrame(page, element);
    const guarded = await stage.evaluate(() => {
      const property = Object.getOwnPropertyDescriptor(window, 'event');
      return property && !property.configurable && property.writable === false && property.value === undefined;
    });
    assert.equal(guarded, true, 'Torus must run with the private event accessor disabled');
    const csp = stage.locator('meta[http-equiv="Content-Security-Policy" i]').first();
    assert.match(await csp.getAttribute('content'), /connect-src 'none'/);
    return stage;
  } finally {
    await element.dispose();
  }
}
