import { assets, digest } from './asset-digest.mjs';
import { checkNativeBinaries, native } from './native.mjs';
import { execFileSync } from 'node:child_process';
import { mkdirSync,readFileSync,writeFileSync,statSync,rmSync } from 'node:fs';
import { join,resolve,relative } from 'node:path';
import assert from 'node:assert/strict';
import { appBundle,archive,dir,dist,name,root,resources,platform,unpacked } from './paths.mjs';

const out=resolve('test-results/native');
const bundle=join(out,archive);
const studio=assets(resolve(root,'../studio/dist'));
const checksums = folder => Object.fromEntries(native.map(({ key, filename }) => [key, digest(join(folder, filename))]));
// Read the signed binaries in the app, since signing can change the compiled bytes on macOS.
const binaries = checksums(resources);
function verify(folder) {
  checkNativeBinaries(folder);
  assert.equal(assets(join(folder, 'app/studio')), studio, 'Packaged studio files changed');
  assert.deepEqual(checksums(folder), binaries, 'Extracted native binaries changed');
}
const run=(bin,args)=>execFileSync(bin,args,{cwd:dist,stdio:'inherit'});
mkdirSync(out,{recursive:true});
verify(resources);
if(process.argv.includes('--manifest')){
  const smoke=JSON.parse(readFileSync(join(out,'desktop/smoke.json'),'utf8'));
  const manifest={
    // The commit built, which is the release's tag when desktop.yml backfills one from another branch.
    revision:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
    platform,arch:process.arch,archive,bytes:statSync(bundle).size,sha256:digest(bundle),
    studio,...binaries,
    node:process.version,rust:execFileSync('rustc',['--version'],{encoding:'utf8'}).trim(),smoke,
  };
  writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  writeFileSync(bundle+'.sha256',manifest.sha256+'  '+archive+'\n');
  console.log(archive, 'archive SHA-256', manifest.sha256);
} else {
  rmSync(bundle,{force:true});
  // Launch the extracted application from a path with spaces. Preserve the local build.
  assert.ok(!process.argv.includes('--unpacked'));
  mkdirSync(dist,{recursive:true});
  if(platform==='macos')run('ditto',['-c','-k','--sequesterRsrc','--keepParent',appBundle,bundle]);
  if(platform==='linux')run('tar',['-czf',bundle,name]);
  if(platform==='windows')run('tar',['-a','-cf',bundle,name]);
  assert.ok(statSync(bundle).size>0);
  rmSync(unpacked,{recursive:true,force:true});
  mkdirSync(unpacked);
  const target=join(unpacked,name);
  if(platform==='macos'){
    run('ditto',['-x','-k',bundle,target]);
    run('codesign',['--verify','--deep','--strict',join(target,'wubl.app')]);
  }else run('tar',['-xf',bundle,'-C','verified bundle']);
  verify(join(target,relative(dir,resources)));
  console.log(archive, 'verified Studio tree SHA-256', studio);
}
