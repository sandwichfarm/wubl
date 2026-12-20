import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

function digest(file) {
  return file && existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : null;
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

export function artifacts(dist = resolve('apps/studio/dist'), dir = process.env.WUBL_BENCH_DIR) {
  const resources = dir && resolve(dir, process.platform === 'darwin' ? 'wubl.app/Contents/Resources' : 'resources');
  return {
    hashFormat:'tree-v1',
    buildHash:studioHash(dist),
    nativeBuildHash:studioHash(resources && join(resources, 'app/studio')),
    desktopHostHash:treeHash(resources && join(resources,'app'), 'studio'),
    helperHash:digest(resources && join(resources, process.platform === 'win32' ? 'wubl-audio.exe' : 'wubl-audio')),
  };
}

export function verifyArtifacts(row, dist, dir) {
  for (const [field, hash] of Object.entries(artifacts(dist,dir))) {
    if (row[field] !== hash) throw Error('Benchmark artifact changed during playback (' + field + ')');
  }
}
