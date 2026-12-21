// Build a measurement-only clone of an already packaged macOS application.
// The original binary, helper sources and production dependency graph stay intact.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

assert.equal(process.platform,'darwin');
const [audio, packaged, destination] = process.argv.slice(2).map(p=>resolve(p));
assert.ok(audio && packaged && destination, 'Supply audio source, packaged app directory and a new output directory');
const run=(bin,args,env={})=>execFileSync(bin,args,{stdio:'inherit',env:{...process.env,...env}});
const work=join(destination,'audio');
const app=join(destination,'wubl.app');
function change(path, before, after) {
  const full=join(work,path), source=readFileSync(full,'utf8');
  assert.equal(source.split(before).length,2,'Unexpected '+path+' in input tree');
  writeFileSync(full,source.replace(before,after));
}

mkdirSync(destination);
mkdirSync(work);
cpSync(join(audio,'src'),join(work,'src'),{recursive:true});
for(const f of ['Cargo.toml','Cargo.lock'])copyFileSync(join(audio,f),join(work,f));
copyFileSync(new URL('./callback-cpu.rs',import.meta.url),join(work,'src/callback_cpu.rs'));
change('Cargo.toml','[dependencies]','[dependencies]\nlibc = "0.2"');
change('Cargo.lock',' "crossbeam-queue",\n "midir",',' "crossbeam-queue",\n "libc",\n "midir",');
change('src/main.rs','fn main() {','mod callback_cpu;\nfn main() {\n    callback_cpu::install();');
change('src/mixer.rs','        start: Instant,\n    ) {',
  '        start: Instant,\n    ) {\n        let cpu_begin = crate::callback_cpu::thread_ns();');
change('src/mixer.rs','        r.observe_callback(start.elapsed(), out.len() / channels, rate);',
  `        let elapsed = start.elapsed();
        r.observe_callback(elapsed, out.len() / channels, rate);
        crate::callback_cpu::record(r.frame, r.callbacks, elapsed, cpu_begin, r.over_budget_callbacks);`);
const target=join(destination,'target');
run('cargo',['build','--release','--offline','--locked','--manifest-path',join(work,'Cargo.toml')],{CARGO_TARGET_DIR:target});
run('cp',['-cR',join(packaged,'wubl.app'),app]);
copyFileSync(join(target,'release/wubl-audio'),join(app,'Contents/Resources/wubl-audio'));
run('codesign',['--force','--deep','--sign','-',app]);
run('codesign',['--verify','--deep','--strict',app]);
console.log('Simulated test helper packaged at',destination);
