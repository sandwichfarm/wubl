import { execFileSync } from 'node:child_process';
import {
  mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import * as paths from './paths.mjs';
import { installBundle } from './install-bundle.mjs';

const { appBundle, dir, executable, platform, resources } = paths;

function installDestination() {
  if (platform === 'macos') return join('/Applications', basename(appBundle));
  if (platform === 'windows') {
    const appData = process.env.LOCALAPPDATA;
    const localData = appData && isAbsolute(appData) ? appData : join(homedir(), 'AppData', 'Local');
    return join(localData, 'Programs', 'wubl');
  }
  if (platform === 'linux') {
    const dataHome = process.env.XDG_DATA_HOME;
    return join(dataHome && isAbsolute(dataHome) ? dataHome : join(homedir(), '.local', 'share'), 'wubl');
  }
  throw new Error('desktop:install requires macOS, Linux, or Windows.');
}

function publishLauncher(path, create) {
  const parent = dirname(path);
  mkdirSync(parent, { recursive: true });
  const temporary = mkdtempSync(join(parent, '.wubl-install-'));
  try {
    const staged = join(temporary, basename(path));
    create(staged);
    renameSync(staged, path);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function desktopValue(value) {
  return value.replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll('\r', '\\r').replaceAll('\t', '\\t');
}

function desktopArgument(value) {
  // The desktop file parser unescapes its value before parsing the quoted argument.
  const escaped = value.replace(/["`$\\]/g, '\\$&').replaceAll('%', '%%');
  return `"${desktopValue(escaped)}"`;
}

function powershell(script, variables = {}) {
  const setup = "$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8";
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', setup + '\n' + script], {
    encoding: 'utf8',
    env: { ...process.env, ...variables },
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();
}

function installLauncher(destination) {
  const target = join(destination, relative(dir, executable));
  if (platform === 'linux') {
    // Pass the path as an argument so desktop launchers can handle names containing % or =.
    const command = `/bin/sh -c ${desktopArgument('exec "$1"')} wubl ${desktopArgument(target)}`;
    const icon = desktopValue(join(destination, relative(dir, resources), 'app', 'icon.png'));
    const entry = [
      '[Desktop Entry]',
      'Type=Application',
      'Name=wubl',
      `Exec=${command}`,
      `Icon=${icon}`,
      'Categories=AudioVideo;Audio;',
      '',
    ].join('\n');
    publishLauncher(join(dirname(destination), 'applications', 'one.wubl.studio.desktop'), path => {
      writeFileSync(path, entry);
    });
  } else if (platform === 'windows') {
    const programs = powershell("[Environment]::GetFolderPath('Programs', 'DoNotVerify')");
    if (!isAbsolute(programs)) throw new Error('Could not locate the Windows Start menu.');
    publishLauncher(join(programs, 'wubl.lnk'), path => {
      powershell([
        '$shell = New-Object -ComObject WScript.Shell',
        '$shortcut = $shell.CreateShortcut($env:WUBL_SHORTCUT_PATH)',
        '$shortcut.TargetPath = $env:WUBL_SHORTCUT_TARGET',
        '$shortcut.WorkingDirectory = $env:WUBL_SHORTCUT_WORKDIR',
        '$shortcut.Save()',
      ].join('\n'), {
        WUBL_SHORTCUT_PATH: path,
        WUBL_SHORTCUT_TARGET: target,
        WUBL_SHORTCUT_WORKDIR: destination,
      });
    });
  }
}

try {
  const destination = installDestination();
  installBundle(paths, destination, installLauncher);
  console.log(`Installed ${destination}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
