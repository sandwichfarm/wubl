import { execFileSync } from 'node:child_process';
import { accessSync, constants, cpSync, lstatSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { checkNativeBinaries } from './native.mjs';

export function installBundle(paths, destination, installLauncher) {
  const { platform, appBundle, dir, executable, resources } = paths;
  const source = platform === 'macos' ? appBundle : dir;
  try {
    accessSync(executable, constants.X_OK);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw new Error(`Build not found at ${source}. Run pnpm desktop:build first.`);
  }

  const parent = dirname(destination);
  mkdirSync(parent, { recursive: true });
  const staging = join(parent, '.wubl-install.noindex');
  const stagedApp = join(staging, basename(destination));
  const previousApp = join(staging, 'previous');

  // An exclusive staging directory also keeps two installs from replacing the app at once.
  mkdirSync(staging, { mode: 0o700 });
  let keepBackup = false;
  try {
    if (platform === 'macos') {
      execFileSync('/usr/bin/ditto', [source, stagedApp], { stdio: 'inherit' });
      execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', stagedApp], { stdio: 'inherit' });
    } else {
      cpSync(source, stagedApp, { recursive: true, verbatimSymlinks: true });
    }

    // Check the staged copy before moving an older, possibly pre-Rust installation.
    checkNativeBinaries(join(stagedApp, relative(source, resources)));
    const previous = lstatSync(destination, { throwIfNoEntry: false });
    if (previous) {
      if (!previous.isDirectory()) throw new Error(`Expected an app directory at ${destination}.`);
      accessSync(join(destination, relative(source, executable)), constants.X_OK);
      renameSync(destination, previousApp);
    }
    let installed = false;
    try {
      renameSync(stagedApp, destination);
      installed = true;
      installLauncher(destination);
    } catch (error) {
      keepBackup = Boolean(previous);
      if (installed) renameSync(destination, stagedApp);
      if (previous) {
        renameSync(previousApp, destination);
        keepBackup = false;
      }
      throw error;
    }
  } finally {
    if (!keepBackup) rmSync(staging, { recursive: true, force: true });
  }
}
