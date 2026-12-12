import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('.',import.meta.url));
export const platform = {win32:'windows',linux:'linux',darwin:'macos'}[process.platform];
export const name = 'Wubl-' + process.platform + '-' + process.arch;
export const unpacked = join(root,'dist','verified bundle');
export const dir = process.argv.includes('--unpacked') ? join(unpacked,name) : join(root,'dist',name);
export const executable = join(dir,process.platform === 'darwin' ? 'Wubl.app/Contents/MacOS/Wubl' : process.platform === 'win32' ? 'Wubl.exe' : 'Wubl');
export const resources = join(dir,process.platform === 'darwin' ? 'Wubl.app/Contents/Resources' : 'resources');
export const archive = 'wubl-' + platform + '-' + process.arch + (platform === 'linux' ? '.tar.gz' : '.zip');
