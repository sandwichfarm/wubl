import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { artifacts, verifyArtifacts } from './artifacts.mjs';

test('a replaced worker, bridge or mixer invalidates even a matching studio entry point', t => {
  const root = mkdtempSync(join(tmpdir(), 'wubl-verify-'));
  t.after(() => rmSync(root, {force:true,recursive:true}));
  const resources = join(root,process.platform==='darwin'?'wubl.app/Contents/Resources':'resources');
  const app = join(resources, 'app'), web = join(root,'dist');
  const helper = join(resources,process.platform==='win32'?'wubl-audio.exe':'wubl-audio');
  const executable=join(root,process.platform==='darwin'?'wubl.app/Contents/MacOS/wubl':process.platform==='win32'?'wubl.exe':'wubl');
  const runtime=process.platform==='darwin' ? join(root,'wubl.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework') : executable;
  mkdirSync(join(executable,'..'),{recursive:true});
  mkdirSync(join(runtime,'..'),{recursive:true});
  writeFileSync(executable,'binary');
  writeFileSync(runtime,Buffer.alloc(200000,7));
  mkdirSync(join(web,'assets'), {recursive:true});
  writeFileSync(join(web,'index.html'),'index');
  writeFileSync(join(web,'assets','worker.js'),'abc');
  cpSync(web,join(app,'studio'),{recursive:true});
  writeFileSync(join(app,'bridge.cjs'),'abc');
  writeFileSync(helper,'abc');
  const row = artifacts(web,root);
  assert.equal(row.buildHash,row.nativeBuildHash);
  assert.ok(row.buildHash && row.desktopHostHash && row.helperHash && row.executableHash && row.runtimeSampleHash);
  assert.equal(row.runtimeSampleFormat,'sample-v1');
  verifyArtifacts(row,web,root);
  for (const path of [join(web,'assets','worker.js'), join(app,'studio/assets/worker.js'), join(app,'bridge.cjs'), helper]) {
    writeFileSync(path,'xyz');
    assert.throws(() => verifyArtifacts(row,web,root),/changed during playback/);
    writeFileSync(path,'abc');
  }
  verifyArtifacts(row,web,root);
  writeFileSync(executable,'changed executable');
  assert.throws(() => verifyArtifacts(row,web,root),/changed during playback/);
  writeFileSync(executable,process.platform==='darwin' ? 'binary' : Buffer.alloc(200000,7));
  const changed=Buffer.alloc(200000,7); changed[100000]=8;
  writeFileSync(runtime,changed);
  assert.throws(() => verifyArtifacts(row,web,root),/changed during playback/);
});

test('all packaged Rust programs contribute to the host or mixer fingerprint', t => {
  const root = mkdtempSync(join(tmpdir(), 'wubl-native-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const res = join(root, process.platform === 'darwin' ? 'wubl.app/Contents/Resources' : 'resources');
  const app = join(res, 'app');
  mkdirSync(app, { recursive: true });
  const legacy = artifacts(root, root);
  for (const [bridge, name] of [['relay.cjs', 'wubl-relay'], ['verification.cjs', 'wubl-verify']]) {
    writeFileSync(join(app, bridge), 'bridge');
    assert.throws(() => artifacts(root, root), /Missing packaged helper/);
    const binary = join(res, process.platform === 'win32' ? name + '.exe' : name);
    writeFileSync(binary, 'native');
    const before = artifacts(root, root);
    assert.notEqual(before.desktopHostHash, legacy.desktopHostHash);
    writeFileSync(binary, 'replaced');
    assert.throws(() => verifyArtifacts(before, root, root), /desktopHostHash/);
  }
});
