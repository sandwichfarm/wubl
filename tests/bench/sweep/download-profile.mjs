// An optional Chromium benchmark of the entire compressed static site. The
// loopback server and external request fence remain in place for both builds.
import assert from 'node:assert/strict';

export function downloadProfile(env) {
  const mbps = Number(env.COLD_DOWN_MBPS ?? 20);
  const latency = Number(env.COLD_LATENCY_MS ?? 40);
  assert(Number.isFinite(mbps) && mbps > 0 && Number.isFinite(latency) && latency >= 0);
  return { urlPattern: '', latency, downloadThroughput: mbps * 125000, uploadThroughput: -1 };
}

export async function shapeDownloads(page, profile) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  const { ruleIds } = await cdp.send('Network.emulateNetworkConditionsByRule', {
    matchedNetworkConditions: [profile],
  });
  assert.equal(ruleIds.length, 1);
  const applied = new Set();
  const encoded = new Set();
  cdp.on('Network.requestWillBeSentExtraInfo', event => {
    if (event.appliedNetworkConditionsId === ruleIds[0]) applied.add(event.requestId);
  });
  cdp.on('Network.responseReceived', ({ requestId, response }) => {
    if (Object.entries(response.headers).some(([k, v]) => k.toLowerCase() === 'content-encoding' && v === 'gzip')) {
      encoded.add(requestId);
    }
  });
  return () => {
    const compressed = [...encoded].filter(id => applied.has(id)).length;
    assert.ok(compressed > 0, 'No gzip response had the assigned download rule');
    return { ...profile, matchedRequests: applied.size, gzipResponses: compressed };
  };
}
