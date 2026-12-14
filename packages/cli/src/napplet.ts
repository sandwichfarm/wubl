import { spawn, spawnSync } from 'node:child_process';

/**
 * The upstream `napplet` CLI (napplet/napplet, MIT), which wubl drives for
 * everything Nostr: config, signing, Blossom upload and manifest publishing.
 * wubl never reimplements those; it calls napplet with `--json -i` and
 * renders the result in wubl's own words.
 */
export interface NappletCommand { readonly command: string; readonly args: readonly string[]; readonly via: string }

/** The upstream version wubl is built and tested against. */
export const NAPPLET_CLI = '0.17.1';

const parse = (v: string) => v.split('.').map(Number);
export function atLeast(version: string, min: string): boolean {
  const a = parse(version); const b = parse(min);
  for (let i = 0; i < 3; i++) { if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0); }
  return true;
}

function version(cmd: string, args: readonly string[]): string | null {
  const r = spawnSync(cmd, [...args, '--version'], { encoding: 'utf8', timeout: 120_000, env: { ...process.env, NO_COLOR: '1' } });
  const m = /napplet (\d+\.\d+\.\d+)/.exec(`${r.stdout ?? ''}${r.stderr ?? ''}`);
  return r.status === 0 && m ? m[1]! : null;
}

let cached: (NappletCommand & { version: string }) | null = null;

/**
 * Find napplet: `$WUBL_NAPPLET` (a command line), then `napplet` on PATH,
 * then Deno running the pinned JSR package. Returns null if none works.
 */
export function resolveNapplet(): (NappletCommand & { version: string }) | null {
  if (cached) return cached;
  const candidates: NappletCommand[] = [];
  if (process.env.WUBL_NAPPLET) {
    const [command, ...args] = process.env.WUBL_NAPPLET.split(/\s+/).filter(Boolean);
    candidates.push({ command: command!, args, via: '$WUBL_NAPPLET' });
  }
  candidates.push({ command: 'napplet', args: [], via: 'PATH' });
  candidates.push({ command: 'deno', args: ['run', '-A', '--no-config', '--node-modules-dir=none', `jsr:@napplet/cli@${NAPPLET_CLI}/cli`], via: `jsr:@napplet/cli@${NAPPLET_CLI}` });
  for (const c of candidates) {
    const v = version(c.command, c.args);
    if (v && atLeast(v, NAPPLET_CLI)) return (cached = { ...c, version: v });
  }
  return null;
}

export interface RunResult { readonly code: number; readonly stdout: string; readonly stderr: string }

/** Run napplet with captured output (non-interactive, no colour, no banner). */
export function runNapplet(args: readonly string[], opts: { cwd?: string; inherit?: boolean } = {}): Promise<RunResult> {
  const n = resolveNapplet();
  if (!n) return Promise.reject(new Error(`the napplet CLI ${NAPPLET_CLI}+ is needed (curl -fsSL https://napplet.run/install.sh | sh, or install Deno)`));
  return new Promise((resolve, reject) => {
    const p = spawn(n.command, [...n.args, ...args], {
      cwd: opts.cwd, env: { ...process.env, NO_COLOR: '1', CI: process.env.CI ?? '' },
      stdio: opts.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    });
    let stdout = ''; let stderr = '';
    p.stdout?.on('data', (d) => { stdout += d; });
    p.stderr?.on('data', (d) => { stderr += d; });
    p.on('error', reject);
    p.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}
