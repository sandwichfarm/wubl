import assert from 'node:assert/strict';

// The offline fixture has no running origin. A local lookup must match a known GET and return its cached body.
export async function cachedRequests(page, allowed, previous = []) {
  const requests = await page.evaluate(() => new Promise(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = event => resolve(event.data);
    navigator.serviceWorker.controller.postMessage('observations', [channel.port2]);
  }));
  const urls = requests.map(({ url, method, status }) => {
    assert.ok(allowed.has(url), 'Unexpected cache lookup ' + url);
    assert.equal(method, 'GET', 'Unexpected cache method for ' + url);
    assert.equal(status, 200, 'Offline cache miss for ' + url);
    return url;
  });
  assert.ok(urls.includes(page.url()));
  assert.deepEqual(urls.slice(0, previous.length), previous, 'Lost cache observations');
  return urls;
}
