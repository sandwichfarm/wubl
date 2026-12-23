#!/usr/bin/env node
// Checks the built docs (site/dist) and their sources, so the docs can't drift
// from the code or from site/CONTENT.md. Run after scripts/build.mjs. CI runs
// it on every PR, and the deploy runs it before uploading.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(site, 'dist');
const ORIGIN = 'https://docs.wubl.one';
const errors = [];
const fail = (where, what) => errors.push(`${where}: ${what}`);
if (!existsSync(dist)) { console.error('site/dist is missing: run `pnpm --filter @wubl/site build` first'); process.exit(2); }
const facts = JSON.parse(readFileSync(join(site, '.generated/facts.json'), 'utf8'));

const walk = (dir, keep) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  if (f === 'node_modules' || f.startsWith('.vitepress') || f === 'public') return [];
  return statSync(p).isDirectory() ? walk(p, keep) : keep(p) ? [p] : [];
});

// ---------------------------------------------------------------- sources
const FORBIDDEN_IN_GUIDE = /\b(napplets?|NIP-5D|NAP-[A-Z]+|kehto|kernl)\b/i;
for (const suite of ['guide', 'dev']) {
  for (const file of walk(join(site, suite), (p) => p.endsWith('.md'))) {
    const rel = `${suite}/${relative(join(site, suite), file)}`;
    const src = readFileSync(file, 'utf8');
    const fm = /^---\n([\s\S]*?)\n---/.exec(src)?.[1] ?? '';
    const title = /^title:\s*(.+)$/m.exec(fm)?.[1];
    const desc = /^description:\s*(.+)$/m.exec(fm)?.[1]?.replace(/^"|"$/g, '');
    if (!title) fail(rel, 'frontmatter has no title');
    if (!desc) fail(rel, 'frontmatter has no description');
    else if (desc.length > 170) fail(rel, `description is ${desc.length} characters (keep it under 160)`);
    const body = src.slice(fm.length + 8);
    if (!/^layout: home/m.test(fm)) {
      const h1s = body.match(/^# .+$/gm) ?? [];
      if (h1s.length !== 1) fail(rel, `has ${h1s.length} "# " headings (one, please)`);
    }
    if (/<script|<style|<[A-Z][A-Za-z]+[\s/>]/.test(body.replace(/```[\s\S]*?```/g, ''))) fail(rel, 'uses raw script/style or a Vue component: the Markdown twin would lose it');
    const prose = body.replace(/```[\s\S]*?```/g, '').replace(/^\s*<!--.*-->$/gm, '');
    if (suite === 'guide') {
      const m = FORBIDDEN_IN_GUIDE.exec(prose.replace(/https?:\/\/\S+/g, ''));
      if (m) fail(rel, `says "${m[0]}": the guide says "module" (site/CONTENT.md)`);
    }
    // Migration prose names the old callbacks. Examples must use the current API.
    const oldCall = /napplet\??\.inc\b|\b(?:onChannel|incOnChannelOpened)\s*\(/;
    const oldExample = /\b(?:onChannel|incOnChannelOpened)\b/;
    if (suite === 'dev' && (oldCall.test(body)
      || [...body.matchAll(/```[\s\S]*?```/g)].some(([example]) => oldExample.test(example)))) {
      fail(rel, 'module examples should use runDevice, connectToWubl with onFlow or window.napplet.flow');
    }
    // Names in backticks must exist in the code.
    for (const [, tool] of prose.matchAll(/`((?:get|list|describe|add|remove|set|write|read|create|load)_[a-z_]+)`/g)) {
      if (!facts.agentTools.includes(tool)) fail(rel, `\`${tool}\` is not an agent tool (apps/studio/src/agent/tools.ts)`);
    }
    // Images: alt text says what the picture shows (agents read the twin), and the file exists.
    for (const [, alt, src] of prose.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)) {
      if (alt.trim().length < 12) fail(rel, `image ${src} needs alt text that says what it shows`);
      if (/^https?:/.test(src)) fail(rel, `image ${src} is remote: keep images in ${suite}/public`);
      else if (src.startsWith('/') && !existsSync(join(site, suite, 'public', src))) fail(rel, `image ${src} is not in ${suite}/public`);
    }
    const shell = (body.match(/```(?:sh|bash|shell)[\s\S]*?```/g) ?? []).join('\n');
    const cmds = [...prose.matchAll(/`(?:pnpm )?wubl ([a-z][a-z-]+)[^`]*`/g), ...shell.matchAll(/^\s*(?:pnpm )?wubl ([a-z][a-z-]+)/gm)];
    for (const [, cmd] of cmds) {
      if (!facts.cliCommands.includes(cmd) && !['help', 'modules'].includes(cmd)) fail(rel, `\`wubl ${cmd}\` is not a CLI command (packages/cli/src/main.ts)`);
    }
    for (const [, type] of prose.matchAll(/the `([a-z.]+)` (?:message|reply)/g)) {
      if (!facts.messageTypes.includes(type)) fail(rel, `\`${type}\` is not a protocol message (packages/protocol/src/index.ts)`);
    }
    for (const [, kind] of prose.matchAll(/(?:an? |the )`([a-z]+)` event/g)) {
      if (!facts.eventKinds.includes(kind)) fail(rel, `\`${kind}\` is not a protocol event kind`);
    }
  }
}

// ---------------------------------------------------------------- built pages
const htmlFiles = walk(dist, (p) => p.endsWith('.html'));
const ids = new Map();
const idsOf = (file) => {
  if (!ids.has(file)) ids.set(file, new Set([...readFileSync(file, 'utf8').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])));
  return ids.get(file);
};
const resolve = (pathname) => {
  const p = join(dist, decodeURIComponent(pathname));
  if (pathname.endsWith('/')) return existsSync(join(p, 'index.html')) ? join(p, 'index.html') : null;
  return existsSync(p) && statSync(p).isFile() ? p : null;
};
for (const file of htmlFiles) {
  const rel = relative(dist, file);
  const html = readFileSync(file, 'utf8');
  if (/(^|\/)404\.html$/.test(rel)) continue;
  if (!/<html lang="en"/.test(html)) fail(rel, 'no <html lang="en">');
  if (!/<title>[^<]+<\/title>/.test(html)) fail(rel, 'no <title>');
  if (!/<meta name="description" content="[^"]{30,}"/.test(html)) fail(rel, 'no meta description');
  const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1];
  const expected = `${ORIGIN}/${rel.replace(/(^|\/)index\.html$/, '$1')}`;
  if (canonical !== expected) fail(rel, `canonical is ${canonical}, expected ${expected}`);
  const h1 = (html.match(/<h1[\s>]/g) ?? []).length;
  if (h1 !== 1) fail(rel, `${h1} <h1> elements`);
  if (!/<main[\s>]|role="main"/.test(html)) fail(rel, 'no <main> landmark');
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (!ld.length) fail(rel, 'no JSON-LD');
  for (const [, j] of ld) { try { JSON.parse(j); } catch { fail(rel, 'JSON-LD does not parse'); } }
  if (rel === 'dev/reference/messages.html') {
    // A union such as 'flow' | 'legacy' must stay in one code cell with its optionality intact.
    const transport = /<tr><td><code>transport<\/code><\/td><td><code>([^<]+)<\/code><\/td><td>no<\/td>/.exec(html)?.[1];
    if (!transport?.includes('flow') || !transport.includes('legacy')) fail(rel, 'missing or malformed optional hello.transport');
    for (const type of facts.messageTypes) {
      if (!existsSync(join(dist, 'dev/schemas', type + '.schema.json'))) fail(rel, 'missing schema for ' + type);
    }
  }
  const twin = file.replace(/\.html$/, '.md');
  if (!existsSync(twin)) fail(rel, `no Markdown twin ${relative(dist, twin)}`);
  // Every same-site link with an anchor must land on an id.
  for (const [, href] of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
    if (!href.includes('#') || /^(https?:|mailto:)/.test(href) && !href.startsWith(ORIGIN)) continue;
    const url = new URL(href.replace(/&amp;/g, '&'), `${ORIGIN}/${rel}`);
    if (url.origin !== ORIGIN || !url.hash || url.hash === '#') continue;
    const target = url.pathname === `/${rel}` ? file : resolve(url.pathname);
    if (!target) { fail(rel, `links to missing ${url.pathname}`); continue; }
    if (!target.endsWith('.html')) continue;
    const id = decodeURIComponent(url.hash.slice(1));
    if (!idsOf(target).has(id)) fail(rel, `links to ${url.pathname}#${id}, which has no such id`);
  }
  // Links into the other suite are absolute URLs; they must exist too.
  for (const [, href] of html.matchAll(/href="(https:\/\/docs\.wubl\.one\/[^"#]*)/g)) {
    if (!resolve(new URL(href).pathname)) fail(rel, `links to ${href}, which this build doesn't have`);
  }
}

// ---------------------------------------------------------------- agent and crawler files
for (const f of ['robots.txt', 'llms.txt', 'sitemap.xml', 'index.md', 'favicon.svg', '404.html', 'build-id.txt', 'guide/llms.txt', 'guide/llms-full.txt', 'guide/sitemap.xml', 'dev/llms.txt', 'dev/llms-full.txt', 'dev/sitemap.xml']) {
  if (!existsSync(join(dist, f))) fail(f, 'missing');
}
const robots = readFileSync(join(dist, 'robots.txt'), 'utf8');
if (!robots.includes(`Sitemap: ${ORIGIN}/sitemap.xml`)) fail('robots.txt', 'no Sitemap line');
if (/Disallow: \/\s*$/m.test(robots)) fail('robots.txt', 'disallows the whole site');
for (const f of ['llms.txt', 'guide/llms.txt', 'dev/llms.txt']) {
  for (const [, url] of readFileSync(join(dist, f), 'utf8').matchAll(/\]\((https:\/\/docs\.wubl\.one\/[^)]+)\)/g)) {
    if (!resolve(new URL(url).pathname)) fail(f, `lists ${url}, which does not exist`);
  }
}
for (const f of ['guide/sitemap.xml', 'dev/sitemap.xml', 'sitemap-portal.xml']) {
  for (const [, url] of readFileSync(join(dist, f), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)) {
    if (!resolve(new URL(url).pathname)) fail(f, `lists ${url}, which does not exist`);
  }
}
const pages = htmlFiles.filter((f) => !/404\.html$/.test(f)).length;
if (errors.length) {
  console.error(`docs check: ${errors.length} problem(s)\n` + errors.map((e) => `  ✗ ${e}`).join('\n'));
  process.exit(1);
}
console.log(`docs check: ${pages} pages, all with a title, description, canonical URL, one h1, JSON-LD and a Markdown twin; names match the code; links resolve`);
