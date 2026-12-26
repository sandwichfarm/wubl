import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { renderReport, runConformance, upstreamCli } from '@wubl/conformance';
import { WUBL_DOMAINS, WUBL_NAPS, LINKS } from '@wubl/sdk';
import { bad, banner, c, credit, field, info, ok, section, setColor, warn } from '@wubl/sdk/term';
import { buildModule, writeModule } from './build.ts';
import { deploy } from './deploy.ts';
import { deployFlow } from './flow-deploy.ts';
import { make, type MakeArgs } from './make.ts';
import { NAPPLET_CLI, resolveNapplet } from './napplet.ts';
import { scaffold } from './new.ts';
import { findRepo, resolveModule } from './project.ts';
import { installSkills, renderSkills } from './skills.ts';

/** This package's version, read when first needed (so importing the module works where `import.meta.url` is not a file). */
let version: string | undefined;
const VERSION = (): string => {
  try { version ??= (JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../package.json'), 'utf8')) as { version: string }).version; }
  catch { version = 'unknown'; }
  return version;
};

const cmd = (name: string, args: string, what: string) => `   ${c.orange(name.padEnd(8))} ${c.blue(args.padEnd(22))} ${c.text(what)}`;

export const HELP = () => `${banner('modules', VERSION())}
 ${c.text('Make instruments and effects for wubl, the music workstation.')}

 ${c.muted('MAKE')}
${cmd('new', '<id> [--effect]', 'start a module from the wubl template')}
${cmd('make', '"<idea>" [--effect]', 'generate one with a napplet CVM')}
${cmd('build', '[id|dir]', 'bundle it into one HTML file')}

 ${c.muted('SHIP')}
${cmd('check', '[id|dir]', 'check a module or a FLOW file with --flow')}
${cmd('deploy', '[id|dir] [--dry-run]', 'prepare or publish a #wubl module')}

 ${c.muted('TOOLS')}
${cmd('skills', '[add] [-g]', 'agent skills for module authors')}
${cmd('doctor', '', 'check the toolchain')}
${cmd('about', '', 'what wubl wraps, and credits')}

 ${c.muted('Run wubl <command> --help for its options.')}
${credit('napplet CLI ' + NAPPLET_CLI)}
`;

const COMMAND_HELP: Record<string, () => string> = {
  new: () => `${banner('new')}\n ${c.text('wubl new')} ${c.blue('<id>')} ${c.muted('[--effect]')}\n\n ${c.text('Copies the device template into devices/<id>, names it, and sets its role.')}\n ${c.text('Then: edit src/device.ts, run')} ${c.orange('pnpm install')}${c.text(', and')} ${c.orange('wubl check <id>')}${c.text('.')}\n`,
  make: () => `${banner('make')}\n ${c.text('wubl make')} ${c.blue('"<idea>"')} ${c.muted('[--effect] [--id <id>] [--out <dir>] [--cvm <cvm.json>] [--key-file <path>] [--max <sats>] [--print]')}\n\n ${c.text('Sends your idea, wrapped in the wubl device contract, to a napplet CVM (napplet/cvm).')}\n ${c.text('The CVM writes, builds and verifies the module; wubl fetches it, checks its hash, and')}\n ${c.text('runs wubl conformance on it.')} ${c.muted('The account must already be funded. --print shows the framed idea and sends nothing.')}\n`,
  build: () => `${banner('build')}\n ${c.text('wubl build')} ${c.blue('[id|dir]')}\n\n ${c.text('Builds a historical Napplet module from src/main.ts into dist/device.html.')}\n`,
  check: () => `${banner('check')}
 ${c.text('wubl check --flow')} ${c.blue('<file.html|file.wasm>')} ${c.muted('[--json] [--budget <ms>]')}
 ${c.text('Checks a standalone FLOW file in headless Chromium with the same isolation as Studio.')}

 ${c.text('wubl check')} ${c.blue('[id|dir|file.html]')} ${c.muted('[--json] [--no-upstream] [--budget <ms>] [--no-build]')}
 ${c.text('Builds a historical module and checks NAP-FLOW and upstream napplet-conformance.')}
`,
  deploy: () => `${banner('deploy')}
 ${c.text('wubl deploy --flow')} ${c.blue('<file.html|file.wasm>')} ${c.muted('--server <https://…> --relay <wss://…> [--json]')}
 ${c.text('Use --dry-run to check a restricted HTML document or Wasm file and print a template.')}
 ${c.text('Review and sign manifests[0].template externally. Stage the exact file at <server>/<sha256>.')}
 ${c.text('Repeat with --signed <event.json> to verify the bytes and publish. Add --dry-run to verify the signature offline.')}

 ${c.text('wubl deploy')} ${c.blue('[id|dir]')} ${c.muted('[--dry-run] [--json] [--relay <url>]… [--server <url>]… [-- <napplet deploy flags>]')}
 ${c.text('Builds a historical Napplet module and verifies the')} ${c.orange('#wubl')} ${c.text('topic and Web binding.')}
`,
  skills: () => `${banner('skills')}${renderSkills()}\n`,
};

function flagValues(argv: string[], name: string): string[] {
  const out: string[] = [];
  argv.forEach((a, i) => { if (a === name && argv[i + 1]) out.push(argv[i + 1]!); });
  return out;
}
const flag = (argv: string[], name: string) => flagValues(argv, name)[0];
const positional = (argv: string[], valued: string[]) => argv.filter((a, i) => !a.startsWith('-') && !valued.includes(argv[i - 1] ?? ''));

function about(): string {
  const n = resolveNapplet();
  const L: string[] = [];
  L.push(field('standalone', c.text('FLOW · window.flow HTML and Wasm · wubl.audio/1'), 14));
  L.push(field('historical', c.text('NAP-FLOW and older Napplet modules'), 14));
  L.push(section('wraps'));
  L.push(field('cli', `${c.text('napplet')} ${c.muted(`(${n ? `${n.version} via ${n.via}` : 'not found'}) · config, signing, Blossom, publishing`)}`, 14));
  L.push(field('conformance', `${c.text('@napplet/conformance-cli')} ${c.muted('· NIP-5D boot and sandbox checks')}`, 14));
  L.push(field('sdk', c.text('@wubl/sdk · window.napplet.flow + @napplet/nap/{theme,resource}/sdk'), 14));
  L.push(field('shim', c.text('@wubl/shim · pinned FLOW, theme and resource bindings + private port'), 14));
  L.push(field('skills', `${c.text('napplet/web')} ${c.muted('· napplet-icon, with wubl’s own on top')}`, 14));
  L.push(field('cvm', `${c.text('napplet/cvm')} ${c.muted('· generation over ContextVM')}`, 14));
  L.push(section('historical SDK domains · the studio grants only flow'));
  for (const d of WUBL_DOMAINS) L.push(field(WUBL_NAPS[d].nap, `${c.text(WUBL_NAPS[d].source)} ${c.muted(WUBL_NAPS[d].stage)}`, 14));
  L.push(section('credits'));
  L.push(` ${c.text('napplet, NIP-5D and the NAPs:')} ${c.muted(LINKS.napplet + ' · ' + LINKS.naps)} ${c.muted('(MIT)')}`);
  L.push(` ${c.text('wubl:')} ${c.muted(LINKS.repo)}`);
  L.push('');
  return L.join('\n');
}

async function doctor(): Promise<number> {
  let fails = 0;
  const line = (good: boolean, what: string, detail: string, soft = false) => {
    if (!good && !soft) fails++;
    console.log(good ? ok(`${c.text(what)} ${c.muted(detail)}`) : soft ? warn(`${c.text(what)} ${c.muted(detail)}`) : bad(`${c.text(what)} ${c.muted(detail)}`));
  };
  const major = Number(process.versions.node.split('.')[0]);
  line(major >= 24, 'node', `${process.versions.node}${major >= 24 ? '' : ' (24+ runs TypeScript directly)'}`);
  const repo = findRepo();
  line(!!repo, 'wubl repo', repo ? repo.replace(homedir(), '~') : 'not inside one; new and make write to devices/ there', true);
  const n = resolveNapplet();
  line(!!n, 'napplet cli', n ? `${n.version} via ${n.via}` : `${NAPPLET_CLI}+ needed for deploy: curl -fsSL https://napplet.run/install.sh | sh`, true);
  let upstream = '';
  try { upstream = (JSON.parse(readFileSync(join(dirname(upstreamCli()), '../package.json'), 'utf8')) as { version: string }).version; } catch { /* missing */ }
  line(!!upstream, 'napplet-conformance', upstream ? `@napplet/conformance-cli ${upstream}` : 'missing: pnpm install');
  let browser = '';
  try { const { chromium } = await import('playwright'); browser = existsSync(chromium.executablePath()) ? chromium.executablePath() : ''; } catch { /* missing */ }
  line(!!browser, 'chromium', browser ? 'headless, for wubl check' : 'missing: npx playwright install chromium');
  console.log('');
  return fails ? 1 : 0;
}

async function check(argv: string[]): Promise<number> {
  const target = positional(argv, ['--budget'])[0];
  let path: string | null = null;
  if (target && /\.(?:html|wasm)$/i.test(target) && existsSync(target)) path = target;
  else {
    const dir = resolveModule(target) ?? (target && existsSync(join(target, 'dist/device.html')) ? target : null) ?? (!target && existsSync('dist/device.html') ? '.' : null);
    if (!dir || argv.includes('--flow')) { console.error(bad(c.text(`no module at ${target ?? '.'}`))); return 2; }
    if (!argv.includes('--no-build') && existsSync(join(dir, 'src/main.ts'))) writeModule(dir, await buildModule(dir, { historical: true }));
    path = join(dir, 'dist/device.html');
  }
  const budget = flag(argv, '--budget');
  const report = await runConformance(path, { protocol: argv.includes('--flow') ? 'flow' : 'napplet', upstream: !argv.includes('--no-upstream'), budgetMs: budget ? Number(budget) : undefined });
  console.log(argv.includes('--json') ? JSON.stringify(report, null, 2) : renderReport({ ...report, artifact: { ...report.artifact, path: relative(process.cwd(), report.artifact.path) } }));
  return report.ok ? 0 : 1;
}

async function publish(argv: string[], passthrough: string[]) {
  const values = ['--relay', '--server', '--signed'];
  const files = positional(argv, values);
  const target = files[0];
  const options = { dryRun: argv.includes('--dry-run'), relays: flagValues(argv, '--relay'), servers: flagValues(argv, '--server') };
  if (argv.includes('--flow')) {
    const flags = new Set([...values, '--json', '--dry-run', '--flow']);
    if (passthrough.length || argv.some(arg => arg.startsWith('-') && !flags.has(arg))) throw new Error('Unsupported FLOW deployment option');
    if (!target || files.length !== 1) throw new Error('Provide exactly one --flow file');
    const report = await deployFlow({ ...options, file: target, signed: flag(argv, '--signed') });
    console.log(JSON.stringify(report, null, 2));
    return 0;
  }
  if (argv.includes('--signed')) throw new Error('--signed requires --flow');
  const dir = resolveModule(target) ?? (target && existsSync(join(target, 'dist/device.html')) ? target : null);
  if (!dir) throw new Error(`no module at ${target ?? '.'}`);
  return deploy({ ...options, dir, json: argv.includes('--json'), passthrough });
}

export async function main(argv: string[]): Promise<number> {
  if (argv.includes('--no-color')) { setColor(false); argv = argv.filter((a) => a !== '--no-color'); }
  const sep = argv.indexOf('--');
  const own = sep < 0 ? argv : argv.slice(0, sep);
  const passthrough = sep < 0 ? [] : argv.slice(sep + 1);
  const [command, ...rest] = own;
  const json = rest.includes('--json');
  try {
    if (!command || command === 'help' || command === '--help' || command === '-h') { console.log(HELP()); return 0; }
    if (command === '--version' || command === '-v' || command === 'version') { console.log(`wubl ${VERSION()} (napplet ${resolveNapplet()?.version ?? 'not found'})`); return 0; }
    if (rest.includes('--help') || rest.includes('-h')) { console.log((COMMAND_HELP[command] ?? HELP)()); return 0; }
    if (!json) console.log(banner(command, VERSION()));
    switch (command) {
      case 'about': console.log(about()); return 0;
      case 'doctor': return await doctor();
      case 'skills':
        if (rest[0] === 'add') return await installSkills(rest.includes('-g'), rest.includes('--dry-run'));
        console.log(renderSkills()); return 0;
      case 'new': {
        const id = positional(rest, [])[0];
        const repo = findRepo();
        if (!id) throw new Error('name it: wubl new <id>');
        if (!repo) throw new Error('wubl new works inside the wubl repo (modules live in devices/)');
        const dir = scaffold(repo, id, rest.includes('--effect') ? 'effect' : 'instrument');
        console.log(ok(`${c.text('created')} ${c.orange(relative(process.cwd(), dir))}`));
        console.log(info(`${c.text('next:')} ${c.orange('pnpm install')} ${c.muted('·')} ${c.text('edit')} ${c.blue(relative(process.cwd(), join(dir, 'src/device.ts')))} ${c.muted('·')} ${c.orange(`wubl check ${id}`)}`));
        return 0;
      }
      case 'build': {
        const dir = resolveModule(positional(rest, [])[0]);
        if (!dir) throw new Error('no module here (a module has package.json and src/main.ts)');
        const built = await buildModule(dir, { historical: true });
        const files = [writeModule(dir, built)];
        console.log(ok(`${c.bold(c.text(built.title))} ${c.muted(built.role)}  ${c.text(`${(built.html.length / 1024).toFixed(1)} KiB`)} ${c.muted('sha256 ' + built.hash.slice(0, 12) + '…')}`));
        for (const f of files) console.log(field('wrote', c.text(relative(process.cwd(), f))));
        console.log('');
        return 0;
      }
      case 'check': return await check(rest);
      case 'deploy': return await publish(rest, passthrough);
      case 'make': {
        const idea = positional(rest, ['--id', '--out', '--cvm', '--key-file', '--max'])[0];
        if (!idea) throw new Error('describe it: wubl make "a detuned supersaw pad with slow attack"');
        const max = flag(rest, '--max');
        const a: MakeArgs = { idea, role: rest.includes('--effect') ? 'effect' : 'instrument', id: flag(rest, '--id'), out: flag(rest, '--out'), cvm: flag(rest, '--cvm'), keyFile: flag(rest, '--key-file'), max: max ? Number(max) : undefined, print: rest.includes('--print') };
        return await make(a);
      }
      default:
        console.error(bad(`${c.text('unknown command')} ${c.orange(command)}`));
        console.log(HELP());
        return 2;
    }
  } catch (e) {
    console.error(bad(c.text(e instanceof Error ? e.message : String(e))));
    return 1;
  }
}
