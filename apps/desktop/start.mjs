import { spawn } from 'node:child_process';
import { executable } from './paths.mjs';

const child = spawn(executable, [], { stdio:'inherit' });
child.on('error', error => {
  console.error(error.code === 'ENOENT' ? 'Run pnpm desktop:build first.' : error.message);
  process.exitCode = 1;
});
child.on('exit', code => { process.exitCode = code ?? 1; });
