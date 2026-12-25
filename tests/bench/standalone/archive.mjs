import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { sha, readJson, repo } from './manifest.mjs';

const chunk = 900 * 1024;
const maxFile = 1024 ** 2;
const maxArchive = 256 * maxFile;

// Raw operator logs may include local paths or unrelated process names.
// Only structured JSON evidence and the redacted journal are publishable.
function paths(out, config) {
  const values = [out, repo, tmpdir(), homedir(), config];
  for (const {dist, desktop, root} of Object.values(readJson(config).builds)) {
    values.push(dist, desktop, root);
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
  const known = new Set(['journal.json','report.json']);
  for (const name of readdirSync(out, { recursive:true, withFileTypes:true })) {
    if (!name.isFile() || !/\.jsonl?(?:\.\w+\.json)?$/.test(name.name)) continue;
    const rel = relative(out, join(name.parentPath, name.name));
    if (ids.includes(rel.split(sep)[0])) known.add(rel);
  }
  return [...known].sort();
}

// Process the raw data before the diagnostic summary and operator journal.
// The public records must describe the bytes a reader can actually verify.
function order(name) {
  if (name === 'journal.json') return 2;
  return name.endsWith(join('diagnostics','summary.json')) ? 1 : 0;
}

function source(files, name, digest) {
  const file = files.get(name);
  assert.ok(file && file.originalSha256 === digest, 'Original evidence missing or changed for ' + name);
  return file;
}

function publicJournal(data, files) {
  const state = JSON.parse(data);
  for (const attempt of state.attempts) {
    // A job that never wrote a digest must remain unverified.
    if (!attempt.rawSha256) continue;
    const subdir = attempt.job.kind === 'diagnostics' ? 'diagnostics' : '';
    const raw = join(attempt.dir, subdir, 'raw.jsonl');
    attempt.rawSha256 = source(files, raw, attempt.rawSha256).sha256;
  }
  return state;
}

function publicDiagnostics(data, root, files) {
  const summary = JSON.parse(data);
  // A checkpoint interrupted between append and summary can refer to an
  // earlier prefix. Preserve the incomplete verdict without upgrading it.
  if (!summary.complete) return summary;
  const raw = source(files, join(root,'raw.jsonl'), summary.raw.sha256);
  assert.equal(raw.originalBytes, summary.raw.bytes, 'Original diagnostic byte count changed');
  summary.raw = { ...summary.raw, bytes:raw.bytes, sha256:raw.sha256 };
  for (const [arm,build] of Object.entries(summary.builds)) {
    const asset = join(root,arm+'-assets.json');
    build.assetsHash = source(files, asset, build.assetsHash).sha256;
  }
  return summary;
}

function publicBytes(name, data, files) {
  const priority = order(name);
  if (!priority) return data;
  const record = priority === 2 ? publicJournal(data, files) : publicDiagnostics(data, dirname(name), files);
  return Buffer.from(JSON.stringify(record, null, 2)+'\n');
}

export function pack(out, config, dest, limit = maxArchive) {
  assert.ok(limit <= maxArchive);
  const names = inventory(out).sort((a,b) => order(a)-order(b));
  const files = new Map();
  const remove = paths(out, config);
  const index = { format:'gzip-parts-v1', files:[], bytes:0 };
  let n = 0;
  mkdirSync(dest, {mode:0o700});
  for (const name of names) {
    const raw = readFileSync(join(out, name));
    const data = publicBytes(name, redact(raw, remove), files);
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
  const doc = JSON.stringify(index)+'\n';
  assert.ok(Buffer.byteLength(doc) < maxFile && index.bytes+Buffer.byteLength(doc) <= limit);
  writeFileSync(join(dest,'index.json'), doc, {flag:'wx'});
  return index;
}
