import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseDocument, YAMLSeq } from 'yaml';
import { LINKS, WUBL_TOPIC } from '@wubl/sdk';
import { c, field, info, ok, bad, section, warn } from '@wubl/sdk/term';
import { buildModule, readMeta, writeModule } from './build.ts';
import { runNapplet } from './napplet.ts';

export interface DeployOptions {
  readonly dir: string;
  readonly dryRun: boolean;
  /** Flags passed through to `napplet deploy` (signer, relays, servers …). */
  readonly passthrough: readonly string[];
  readonly relays: readonly string[];
  readonly servers: readonly string[];
  readonly json: boolean;
}

/** Where `wubl deploy` stages the one file it publishes (gitignored). */
export const PUBLISH_DIR = '.napplet/publish';

export interface Tagged { readonly kind?: number; readonly tags: readonly (readonly string[])[] }

/** Every topic must be lowercase without '#', as upstream normalizes them. */
export function withWublTopic(topics: readonly string[] | undefined, role: string): string[] {
  const out = [...(topics ?? [])];
  for (const t of [WUBL_TOPIC, `${WUBL_TOPIC}-${role}`]) if (!out.includes(t)) out.push(t);
  return out;
}

/** What a NIP-5D shell or client shows for the module when the author gave nothing better. */
export function defaultDescription(meta: { title: string; role: string }): string {
  return `${meta.title}: ${meta.role === 'effect' ? 'an effect' : 'an instrument'} for wubl, the music workstation. Load it in wubl: ${LINKS.home}`;
}

/**
 * Make sure `.napplet/config.yaml` exists and its topics include `wubl` (and
 * `wubl-<role>`), keeping the author's own topics, comments and order.
 * Returns the topics added.
 */
export function ensureConfig(dir: string, meta: { title: string; role: string }, relays: readonly string[], servers: readonly string[]): { path: string; created: boolean; added: string[] } {
  const path = join(dir, '.napplet/config.yaml');
  let created = false;
  if (!existsSync(path)) {
    if (!relays.length || !servers.length) {
      throw new Error(`no ${relative(process.cwd(), path) || path} yet: pass --relay <wss://…> and --server <https://…> once to create it`);
    }
    mkdirSync(join(dir, '.napplet'), { recursive: true });
    writeFileSync(path, [
      '# napplet deploy settings for this wubl module (written by `wubl deploy`).',
      '# wubl keeps the `wubl` topic in metadata.topics so wubl shells can find the module',
      '# and other NIP-5D shells can skip it.',
      'version: 1', `sourceDir: ${PUBLISH_DIR}`, 'defaultTarget: root',
      'relays:', ...relays.map((r) => `  - ${r}`),
      'blossomServers:', ...servers.map((s) => `  - ${s}`),
      'metadata:', `  title: ${JSON.stringify(meta.title)}`, '  topics: []', '',
    ].join('\n'));
    created = true;
  }
  const doc = parseDocument(readFileSync(path, 'utf8'));
  const current = (doc.getIn(['metadata', 'topics']) as YAMLSeq<unknown> | undefined)?.toJSON?.() as string[] | undefined;
  const normalized = current?.map((t) => String(t).trim().replace(/^#/, '').toLowerCase());
  const next = withWublTopic(normalized, meta.role);
  const added = next.filter((t) => !normalized?.includes(t));
  if (added.length || normalized?.some((t, i) => t !== current?.[i])) doc.setIn(['metadata', 'topics'], next);
  const describe = !doc.getIn(['metadata', 'description']);
  if (describe) doc.setIn(['metadata', 'description'], defaultDescription(meta));
  if (added.length || describe || normalized?.some((t, i) => t !== current?.[i])) writeFileSync(path, doc.toString());
  return { path, created, added };
}

interface DeployReport {
  plan?: { items?: { target?: string }[] };
  manifests?: { item?: { target?: string; kind?: number }; artifactHash?: string; signedEvent?: Tagged & { id?: string; pubkey?: string }; template?: Tagged }[];
  relays?: string[];
  blossomServers?: string[];
  dryRun?: boolean;
  deploy?: unknown;
}

/** Each manifest's tags, signed if available. */
export function manifestTags(report: DeployReport): { target: string; tags: readonly (readonly string[])[] }[] {
  return (report.manifests ?? []).map((m) => ({ target: m.item?.target ?? 'root', tags: m.signedEvent?.tags ?? m.template?.tags ?? [] }));
}

/** Targets whose manifest lacks `["t","wubl"]`. Must be empty. */
export function untagged(report: DeployReport): string[] {
  return manifestTags(report).filter((m) => !m.tags.some((t) => t[0] === 't' && t[1] === WUBL_TOPIC)).map((m) => m.target);
}

function historicalBinding(report: DeployReport): boolean {
  return !!report.manifests?.length && report.manifests.every(({ item, template, signedEvent }) => {
    const kind = item?.kind ?? signedEvent?.kind ?? template?.kind;
    if (kind !== 5129 && kind !== 15129 && kind !== 35129) return false;
    return [template, signedEvent].every(event => {
      if (!event) return true;
      if (event.kind !== undefined && event.kind !== kind) return false;
      if (event.tags.some(tag => tag[0] === 'flow')) return false;
      if (!event.tags.some(tag => tag[0] === 't' && tag[1] === WUBL_TOPIC)) return false;
      const selectors = event.tags.filter(tag => tag[0] === 'T');
      return selectors.length === 0 || (selectors.length === 1 && selectors[0]!.length === 2 && selectors[0]![1] === 'napplet');
    });
  });
}

async function preflight(args: string[], dir: string): Promise<number> {
  const pre = await runNapplet([...args, '--dry-run'], { cwd: dir });
  let report: DeployReport | null = null;
  try { report = JSON.parse(pre.stdout) as DeployReport; } catch { /* reported below */ }
  if (!report || pre.code !== 0) {
    console.error(bad(c.text('napplet deploy --dry-run failed')));
    console.error(c.muted((pre.stderr || pre.stdout).trim()));
    return pre.code || 1;
  }
  if (!historicalBinding(report) || untagged(report).length) {
    console.error(bad(c.text('refusing to publish without a Napplet Web manifest and #wubl topic')));
    return 1;
  }
  return 0;
}

export async function deploy(o: DeployOptions): Promise<number> {
  const log = (s: string) => { if (!o.json) console.log(s); };
  // A module from source is rebuilt; a generated one (wubl make) ships its verified file as is.
  const built = existsSync(join(o.dir, 'src/main.ts'))
    ? await buildModule(o.dir, { historical: true })
    : { ...readMeta(o.dir), html: readFileSync(join(o.dir, 'dist/device.html'), 'utf8'), hash: '' };
  if (existsSync(join(o.dir, 'src/main.ts'))) writeModule(o.dir, built);
  const hash = built.hash || createHash('sha256').update(built.html).digest('hex');
  // NIP-5D deploys publish exactly one /index.html: stage it on its own.
  mkdirSync(join(o.dir, PUBLISH_DIR), { recursive: true });
  writeFileSync(join(o.dir, PUBLISH_DIR, 'index.html'), built.html);
  log(section('module'));
  log(field('name', c.bold(c.text(built.title))));
  log(field('kind', built.role === 'effect' ? c.green('effect') : c.blue('instrument')));
  log(field('artifact', `${c.text('dist/device.html')} ${c.muted(`${(built.html.length / 1024).toFixed(1)} KiB · sha256 ${hash.slice(0, 12)}…`)}`));

  const cfg = ensureConfig(o.dir, built, o.relays, o.servers);
  log(section('discovery'));
  if (cfg.created) log(info(`${c.text('created')} ${c.muted(relative(process.cwd(), cfg.path))}`));
  log(cfg.added.length
    ? info(`${c.text('added topics')} ${cfg.added.map((t) => c.orange('#' + t)).join(' ')} ${c.muted('to metadata.topics')}`)
    : ok(`${c.text('topics already include')} ${c.orange('#' + WUBL_TOPIC)}`));

  const args = ['deploy', '--json', '-i', '--no-zapstore', '--no-screenshot', '--source-dir', PUBLISH_DIR, ...(o.dryRun ? ['--dry-run'] : []), ...o.relays.flatMap((r) => ['--relay', r]), ...o.servers.flatMap((s) => ['--server', s]), ...o.passthrough];
  log(section(o.dryRun ? 'napplet deploy · dry run' : 'napplet deploy'));
  const shown = ['deploy', ...(o.dryRun ? ['--dry-run'] : []), '--source-dir', PUBLISH_DIR, ...(o.passthrough.length ? ['…'] : [])];
  log(info(`${c.text('napplet')} ${c.muted(shown.join(' '))} ${c.muted('(upstream, --json -i)')}`));
  // A real publish is preceded by a dry run with the same settings: nothing is sent unless every manifest carries #wubl.
  if (!o.dryRun) {
    const code = await preflight(args, o.dir);
    if (code) return code;
    log(ok(`${c.text('dry run: every manifest carries')} ${c.orange('#' + WUBL_TOPIC)}`));
  }
  const r = await runNapplet(args, { cwd: o.dir });
  let report: DeployReport;
  try { report = JSON.parse(r.stdout) as DeployReport; }
  catch {
    console.error(bad(c.text('napplet deploy failed')));
    console.error(c.muted((r.stderr || r.stdout).trim().split('\n').map((l) => '   ' + l).join('\n')));
    return r.code || 1;
  }
  if (o.json) { console.log(JSON.stringify(report, null, 2)); return r.code || (historicalBinding(report) && !untagged(report).length ? 0 : 1); }

  for (const m of report.manifests ?? []) {
    const tags = m.signedEvent?.tags ?? m.template?.tags ?? [];
    log(field('target', `${c.text(m.item?.target ?? 'root')} ${c.muted(`kind ${m.item?.kind ?? '?'}`)}`));
    log(field('x', c.muted(m.artifactHash ?? '')));
    log(field('tags', tags.filter((t) => t[0] === 't').map((t) => (t[1]?.startsWith(WUBL_TOPIC) ? c.orange('#' + t[1]) : c.text('#' + t[1]))).join(' ')));
    if (m.signedEvent?.id) log(field('event', c.muted(m.signedEvent.id)));
  }
  log(field('relays', c.text((report.relays ?? []).join(' '))));
  log(field('blossom', c.text((report.blossomServers ?? []).join(' '))));

  const missing = untagged(report);
  log('');
  if (missing.length) {
    log(bad(`${c.text('manifest without')} ${c.orange('#' + WUBL_TOPIC)}: ${missing.join(', ')} ${c.muted('— wubl shells will not find it')}`));
    return 1;
  }
  if (r.code !== 0) { log(warn(c.text(`napplet exited ${r.code}`))); return r.code; }
  if (!historicalBinding(report)) { log(bad(c.text('Expected a Napplet Web manifest'))); return 1; }
  log(o.dryRun
    ? ` ${c.onOrange(' DRY RUN ')} ${c.bold(c.text(`${built.title} would publish as a wubl module`))} ${c.muted('· nothing uploaded or sent')}`
    : ` ${c.onOrange(' PUBLISHED ')} ${c.bold(c.text(`${built.title} is live as a wubl module`))}`);
  log('');
  return 0;
}
