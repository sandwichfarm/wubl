const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const script = 'export default "a pinned archive"';
const key = '/assets/history-old-module-ABC.js';

async function fixture(t) {
  const tmp = fs.mkdtempSync(join(tmpdir(), 'wubl-archive-'));
  t.after(() => fs.rmSync(tmp, {recursive:true, force:true}));
  const root = join(tmp, 'studio'), assets = join(root, 'assets'), path = join(root, key);
  fs.mkdirSync(assets, {recursive:true});
  fs.writeFileSync(join(root, 'index.html'), 'studio');
  fs.writeFileSync(path, script);
  fs.writeFileSync(join(assets, 'ordinary.js'), 'ordinary');
  const read = t.mock.method(fs, 'readFileSync');
  delete require.cache[require.resolve('../server.cjs')];
  const { serve } = require('../server.cjs');
  const server = await serve(root, tmp);
  t.after(() => server.close());
  const indexed = read.mock.calls.map(call => call.arguments[0]);
  assert(indexed.includes(join(assets, 'ordinary.js')));
  assert(!indexed.includes(path));
  return {assets, path, tmp, origin:server.origin, url:server.origin + key};
}

test('reads only indexed archive chunks on demand without retaining a duplicate body cache', async t => {
  const {assets, path, origin, url} = await fixture(t);
  const open = t.mock.method(fs.promises, 'open');
  const head = await fetch(url, {method:'HEAD'});
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal((await fetch(url, {method:'POST'})).status, 404);
  assert.equal((await fetch(origin + '/assets/history-unknown.js')).status, 404);
  assert.equal((await fetch(origin + '/assets/history-%2Fetc.js')).status, 404);
  assert.equal(open.mock.callCount(), 0);
  const responses = await Promise.all([fetch(url), fetch(url + '?query')]);
  for (const response of responses) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/javascript; charset=utf-8');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(await response.text(), script);
  }
  assert.deepEqual(open.mock.calls.map(call => call.arguments[0]), [path,path]);
  fs.unlinkSync(path);
  assert.equal((await fetch(url)).status, 404);
  fs.unlinkSync(join(assets, 'ordinary.js'));
  assert.equal(await (await fetch(origin + '/assets/ordinary.js')).text(), 'ordinary');
});

test('rejects a replaced archive even with the same name and byte count', async t => {
  const {path, url} = await fixture(t);
  fs.renameSync(path, path + '.prior');
  fs.writeFileSync(path, 'x'.repeat(script.length));
  assert.equal((await fetch(url)).status, 404);
  assert.equal((await fetch(url, {method:'HEAD'})).status, 404);
});

test('a symlinked asset directory cannot grant access even to the indexed inode', async t => {
  const {assets, tmp, url} = await fixture(t);
  const original = join(tmp, 'original');
  fs.renameSync(assets, original);
  fs.symlinkSync(original, assets, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await fetch(url)).status, 404);
});

test('rejects a symbolic link at the indexed filename before opening a file', async t => {
  const {path, tmp, url} = await fixture(t);
  const original = join(tmp, 'original.js');
  fs.renameSync(path, original);
  if (process.platform === 'win32') {
    const target = join(tmp, 'target');
    fs.mkdirSync(target);
    fs.symlinkSync(target, path, 'junction');
  } else fs.symlinkSync(original, path);
  const open = t.mock.method(fs.promises, 'open');
  assert.equal((await fetch(url)).status, 404);
  assert.equal((await fetch(url, {method:'HEAD'})).status, 404);
  assert.equal(open.mock.callCount(), 0);
});

test('rejects replacement between metadata check and open and closes the changed handle', async t => {
  const {path, url} = await fixture(t);
  const open = fs.promises.open;
  let changed;
  t.mock.method(fs.promises, 'open', async (file, flags) => {
    fs.renameSync(path, path + '.old');
    fs.writeFileSync(path, 'replacement');
    changed = await open(file, flags);
    return changed;
  });
  assert.equal((await fetch(url)).status, 404);
  assert.equal(changed.fd, -1);
});

test('discards a chunk changed while reading and closes its handle', async t => {
  const {path, url} = await fixture(t);
  const open = fs.promises.open;
  let edited;
  t.mock.method(fs.promises, 'open', async (file, flags) => {
    edited = await open(file, flags);
    const read = edited.readFile.bind(edited);
    t.mock.method(edited, 'readFile', async () => {
      const body = await read();
      fs.appendFileSync(path, 'changed');
      return body;
    });
    return edited;
  });
  assert.equal((await fetch(url)).status, 404);
  assert.equal(edited.fd, -1);
});
