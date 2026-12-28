import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const allowed = /^(?:CURRENT|MANIFEST-\d+|\d+\.(?:ldb|log|sst))$/;
const limit = 1024 * 1024;

function database(port) {
  assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535, 'invalid studio port');
  return join('IndexedDB', `http_127.0.0.1_${port}.indexeddb.leveldb`);
}

function decode(files) {
  const entries = Object.entries(files);
  assert.ok(entries.length <= 64, 'too many database files');
  const data = new Map();
  let bytes = 0;
  for (const [name, content] of entries) {
    assert.match(name, allowed, 'unexpected database filename');
    assert.equal(typeof content, 'string', 'expected base64 database contents');
    const raw = Buffer.from(content, 'base64');
    assert.equal(raw.toString('base64'), content, 'invalid database encoding');
    bytes += raw.length;
    assert.ok(bytes <= limit, 'fixture exceeds 1 MiB');
    data.set(name, raw);
  }
  const current = data.get('CURRENT')?.toString('utf8').trim();
  assert.match(current, /^MANIFEST-\d+$/, 'invalid manifest name');
  assert.ok(data.has(current), 'missing database manifest');
  return data;
}

// Only the blank partition created by the packaged test can supply this
// fixture. Copy the one synthetic song database and omit locks and logs
// with diagnostic paths. Numbered *.log files contain the database journal.
export function flowProfile(partition, port) {
  const relative = database(port);
  const path = join(realpathSync(partition), relative);
  assert.equal(realpathSync(path), path, 'expected a database in the blank partition');
  const files = {};
  for (const name of readdirSync(path).filter(name => allowed.test(name))) {
    const file = join(path, name);
    const stat = lstatSync(file);
    assert.ok(stat.isFile() && stat.size <= limit, 'expected a small regular database file');
    files[name] = readFileSync(file, 'base64');
  }
  decode(files);
  return { port, files };
}

export function installFlowProfile(profile, seed) {
  const path = join(profile, database(seed.port));
  const files = decode(seed.files);
  assert.ok(lstatSync(profile).isDirectory(), 'expected an empty profile directory');
  assert.deepEqual(readdirSync(profile), [], 'refusing to alter an existing profile');
  writeFileSync(join(profile, 'studio-port'), String(seed.port), { flag: 'wx' });
  mkdirSync(path, { recursive: true });
  for (const [name, raw] of files) writeFileSync(join(path, name), raw, { flag: 'wx' });
}

if (import.meta.main) {
  const [file, root] = process.argv.slice(2);
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && stat.size <= limit * 2, 'expected a small fixture');
  const seed = JSON.parse(readFileSync(file, 'utf8'));
  mkdirSync(root);
  const profile = join(root, 'wubl', 'profile');
  mkdirSync(profile, { recursive: true });
  installFlowProfile(profile, seed);
}
