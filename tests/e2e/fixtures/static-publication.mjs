import assert from 'node:assert/strict';

// Inspect the Wasm export in the worker itself. The JS binding loads lazily on
// the first publication. Hold that single fetch until the observer is in place.
function observePublication() {
  const proto = WebAssembly.Instance.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'exports');
  const proof = { calls: 0, reads: [], success: 0, errors: [] };
  self.__publication = proof;
  Object.defineProperty(proto, 'exports', {
    ...descriptor,
    get() {
      const original = descriptor.get.call(this);
      if (!original.verifyPublication) return original;
      Object.defineProperty(proto, 'exports', descriptor);
      return {
        ...original,
        verifyPublication(ptr, length, readBlob) {
          proof.calls++;
          const result = original.verifyPublication(ptr, length, (hash, servers) => {
            proof.reads.push(hash);
            return readBlob(hash, servers);
          });
          result.then(() => proof.success++, e => proof.errors.push(e.message));
          return result;
        },
      };
    },
  });
}

export async function watchPublication(page, host, net) {
  const asset = host.modules.find(m => m.exports.includes('verifyPublication'));
  assert.ok(asset, 'Expected a verifyPublication export in the studio build');
  const origin = new URL(host.url).origin;
  const ready = Promise.withResolvers();
  page.on('worker', worker => {
    if (!worker.url().startsWith(host.url) || !/\/verification-worker-[^/]+\.js$/.test(worker.url())) return;
    net.verifiers++;
    worker.evaluate(observePublication).then(() => ready.resolve(worker), error => ready.resolve(error));
  });
  await page.context().route(origin + asset.url, async route => {
    await ready.promise;
    return route.continue();
  });
  return async tag => {
    assert.equal(net.verifiers, 1, JSON.stringify(net));
    assert.equal(net.localWasm, 1, JSON.stringify(net));
    const worker = await ready.promise;
    if (worker instanceof Error) throw worker;
    const proof = await worker.evaluate(() => self.__publication);
    console.log(JSON.stringify({ tag, asset: asset.url, verification: proof }));
    return proof;
  };
}
