import { copyFileSync, cpSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

function copyCrate(source, dest) {
  mkdirSync(dest, { recursive: true });
  copyFileSync(join(source, 'Cargo.toml'), join(dest, 'Cargo.toml'));
  cpSync(join(source, 'src'), join(dest, 'src'), { recursive: true });
}

// Keep Cargo path dependencies relative to the copied manifest. Older releases
// contain the entire mixer in the helper. Neither tree needs target artifacts.
export function copyAudioSource(audio, destination) {
  const work = join(destination, 'apps/desktop/audio');
  copyCrate(audio, work);
  copyFileSync(join(audio, 'Cargo.lock'), join(work, 'Cargo.lock'));
  const mixer = resolve(audio, '../../../rust/mixer');
  if (existsSync(join(mixer, 'Cargo.toml'))) copyCrate(mixer, join(destination, 'rust/mixer'));
  return work;
}
