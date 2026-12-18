import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('.',import.meta.url));
export const platform = {win32:'windows',linux:'linux',darwin:'macos'}[process.platform];
export const name = 'wubl-' + process.platform + '-' + process.arch;
export const unpacked = join(root,'dist','verified bundle');
export const dir = process.argv.includes('--unpacked') ? join(unpacked,name) : join(root,'dist',name);
export const executable = join(dir,process.platform === 'darwin' ? 'wubl.app/Contents/MacOS/wubl' : process.platform === 'win32' ? 'wubl.exe' : 'wubl');
export const resources = join(dir,process.platform === 'darwin' ? 'wubl.app/Contents/Resources' : 'resources');
export const archive = 'wubl-' + platform + '-' + process.arch + (platform === 'linux' ? '.tar.gz' : '.zip');
