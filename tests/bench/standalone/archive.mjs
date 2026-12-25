import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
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

export function pack(out, config, dest, limit = maxArchive) {
  assert.ok(limit <= maxArchive);
  const names = inventory(out);
  const remove = paths(out, config);
  const index = { format:'gzip-parts-v1', files:[], bytes:0 };
  let n = 0;
  mkdirSync(dest, {mode:0o700});
  for (const name of names) {
    const raw = readFileSync(join(out, name));
    const data = redact(raw, remove);
    const file = {
      name, originalSha256:sha(raw), sha256:sha(data), bytes:data.length, parts:[],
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
  }
  const doc = JSON.stringify(index)+'\n';
  assert.ok(Buffer.byteLength(doc) < maxFile && index.bytes+Buffer.byteLength(doc) <= limit);
  writeFileSync(join(dest,'index.json'), doc, {flag:'wx'});
  return index;
}
