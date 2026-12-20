import { execFileSync } from 'node:child_process';
import { accessSync, constants, lstatSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { appBundle, executable, platform } from './paths.mjs';

function install() {
  if (platform !== 'macos') throw new Error('desktop:install requires macOS.');
  try {
    accessSync(executable, constants.X_OK);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw new Error(`Build not found at ${appBundle}. Run pnpm desktop:build first.`);
  }

  const bundleName = basename(appBundle);
  const destination = join('/Applications', bundleName);
  const staging = '/Applications/.wubl-install.noindex';
  const stagedApp = join(staging, bundleName);
  const previousApp = join(staging, 'previous.app');

  // An exclusive staging directory also keeps two installs from replacing the app at once.
  mkdirSync(staging, { mode: 0o700 });
  let keepBackup = false;
  try {
    execFileSync('/usr/bin/ditto', [appBundle, stagedApp], { stdio: 'inherit' });
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', stagedApp], { stdio: 'inherit' });

    const previous = lstatSync(destination, { throwIfNoEntry: false });
    if (previous && !previous.isDirectory()) throw new Error(`Expected an app bundle at ${destination}.`);
    if (previous) renameSync(destination, previousApp);
    try {
      renameSync(stagedApp, destination);
    } catch (error) {
      if (previous) {
        keepBackup = true;
        renameSync(previousApp, destination);
        keepBackup = false;
      }
      throw error;
    }
  } finally {
    if (!keepBackup) rmSync(staging, { recursive: true, force: true });
  }
  console.log(`Installed ${destination}`);
}

try {
  install();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
