import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { banner, c, credit } from '@wubl/sdk/term';
import { renderReport } from './report.ts';
import { runConformance } from './run.ts';

const HELP = `${banner('conformance')}
 ${c.text('Is this file a wubl module? Checks a built module in headless Chromium.')}

 ${c.muted('USAGE')}   wubl-conformance ${c.blue('<module.html | module.wasm | dir>')} ${c.muted('[options]')}

   ${c.blue('--flow')}            check standalone FLOW HTML or Wasm
   ${c.blue('--json')}            machine-readable report
   ${c.blue('--no-upstream')}     skip the upstream napplet-conformance pass
   ${c.blue('--budget')} ${c.muted('<ms>')}     render budget per 512-frame block (default 1.5)

 ${c.muted('Exit: 0 conformant · 1 not conformant · 2 usage or runtime error')}
${credit('@napplet/conformance-cli')}
`;

/** Find the artifact: a file, or dir/dist/device.html, dir/dist/index.html, dir/index.html. */
export function resolveArtifact(target: string): string | null {
  if (existsSync(target) && statSync(target).isFile()) return target;
  for (const f of ['dist/device.html', 'dist/index.html', 'device.html', 'index.html']) if (existsSync(join(target, f))) return join(target, f);
  return null;
}

export async function main(argv: string[]): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) { console.log(HELP); return 0; }
  const json = argv.includes('--json');
  const b = argv.indexOf('--budget');
  const budgetMs = b >= 0 ? Number(argv[b + 1]) : undefined;
  const target = argv.find((a, i) => !a.startsWith('-') && argv[i - 1] !== '--budget') ?? '.';
  const path = resolveArtifact(target);
  if (!path) { console.error(`${c.pink('✗')} no built module at ${target} ${c.muted('(looked for dist/device.html, dist/index.html, index.html)')}`); return 2; }
  if (!json) console.log(banner('conformance'));
  try {
    const report = await runConformance(path, { protocol: argv.includes('--flow') ? 'flow' : 'napplet', upstream: !argv.includes('--no-upstream'), budgetMs });
    console.log(json ? JSON.stringify(report, null, 2) : renderReport(report));
    return report.ok ? 0 : 1;
  } catch (e) {
    console.error(`${c.pink('✗')} ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
}
