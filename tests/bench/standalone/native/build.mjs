import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { observeMain, observeMixer } from './overlay.mjs';

const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const adapter = fileURLToPath(new URL('.', import.meta.url));
const audio = 'apps/desktop/audio';
const binary = process.platform === 'win32' ? 'wubl-audio.exe' : 'wubl-audio';

function sources(root, relativeDir = '', entries = {}) {
  const dir = join(root, relativeDir);
  for (const name of readdirSync(dir, {withFileTypes:true}).sort((a,b) => a.name < b.name ? -1 : Number(a.name > b.name))) {
    const part = join(relativeDir, name.name);
    if (name.isDirectory()) sources(root, part, entries);
    else {
      assert(name.isFile(), 'Unexpected special source entry ' + part);
      entries[part.split(sep).join('/')] = sha(join(root, part));
    }
  }
  return entries;
}

function copyInputs(root, staged) {
  const manifest = join(audio, 'Cargo.toml');
  const files = [manifest, join(audio, 'Cargo.lock'), join(audio, 'src')];
  if (readFileSync(join(root, manifest), 'utf8').includes('wubl-mixer =')) {
    files.push('rust/mixer/Cargo.toml', 'rust/mixer/src');
  }
  for (const file of files) cpSync(join(root, file), join(staged, file), {recursive:true, force:false, errorOnExist:true});
  return sources(staged);
}

function instrument(staged) {
  const src = join(staged, audio, 'src');
  for (const [file, hook] of [['main.rs',observeMain],['mixer.rs',observeMixer]]) {
    const path = join(src, file);
    writeFileSync(path, hook(readFileSync(path, 'utf8')));
  }
  mkdirSync(join(src, 'mixer'), {recursive:true});
  const probe = join(src, 'mixer', 'consumption.rs');
  copyFileSync(join(adapter, 'consumption.rs'), probe);
  return sources(staged);
}

const command = ['build','--release','--offline','--locked','--bin','wubl-audio','--manifest-path',join(audio,'Cargo.toml')];
const identity = (root, staged) => {
  const original = copyInputs(root, staged);
  const patched = instrument(staged);
  const signature = createHash('sha256').update(JSON.stringify(patched)).digest('hex');
  const get = tool => execFileSync(tool,['-Vv'],{encoding:'utf8'}).trim();
  const flags = Object.entries(process.env)
    .filter(([name]) => /^(RUST|CARGO_(BUILD|PROFILE|ENCODED|TARGET_)|CFLAGS|LDFLAGS|MACOSX_DEPLOYMENT_TARGET|SDKROOT|CC_)/.test(name))
    .sort(([a],[b]) => a < b ? -1 : Number(a > b));
  return {
    original, patched, signature, command, rustc:get('rustc'), cargo:get('cargo'),
    environment:createHash('sha256').update(JSON.stringify(flags)).digest('hex'),
    binary, observer:sha(join(adapter,'consumption.rs')), overlay:sha(join(adapter,'overlay.mjs')),
  };
};

function verified(stage, input) {
  const read = name => JSON.parse(readFileSync(join(stage,name + '.json'),'utf8'));
  const manifest = read('manifest');
  for (const [key, value] of Object.entries(input)) assert.deepEqual(manifest[key], value, 'Native build differs in ' + key);
  assert.equal(sha(join(stage, binary)), manifest.sha256);
  const receipt = read('verified');
  assert.equal(receipt.signature, input.signature);
  assert.equal(receipt.binaryHash, manifest.sha256);
  assert(receipt.opening && receipt.fixture.malformedRejected);
  return manifest;
}

function install(stage, input, reuse) {
  const helper = join(stage,binary);
  if (reuse) {
    assert.match(reuse, /^--reuse=[ABCDI]$/);
    const arm = reuse.slice(-1), source = join(stage,'..',arm);
    const prior = verified(source, input);
    copyFileSync(join(source,binary), helper);
    return {sharedWith:arm, sha256:prior.sha256};
  }
  const target = join(stage,'..','target');
  const env = {...process.env, CARGO_TARGET_DIR:target, WUBL_OBS_SOURCE:input.signature};
  execFileSync('cargo', command, {cwd:join(stage,'source'),env,stdio:'inherit'});
  copyFileSync(join(target,'release',binary),helper);
  return {sha256:sha(helper)};
}

function rebind(root, stage, revision) {
  const temp = mkdtempSync(join(stage, 'inspect-'));
  try {
    const input = identity(root, temp);
    const previous = verified(stage, input);
    const paths = [...Object.keys(input.original), ...readdirSync(adapter).map(name => relative(root, join(adapter, name)))];
    execFileSync('git', ['ls-files','--error-unmatch','--',...paths], {cwd:root});
    execFileSync('git', ['diff','--quiet',revision,'--',...paths], {cwd:root});
    const bound = {...previous, builtRevision:previous.builtRevision ?? previous.revision, revision};
    writeFileSync(join(stage,'manifest.json'), JSON.stringify(bound,null,2) + '\n');
  } finally { rmSync(temp,{recursive:true,force:true}); }
}

function build(root, destination, policy) {
  root = realpathSync(root);
  destination = resolve(destination);
  assert(relative(root, destination).startsWith('..' + sep), 'Use a fresh staging directory outside the source snapshot');
  mkdirSync(destination, {recursive:true});
  const stage = realpathSync(destination);
  assert(relative(root, stage).startsWith('..' + sep));
  const revision = execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
  if (policy === '--rebind') return rebind(root, stage, revision);
  const staged = join(stage, 'source');
  mkdirSync(staged);
  const input = identity(root, staged);
  const built = {...input, revision, ...install(stage, input, policy)};
  writeFileSync(join(stage,'manifest.json'), JSON.stringify(built,null,2) + '\n', {flag:'wx'});
}

assert([4,5].includes(process.argv.length), 'Pass frozen tree, empty native stage and optional --reuse=C or --rebind');
build(process.argv[2], process.argv[3], process.argv[4]);
