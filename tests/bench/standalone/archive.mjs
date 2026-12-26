import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { sha, readJson, repo } from './manifest.mjs';

const chunk = 900 * 1024;
const maxFile = 1024 ** 2;
const maxArchive = 256 * maxFile;

// Raw operator logs may include local paths or unrelated process names.
// Only structured evidence, the opaque worklet capture on a decoding failure
// and the redacted journal are publishable. Native crash spools stay private.
function paths(out, config) {
  const values = [out, repo, tmpdir(), homedir(), config];
  for (const {dist, desktop, root, source, plainDist} of Object.values(readJson(config).builds)) {
    values.push(dist, desktop, root, source, plainDist);
  }
  return [...new Set(values.filter(Boolean))].sort((a,b) => b.length-a.length);
}

function redact(raw, remove) {
  let text = raw.toString('utf8');
  for (const path of remove) {
    text = text.replaceAll(JSON.stringify(path).slice(1,-1), '<local>');
  }
  text = text.replaceAll(/\/(?:Users|home)\/[^\s/"\\]+/g, '/<user>')
    .replaceAll(/(?:\/private)?\/var\/folders\/[^\s"/]+\/[^\s"/]+/g, '/<tmp>');
  return Buffer.from(text);
}

function inventory(out) {
  const ids = readJson(join(out,'journal.json')).attempts.map(attempt => attempt.dir);
  const known = new Set(['journal.json','plan.json','report.json']);
  for (const name of readdirSync(out, { recursive:true, withFileTypes:true })) {
    if (!name.isFile() || !/\.jsonl?$/.test(name.name) && name.name !== 'web-failed.bin.gz') continue;
    const rel = relative(out, join(name.parentPath, name.name));
    if (ids.includes(rel.split(sep)[0])) known.add(rel);
  }
  for (const root of ['rounds/1','rounds/2']) {
    if (!existsSync(join(out,root,'journal.json'))) continue;
    for (const file of inventory(join(out,root))) known.add(join(root,file));
  }
  return [...known].sort();
}

// Process the raw data before the diagnostic summary and operator journal.
// The public records must describe the bytes a reader can actually verify.
function order(name) {
  if (name === 'journal.json' || name.endsWith('/journal.json')) return 3;
  if (name.endsWith(join('diagnostics','summary.json'))) return 2;
  return name.endsWith('/process.json') ? 1 : 0;
}

function source(files, name, digest) {
  const file = files.get(name);
  assert.ok(file && file.originalSha256 === digest, 'Original evidence missing or changed for ' + name);
  return file;
}

function publicJournal(data, files, root) {
  const state = JSON.parse(data);
  for (const attempt of state.attempts) {
    for (const [name, digest] of Object.entries(attempt.files ?? {})) {
      attempt.files[name] = source(files, join(root,attempt.dir,name), digest).sha256;
    }
    // A job that never wrote a digest must remain unverified.
    if (!attempt.rawSha256) continue;
    const subdir = attempt.job.kind === 'diagnostics' ? 'diagnostics' : '';
    const raw = join(root,attempt.dir,subdir,'raw.jsonl');
    attempt.rawSha256 = source(files, raw, attempt.rawSha256).sha256;
  }
  return state;
}

function publicProcess(data, root, files) {
  const report = JSON.parse(data);
  for (const sample of report.raw ?? []) {
    const file = source(files, join(root, sample.path), sample.sha256);
    assert.equal(file.originalBytes, sample.bytes, 'Original process byte count changed');
    sample.sha256 = file.sha256;
    sample.bytes = file.bytes;
  }
  return report;
}

function publicDiagnostics(data, root, files) {
  const summary = JSON.parse(data);
  // A checkpoint interrupted between append and summary can refer to an
  // earlier prefix. Preserve the incomplete verdict without upgrading it.
  const rawPath = join(root,'raw.jsonl');
  if (!summary.complete && (!summary.raw || files.get(rawPath)?.originalSha256 !== summary.raw.sha256)) return summary;
  const raw = source(files, rawPath, summary.raw.sha256);
  assert.equal(raw.originalBytes, summary.raw.bytes, 'Original diagnostic byte count changed');
  summary.raw = { ...summary.raw, bytes:raw.bytes, sha256:raw.sha256 };
  for (const [arm,build] of Object.entries(summary.builds)) {
    if (build.unavailable) continue;
    const asset = join(root,arm+'-assets.json');
    build.assetsHash = source(files, asset, build.assetsHash).sha256;
  }
  return summary;
}

function publicBytes(name, data, files) {
  const priority = order(name);
  if (!priority) return data;
  if (priority === 1) {
    const checked = publicProcess(data, dirname(name), files);
    assert.deepEqual(checked,JSON.parse(data),'Process capture must be deidentified at source');
    return data;
  }
  const record = priority === 3 ? publicJournal(data, files, dirname(name)) :
    publicDiagnostics(data, dirname(name), files);
  return Buffer.from(JSON.stringify(record, null, 2)+'\n');
}

export function pack(out, config, dest, limit = maxArchive) {
  assert.ok(limit <= maxArchive);
  const state = readJson(join(out,'journal.json'));
  assert.equal(sha(readFileSync(config)),state.manifest.configDigest,'Wrong redaction configuration');
  const names = inventory(out).sort((a,b) => order(a)-order(b));
  const files = new Map();
  const remove = paths(out, config);
  const index = { format:'gzip-parts-v1', files:[], bytes:0 };
  let n = 0;
  mkdirSync(dest, {mode:0o700});
  for (const name of names) {
    const raw = readFileSync(join(out, name));
    const data = name.endsWith('.bin.gz') ? raw : publicBytes(name, redact(raw, remove), files);
    const file = {
      name, originalSha256:sha(raw), originalBytes:raw.length, sha256:sha(data), bytes:data.length, parts:[],
    };
    for (let i=0; i<data.length; i+=chunk) {
      const gzip = gzipSync(data.subarray(i,i+chunk), {level:9, mtime:0});
      assert.ok(gzip.length < maxFile, 'Part too large');
      // Reserve the entire final index before writing another payload.
      assert.ok(index.bytes+gzip.length+maxFile <= limit, 'Compressed evidence limit reached');
      const part = String(++n).padStart(4,'0')+'.gz';
      writeFileSync(join(dest, part), gzip, {flag:'wx'});
      file.parts.push([part,sha(gzip)]);
      index.bytes += gzip.length;
    }
    index.files.push(file);
    files.set(name,file);
  }
  const doc = Buffer.from(JSON.stringify(index)+'\n');
  const parts = [];
  let published = doc;
  let metadata = 0;
  if (doc.length >= maxFile) {
    for (let i=0; i<doc.length; i+=chunk) {
      const gzip = gzipSync(doc.subarray(i,i+chunk), {level:9, mtime:0});
      const name = 'index-' + parts.length + '.gz';
      metadata += gzip.length;
      assert.ok(gzip.length < maxFile && index.bytes+metadata < limit, 'Index limit exceeded');
      parts.push([name,sha(gzip)]);
      writeFileSync(join(dest,name), gzip, {flag:'wx'});
    }
    published = Buffer.from(JSON.stringify({ format:'gzip-parts-v2', sha256:sha(doc), bytes:doc.length, parts })+'\n');
  }
  index.archiveBytes = index.bytes + metadata + published.length;
  assert.ok(published.length < maxFile && index.archiveBytes <= limit);
  writeFileSync(join(dest,'index.json'), published, {flag:'wx'});
  return index;
}

function restore(source, record) {
  const parts = record.parts.map(([name, hash]) => {
    assert.match(name, /^(?:index-)?\d+\.gz$/);
    const data = readFileSync(join(source,name));
    assert.ok(data.length < maxFile && sha(data) === hash, 'Invalid archive part ' + name);
    return gunzipSync(data, { maxOutputLength:chunk });
  });
  const bytes = Buffer.concat(parts);
  assert.ok(bytes.length === record.bytes && sha(bytes) === record.sha256, 'Invalid archived file');
  return bytes;
}

// A 590-session corpus can exceed the old one-file metadata limit even
// when every process and graph payload easily fits its part.
export function unpack(source, out) {
  const header = readJson(join(source, 'index.json'));
  const index = header.format === 'gzip-parts-v2' ? JSON.parse(restore(source,header)) : header;
  assert.equal(index.format, 'gzip-parts-v1');
  mkdirSync(out, { mode:0o700 });
  for (const file of index.files) {
    const {name} = file;
    assert.ok(name === normalize(name) && !/^(?:\.\.|\/)/.test(name), 'Unsafe file name');
    const path = join(out,name);
    mkdirSync(dirname(path), {recursive:true, mode:0o700});
    writeFileSync(path, restore(source,file), {flag:'wx', mode:0o600});
  }
  return index;
}
