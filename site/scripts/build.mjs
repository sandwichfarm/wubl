#!/usr/bin/env node
// Builds docs.wubl.one into site/dist:
//   /          the portal (site/portal), robots.txt, llms.txt, sitemap.xml (index), build-id.txt
//   /guide/    the user guide (VitePress, site/guide)
//   /dev/      the developer docs (VitePress, site/dev)
// Reference pages are generated from the code first (scripts/generate.mjs).
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(site, 'dist');
const ORIGIN = 'https://docs.wubl.one';

execFileSync(process.execPath, [join(site, 'scripts/generate.mjs')], { stdio: 'inherit' });
const facts = JSON.parse(readFileSync(join(site, '.generated/facts.json'), 'utf8'));
const sha = process.env.GITHUB_SHA || (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: site, encoding: 'utf8' }).trim(); } catch { return 'local'; } })();

rmSync(dist, { recursive: true, force: true });
// One process per suite: VitePress caches its Markdown renderer (and with it the base path) per process.
const vitepress = join(site, 'node_modules/vitepress/bin/vitepress.js');
for (const suite of ['guide', 'dev']) execFileSync(process.execPath, [vitepress, 'build', suite], { cwd: site, stdio: 'inherit' });

// ---------------------------------------------------------------- portal
const suites = {
  guide: { title: 'wubl guide', about: 'For musicians: tutorials, how-to guides, explainers, every key and every bundled module.', pages: JSON.parse(readFileSync(join(dist, 'guide/pages.json'), 'utf8')) },
  dev: { title: 'wubl developers', about: 'For module authors, integrators and coding agents: the device protocol, JSON Schemas, the SDK, the wubl CLI, publishing and the agent tools.', pages: JSON.parse(readFileSync(join(dist, 'dev/pages.json'), 'utf8')) },
};
const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'WebSite', '@id': `${ORIGIN}/#site`, name: 'wubl docs', url: `${ORIGIN}/`, inLanguage: 'en', description: 'Documentation for wubl, the music workstation that runs in your browser.', hasPart: [{ '@type': 'WebSite', name: suites.guide.title, url: `${ORIGIN}/guide/` }, { '@type': 'WebSite', name: suites.dev.title, url: `${ORIGIN}/dev/` }] },
    { '@type': 'SoftwareApplication', '@id': 'https://wubl.one/#app', name: 'wubl', url: 'https://wubl.one', applicationCategory: 'MultimediaApplication', operatingSystem: 'Web browser (Chromium), Linux, macOS, Windows', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, codeRepository: 'https://github.com/sandwichfarm/wubl' },
    { '@type': 'WebPage', '@id': `${ORIGIN}/`, url: `${ORIGIN}/`, name: 'wubl docs: make music, or build modules', isPartOf: { '@id': `${ORIGIN}/#site` }, about: { '@id': 'https://wubl.one/#app' } },
  ],
};
const fill = (s) => s.replaceAll('{{SHA}}', sha.slice(0, 7)).replaceAll('{{PROTOCOL}}', facts.protocolVersion).replace('{{JSONLD}}', JSON.stringify(jsonLd).replace(/</g, '\\u003c'));
writeFileSync(join(dist, 'index.html'), fill(readFileSync(join(site, 'portal/index.html'), 'utf8')));
copyFileSync(join(site, 'portal/404.html'), join(dist, '404.html'));
copyFileSync(join(site, 'portal/favicon.svg'), join(dist, 'favicon.svg'));
mkdirSync(join(dist, 'fonts'), { recursive: true });
for (const [pkg, file] of [['space-grotesk', 'space-grotesk-latin-400-normal.woff2'], ['space-grotesk', 'space-grotesk-latin-700-normal.woff2'], ['jetbrains-mono', 'jetbrains-mono-latin-400-normal.woff2'], ['jetbrains-mono', 'jetbrains-mono-latin-700-normal.woff2']]) {
  copyFileSync(join(site, 'node_modules/@fontsource', pkg, 'files', file), join(dist, 'fonts', file));
}

// ---------------------------------------------------------------- root files for agents and crawlers
const list = (pages) => pages.map((p) => `- [${p.title}](${p.md}): ${p.description}`).join('\n');
const llms = `# wubl docs

> Documentation for wubl, a music workstation that runs in the browser (https://wubl.one) and as a desktop app. Its instruments and effects are sandboxed modules that anyone can build and publish.

There are two suites. Every page is listed as Markdown; its HTML page is the same URL ending in \`.html\` (or \`/\` for an index).

- User guide: ${ORIGIN}/guide/ (index: ${ORIGIN}/guide/llms.txt, all of it: ${ORIGIN}/guide/llms-full.txt)
- Developer docs: ${ORIGIN}/dev/ (index: ${ORIGIN}/dev/llms.txt, all of it: ${ORIGIN}/dev/llms-full.txt)
- JSON Schemas for the device protocol ${facts.protocolVersion}: ${ORIGIN}/dev/reference/schemas.md
- Source: https://github.com/sandwichfarm/wubl

## User guide

${suites.guide.about}

${list(suites.guide.pages)}

## Developer docs

${suites.dev.about}

${list(suites.dev.pages)}
`;
writeFileSync(join(dist, 'llms.txt'), llms);
writeFileSync(join(dist, 'index.md'), `---\ntitle: "wubl docs"\ndescription: "Documentation for wubl: a guide for musicians and docs for developers."\nurl: ${ORIGIN}/\n---\n\n# wubl docs: two ways in\n\nwubl is a music workstation that runs in your browser. Its instruments and effects are modules that anyone can build.\n\n- [Make music: the user guide](${ORIGIN}/guide/index.md). ${suites.guide.about}\n- [Build modules: the developer docs](${ORIGIN}/dev/index.md). ${suites.dev.about}\n\nFor agents: ${ORIGIN}/llms.txt indexes both suites. Every page has a Markdown twin ending in \`.md\`.\n`);

const BOTS = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'Google-Extended', 'Googlebot', 'Bingbot', 'PerplexityBot', 'Perplexity-User', 'CCBot', 'Applebot', 'Applebot-Extended', 'DuckDuckBot', 'meta-externalagent', 'MistralAI-User'];
writeFileSync(join(dist, 'robots.txt'), `# docs.wubl.one welcomes search engines and AI agents.
# Markdown for every page: add .md to its URL, or start at ${ORIGIN}/llms.txt

${BOTS.map((b) => `User-agent: ${b}\nAllow: /\n`).join('\n')}
User-agent: *
Content-Signal: search=yes, ai-input=yes, ai-train=yes
Allow: /

Sitemap: ${ORIGIN}/sitemap.xml
`);
writeFileSync(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>${ORIGIN}/sitemap-portal.xml</loc></sitemap>
  <sitemap><loc>${ORIGIN}/guide/sitemap.xml</loc></sitemap>
  <sitemap><loc>${ORIGIN}/dev/sitemap.xml</loc></sitemap>
</sitemapindex>
`);
writeFileSync(join(dist, 'sitemap-portal.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${ORIGIN}/</loc></url>\n</urlset>\n`);
for (const s of ['guide', 'dev']) rmSync(join(dist, s, 'pages.json'));
writeFileSync(join(dist, 'build-id.txt'), sha + '\n');
if (!existsSync(join(dist, 'guide/index.html')) || !existsSync(join(dist, 'dev/index.html'))) throw new Error('a suite did not build');
console.log(`built site/dist for ${sha.slice(0, 7)}: ${suites.guide.pages.length} guide pages, ${suites.dev.pages.length} developer pages`);
