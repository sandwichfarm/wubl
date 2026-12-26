import { spawn } from 'node:child_process';
import { closeSync, openSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { repo } from './manifest.mjs';

export const rawLimit = 2 * 1024 ** 3;
export const maxLog = 4 * 1024 ** 2;

export function size(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, {recursive:true, withFileTypes:true})) {
    if (!entry.isFile()) continue;
    total += statSync(join(entry.parentPath, entry.name), {throwIfNoEntry:false})?.size ?? 0;
  }
  return total;
}

function stop(child, signal) {
  if (process.platform === 'win32') return child.kill(signal);
  try { process.kill(-child.pid, signal); }
  catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

// A detached POSIX group lets us stop the test process and the children
// it launched, while leaving any other running Studio instances alone.
export function runChild({ args, env, dir, signal, deadline, started, remaining }) {
  if (deadline - Date.now() <= 1500) return { code:null, stopped:'deadline' };
  if (signal.aborted) return { code:null, stopped:'operator interruption' };
  const log = join(dir, 'operator.log');
  const fd = openSync(log, 'wx', 0o600);
  let child;
  try {
    child = spawn(process.execPath, args, {
      cwd:repo, env, detached:process.platform !== 'win32', stdio:['ignore', fd, fd],
    });
  } finally { closeSync(fd); }
  return new Promise((resolve, reject) => {
    let stopping, killTimer;
    const finish = result => {
      clearTimeout(limitTimer);
      clearTimeout(killTimer);
      clearInterval(monitor);
      signal.removeEventListener('abort', abort);
      resolve({ ...result, stopped:stopping ?? null });
    };
    function request(reason) {
      if (stopping || !child.pid) return;
      stopping = reason;
      stop(child, 'SIGTERM');
      killTimer = setTimeout(() => stop(child, 'SIGKILL'), 1200);
    }
    const abort = () => request('operator interruption');
    const limitTimer = setTimeout(() => request('deadline'), Math.max(0, deadline-Date.now()-1500));
    const monitor = setInterval(() => {
      if (Date.now() >= deadline-1500) request('deadline');
      if (statSync(log).size >= maxLog) request('log limit');
      if (size(dir) >= remaining) request('storage limit');
    }, 3000);
    signal.addEventListener('abort', abort, {once:true});
    child.once('error', error => finish({ code:null, error:error.message }));
    child.once('close', (code, term) => finish({ code, signal:term }));
    try {
      if (child.pid) started(child.pid);
      if (signal.aborted) abort();
    } catch (error) {
      request('journal error');
      reject(error);
    }
  });
}
