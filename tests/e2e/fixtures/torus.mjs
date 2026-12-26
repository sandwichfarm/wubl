import assert from 'node:assert/strict';
import { attachedFrame } from './attached-frame.mjs';

export async function torusStage(page, instance) {
  const frame = page.locator(`iframe[data-instance="${instance}"]`);
  const element = await frame.elementHandle();
  try {
    const status = await element.evaluate((node, id) => {
      const { studio } = window.__wubl;
      const device = studio.deviceInfo(id);
      return {
        kind: device?.kind, status: device?.status, current: studio.frameOf(id) === node,
        attached: node.isConnected && !!node.contentWindow, sandbox: node.getAttribute('sandbox'),
      };
    }, instance);
    assert.deepEqual(status, { kind: 'torus', status: 'streaming', current: true, attached: true, sandbox: 'allow-scripts' });
    const stage = await attachedFrame(page, element);
    const csp = stage.locator('meta[http-equiv="Content-Security-Policy" i]').first();
    assert.match(await csp.getAttribute('content'), /connect-src 'none'/);
    return stage;
  } finally {
    await element.dispose();
  }
}
