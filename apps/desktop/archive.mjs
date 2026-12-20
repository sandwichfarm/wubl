import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync,readFileSync,writeFileSync,readdirSync,statSync,rmSync } from 'node:fs';
import { join,resolve,relative } from 'node:path';
import assert from 'node:assert/strict';
import { appBundle,archive,dir,dist,name,root,resources,platform,unpacked } from './paths.mjs';

const out=resolve('test-results/native');
const bundle=join(out,archive);
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
function assets(folder) {
  function walk(dir){
    return readdirSync(dir,{withFileTypes:true}).flatMap(f=>{
      const path=join(dir,f.name);
      if(f.isDirectory())return walk(path).map(([name,h])=>[f.name+'/'+name,h]);
      return [[f.name,digest(path)]];
    });
  }
  return createHash('sha256').update(JSON.stringify(walk(folder).sort())).digest('hex');
}
const studio=assets(resolve(root,'../studio/dist'));
const verify=(assetsRoot=resources)=>assert.equal(assets(join(assetsRoot,'app/studio')),studio,'Packaged studio files changed');
const run=(bin,args)=>execFileSync(bin,args,{cwd:dist,stdio:'inherit'});
mkdirSync(out,{recursive:true});
verify();
if(process.argv.includes('--manifest')){
  const smoke=JSON.parse(readFileSync(join(out,'desktop/smoke.json'),'utf8'));
  const manifest={
    // The commit built, which is the release's tag when desktop.yml backfills one from another branch.
    revision:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
    platform,arch:process.arch,archive,bytes:statSync(bundle).size,sha256:digest(bundle),
    studio,helper:digest(join(resources,platform==='windows'?'wubl-audio.exe':'wubl-audio')),
    node:process.version,rust:execFileSync('rustc',['--version'],{encoding:'utf8'}).trim(),smoke,
  };
  writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  writeFileSync(bundle+'.sha256',manifest.sha256+'  '+archive+'\n');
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
  console.log(archive,studio);
}
