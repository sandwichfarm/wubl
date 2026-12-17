import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import { cpSync, copyFileSync, mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const root = fileURLToPath(new URL('.',import.meta.url));
const staging = mkdtempSync(join(tmpdir(),'wubl-stage-'));
const out = join(root,'dist');
const binary = process.platform === 'win32' ? 'wubl-audio.exe' : 'wubl-audio';
const {version,main,devDependencies} = JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
try {
  mkdirSync(out,{recursive:true});
  writeFileSync(join(staging,'package.json'),JSON.stringify({name:'wubl',version,main}));
  for (const name of [main,'preload.cjs','server.cjs','bridge.cjs','mcp.cjs','chatgpt.cjs','keystore.cjs'])
    copyFileSync(join(root,name),join(staging,name));
  cpSync(resolve(root,'../studio/dist'),join(staging,'studio'),{recursive:true});
  const [dir] = await packager({
    name:'Wubl',dir:staging,out,overwrite:true,prune:false,asar:false,
    electronVersion:devDependencies.electron,appBundleId:'one.wubl.studio',osxSign:false,
    extraResource:[join(root,'audio','target','release',binary)],
    extendInfo:{ NSMicrophoneUsageDescription:'Use microphone input to record takes and for live sidechains when you arm input.' },
  });
  if (process.platform === 'darwin') {
    const bundle = join(dir,'Wubl.app');
    execFileSync('codesign',['--force','--deep','--sign','-',bundle],{stdio:'inherit'});
    execFileSync('codesign',['--verify','--deep','--strict',bundle],{stdio:'inherit'});
  }
  console.log(dir);
} finally { rmSync(staging,{recursive:true,force:true}); }
