import { createHash } from 'node:crypto';
import { closeSync, existsSync, fstatSync, openSync, readSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

function digest(file) {
  return file && existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : null;
}

// A bounded runtime fingerprint avoids rereading hundreds of megabytes for every point.
// This samples content and size; it is not a full integrity hash of the runtime binary.
function runtimeSample(file) {
  if (!file || !existsSync(file)) return null;
  const fd=openSync(file,'r');
  try {
    const size=fstatSync(fd).size;
    if (!size) return null;
    const length=Math.min(size,65536), hash=createHash('sha256');
    hash.update(`sample-v1:${size}:`);
    for (const offset of new Set([0,Math.floor((size-length)/2),size-length])) {
      const bytes=Buffer.alloc(length), read=readSync(fd,bytes,0,length,offset);
      if (read!==length) throw Error('Could not read the runtime sample');
      hash.update(`${offset}:`).update(bytes);
    }
    return hash.digest('hex');
  } finally { closeSync(fd); }
}

// Hash names as well as file contents. A fixed-name worker or DSP file can
// change while the web entry point and the helper binary stay the same.
function treeHash(root, skip = '') {
  if (!root || !existsSync(root)) return null;
  const hash = createHash('sha256');
  function visit(folder, prefix) {
    const entries = readdirSync(folder, {withFileTypes:true}).sort((a,b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1);
    for (const entry of entries) {
      const file = join(folder,entry.name), name = prefix + entry.name;
      if (name === skip) continue;
      if (entry.isDirectory()) visit(file, name + '/');
      else if (entry.isFile()) hash.update(name).update('\0').update(digest(file));
      else throw Error('A benchmark build must contain regular files and directories only');
    }
  }
  visit(root,'');
  return hash.digest('hex');
}

function studioHash(root) {
  return root && existsSync(join(root, 'index.html')) ? treeHash(root) : null;
}

function desktopHostHash(resources) {
  if (!resources) return null;
  const app = join(resources, 'app');
  const host = treeHash(app, 'studio');
  if (!host) return null;
  // The host's child processes live beside app/. Keep the historical host
  // digest for older packages that shipped only the separate audio helper.
  const extra = [];
  for (const [bridge, bin] of [['relay.cjs', 'wubl-relay'], ['verification.cjs', 'wubl-verify']]) {
    const name = process.platform === 'win32' ? bin + '.exe' : bin;
    const hash = digest(join(resources, name));
    if (!hash && existsSync(join(app, bridge))) throw Error('Missing packaged helper ' + name);
    if (hash) extra.push([name, hash]);
  }
  return extra.length ? createHash('sha256').update(JSON.stringify([host, ...extra])).digest('hex') : host;
}

export function artifacts(dist = resolve('apps/studio/dist'), dir = process.env.WUBL_BENCH_DIR) {
  const resources = dir && resolve(dir, process.platform === 'darwin' ? 'wubl.app/Contents/Resources' : 'resources');
  const executable = dir && resolve(dir, process.platform === 'darwin' ? 'wubl.app/Contents/MacOS/wubl' : process.platform === 'win32' ? 'wubl.exe' : 'wubl');
  const runtime = dir && (process.platform === 'darwin' ? resolve(dir,'wubl.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework') : executable);
  return {
    hashFormat:'tree-v1',
    executableHash:digest(executable),
    runtimeSampleHash:runtimeSample(runtime),
    runtimeSampleFormat:dir ? 'sample-v1' : null,
    buildHash:studioHash(dist),
    nativeBuildHash:studioHash(resources && join(resources, 'app/studio')),
    desktopHostHash:desktopHostHash(resources),
    helperHash:digest(resources && join(resources, process.platform === 'win32' ? 'wubl-audio.exe' : 'wubl-audio')),
  };
}

export function verifyArtifacts(row, dist, dir) {
  for (const [field, hash] of Object.entries(artifacts(dist,dir))) {
    if (row[field] !== hash) throw Error('Benchmark artifact changed during playback (' + field + ')');
  }
}
