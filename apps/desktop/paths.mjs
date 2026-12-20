import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('.',import.meta.url));
export const platform = {win32:'windows',linux:'linux',darwin:'macos'}[process.platform];
export const name = 'wubl-' + process.platform + '-' + process.arch;
const legacyDist = join(root,'dist');
export const dist = platform === 'macos' ? join(legacyDist,'bundles.noindex') : legacyDist;
export const unpacked = join(dist,'verified bundle');
const bundleDir = process.argv.includes('--unpacked') ? join('verified bundle',name) : name;
const current = join(dist,bundleDir);
const legacy = join(legacyDist,bundleDir);
export const dir = platform === 'macos' && !existsSync(current) && existsSync(legacy) ? legacy : current;
export const appBundle = join(dir,'wubl.app');
export const executable = platform === 'macos' ? join(appBundle,'Contents/MacOS/wubl') : join(dir,platform === 'windows' ? 'wubl.exe' : 'wubl');
export const resources = platform === 'macos' ? join(appBundle,'Contents/Resources') : join(dir,'resources');
export const archive = 'wubl-' + platform + '-' + process.arch + (platform === 'linux' ? '.tar.gz' : '.zip');
