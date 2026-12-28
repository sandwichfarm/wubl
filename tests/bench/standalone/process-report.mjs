import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readCapture } from './process-read.mjs';
import { launchExposure } from './process-exposure.mjs';
import { terminal } from './process-lifetime.mjs';
import { windows } from './process-window.mjs';

function rawFile(dir, path) {
  const data = readFileSync(join(dir, path));
  return { path, sha256:createHash('sha256').update(data).digest('hex'), bytes:data.length };
}

const files = ['process/native.jsonl','process/marks.jsonl'];

function replay(dir) {
  const capture = readCapture(dir);
  const receipt = terminal(capture);
  const marks = [...capture.marks.values()].map(({name,frame,pageMs,requestNs,replyNs,leadNs}) => {
    const cut = capture.cuts.get(name);
    return {name,frame,pageMs,requestNs,replyNs,leadNs,
      nativeMidNs:cut?.mid ?? null, nativeReadNs:cut ? cut.end-cut.at : null};
  });
  return {
    version:capture.settings.nativeCheck===true ? 2 : 1,host:capture.settings.host, runtime:capture.outcome?.runtime ?? null,
    mode:capture.header.mode, flags:capture.outcome?.flags ?? null, marks, terminal:receipt,
    ...launchExposure(capture), windows:windows(capture,receipt), raw:files.map(file => rawFile(dir,file)),
  };
}

export function readProcess(dir) {
  const report = JSON.parse(readFileSync(join(dir, 'process.json'), 'utf8'));
  assert.ok([1,2].includes(report.version));
  assert.deepEqual(report,replay(dir),'Process report differs from independently replayed measurements');
  return report;
}

export function writeProcess(dir) {
  const report = replay(dir);
  writeFileSync(join(dir,'process.json'),JSON.stringify(report)+'\n',{flag:'wx',mode:0o600});
  return report;
}
