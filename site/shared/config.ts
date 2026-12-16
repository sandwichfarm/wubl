/**
 * One VitePress config for both docs suites. A suite differs only in what is
 * passed here (accent and density live in its theme CSS), so the two can't
 * drift apart in structure, SEO or agent support.
 *
 * Every page gets a canonical URL, Open Graph tags, JSON-LD and a Markdown twin
 * (same path, `.md`). Each suite also writes `llms.txt`, `llms-full.txt` and
 * `sitemap.xml`; the root files are written by scripts/build.mjs.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type DefaultTheme, type HeadConfig, type SiteConfig } from 'vitepress';

export const ORIGIN = 'https://docs.wubl.one';
export const REPO = 'https://github.com/sandwichfarm/wubl';
export const STUDIO = 'https://wubl.one/app/';

const siteDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const factsPath = join(siteDir, '.generated/facts.json');
export interface Facts { sha: string; protocolVersion: string; modules: { dir: string; name: string; title: string; role: string }[]; messageTypes: string[]; eventKinds: string[]; cliCommands: string[]; agentTools: string[]; keyGroups: string[] }
export const facts: Facts = existsSync(factsPath)
  ? JSON.parse(readFileSync(factsPath, 'utf8'))
  : (() => { throw new Error('site/.generated/facts.json is missing: run `node site/scripts/generate.mjs` first'); })();

export interface Suite {
  id: 'guide' | 'dev';
  /** Site title, e.g. "wubl guide". */
  title: string;
  /** Badge next to the wordmark. */
  badge: string;
  description: string;
  accent: string;
  nav: DefaultTheme.NavItem[];
  sidebar: DefaultTheme.SidebarItem[];
}

interface Page { rel: string; url: string; md: string; title: string; description: string; body: string; section: string }

const frontmatter = (src: string): { data: Record<string, unknown>; body: string } => {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(src);
  if (!m) return { data: {}, body: src };
  const data: Record<string, unknown> = {};
  let key = '';
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv) { key = kv[1]; const v = kv[2].trim(); data[key] = v === '' ? '' : v.startsWith('"') ? JSON.parse(v) : v.replace(/^'(.*)'$/, '$1'); }
  }
  return { data, body: src.slice(m[0].length) };
};

/** `start/first-track.md` → `start/first-track.html`; `protocol/index.md` → `protocol/`. */
const pagePath = (rel: string) => rel.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '.html');

export function suiteConfig(suite: Suite) {
  const base = `/${suite.id}/`;
  const url = (rel: string) => `${ORIGIN}${base}${pagePath(rel)}`;
  const sectionOf = (rel: string): string => {
    for (const group of suite.sidebar) for (const item of group.items ?? []) {
      const link = (item.link ?? '').replace(/^\//, '').replace(/\.html$/, '');
      if (link && (rel === `${link}.md` || rel === `${link}index.md`)) return group.text ?? '';
    }
    return '';
  };

  const jsonLd = (rel: string, title: string, description: string, home: boolean) => {
    const pageUrl = url(rel);
    const crumbs = [{ name: 'wubl docs', item: `${ORIGIN}/` }, { name: suite.title, item: `${ORIGIN}${base}` }];
    const section = sectionOf(rel);
    if (!home && section) crumbs.push({ name: section, item: pageUrl.replace(/[^/]*$/, '') });
    if (!home) crumbs.push({ name: title, item: pageUrl });
    const app = { '@type': 'SoftwareApplication', '@id': `${STUDIO}/#app`, name: 'wubl', url: STUDIO, applicationCategory: 'MultimediaApplication', operatingSystem: 'Web browser (Chromium), Linux, macOS, Windows', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, codeRepository: REPO };
    const site = { '@type': 'WebSite', '@id': `${ORIGIN}/#site`, name: 'wubl docs', url: `${ORIGIN}/`, inLanguage: 'en' };
    const graph: unknown[] = [
      home
        ? { '@type': 'WebPage', '@id': pageUrl, url: pageUrl, name: title, description, isPartOf: { '@id': site['@id'] }, about: { '@id': app['@id'] }, inLanguage: 'en' }
        : { '@type': 'TechArticle', '@id': pageUrl, url: pageUrl, headline: title, description, isPartOf: { '@id': site['@id'] }, about: { '@id': app['@id'] }, inLanguage: 'en', audience: { '@type': 'Audience', audienceType: suite.id === 'guide' ? 'Musicians' : 'Software developers' }, encoding: { '@type': 'MediaObject', encodingFormat: 'text/markdown', contentUrl: pageUrl.replace(/\/$/, '/index.html').replace(/\.html$/, '.md') } },
      { '@type': 'BreadcrumbList', itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.item })) },
      site,
      app,
    ];
    return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph });
  };

  return defineConfig({
    base,
    lang: 'en',
    title: suite.title,
    titleTemplate: `:title · ${suite.title}`,
    description: suite.description,
    outDir: `../dist/${suite.id}`,
    cacheDir: `../.cache/${suite.id}`,
    cleanUrls: false, // bunny serves foo.html, not foo
    appearance: 'force-dark',
    lastUpdated: false,
    srcExclude: ['README.md'],
    metaChunk: true,
    head: [
      ['link', { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
      ['meta', { name: 'theme-color', content: '#0A0A0C' }],
      ['meta', { property: 'og:site_name', content: 'wubl docs' }],
      ['meta', { name: 'twitter:card', content: 'summary' }],
      ['link', { rel: 'alternate', type: 'text/plain', href: `${base}llms.txt`, title: 'llms.txt' }],
      ['link', { rel: 'sitemap', type: 'application/xml', href: `${base}sitemap.xml` }],
    ],
    markdown: { theme: 'github-dark', lineNumbers: false, image: { lazyLoading: true } },
    themeConfig: {
      siteTitle: 'wubl',
      nav: suite.nav,
      sidebar: suite.sidebar,
      outline: { level: [2, 3], label: 'On this page' },
      search: { provider: 'local' },
      editLink: { pattern: `${REPO}/edit/main/site/${suite.id}/:path`, text: 'Edit this page on GitHub' },
      socialLinks: [{ icon: 'github', link: REPO }],
      docFooter: { prev: 'Previous', next: 'Next' },
      externalLinkIcon: true,
      // Read by the theme's status bar and badge.
      wubl: { suite: suite.id, badge: suite.badge, sha: facts.sha, protocol: facts.protocolVersion, origin: ORIGIN },
    } as DefaultTheme.Config & { wubl: unknown },
    // The home layout has no <main>; give its content the landmark agents and screen readers look for.
    transformHtml(html) {
      return html.replace('<div class="VPHome', '<div role="main" class="VPHome');
    },
    transformHead({ pageData }) {
      if (pageData.isNotFound) return [['meta', { name: 'robots', content: 'noindex' }]];
      const rel = pageData.relativePath;
      const home = pageData.frontmatter.layout === 'home';
      const title = (pageData.frontmatter.title as string) || pageData.title || suite.title;
      const description = (pageData.frontmatter.description as string) || pageData.description || suite.description;
      const twin = url(rel).replace(/\/$/, '/index.html').replace(/\.html$/, '.md');
      const head: HeadConfig[] = [
        ['link', { rel: 'canonical', href: url(rel) }],
        ['link', { rel: 'alternate', type: 'text/markdown', href: twin, title: 'This page as Markdown' }],
        ['meta', { property: 'og:type', content: home ? 'website' : 'article' }],
        ['meta', { property: 'og:url', content: url(rel) }],
        ['meta', { property: 'og:title', content: home ? suite.title : `${title} · ${suite.title}` }],
        ['meta', { property: 'og:description', content: description }],
        ['script', { type: 'application/ld+json' }, jsonLd(rel, title, description, home)],
      ];
      return head;
    },
    buildEnd(config: SiteConfig) {
      const out = config.outDir;
      const twinUrl = (rel: string) => `${ORIGIN}${base}${rel}`;
      const pages: Page[] = [];
      for (const rel of config.pages) {
        const { data, body } = frontmatter(readFileSync(join(config.srcDir, rel), 'utf8'));
        let md = body.replace(/<!--[\s\S]*?-->\n?/g, '');
        if (data.layout === 'home') md = homeMarkdown(readFileSync(join(config.srcDir, rel), 'utf8')) + md;
        // Links inside a twin point at twins (agents read Markdown) and are absolute.
        md = md.replace(/\]\((?!https?:|#|mailto:)([^)\s]+?)(\.html|\/)?(#[^)\s]*)?\)/g, (_m, p: string, ext: string | undefined, hash: string | undefined) => {
          if (/\.(json|txt|xml|svg|png|webp|jpe?g|gif)$/.test(p)) return `](${p.startsWith('/') ? ORIGIN + base + p.slice(1) : new URL(p, twinUrl(rel)).href})`;
          const target = ext === '/' || p.endsWith('/') ? `${p.replace(/\/$/, '')}/index.md` : `${p}.md`;
          const abs = target.startsWith('/') ? `${ORIGIN}${base}${target.slice(1)}` : new URL(target, twinUrl(rel)).href;
          return `](${abs}${hash ?? ''})`;
        });
        const title = String(data.title ?? /^#\s+(.+)$/m.exec(md)?.[1] ?? suite.title);
        const description = String(data.description ?? suite.description);
        const twin = `---\ntitle: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(description)}\nurl: ${url(rel)}\n---\n\n${md.trim()}\n`;
        mkdirSync(dirname(join(out, rel)), { recursive: true });
        writeFileSync(join(out, rel), twin);
        pages.push({ rel, url: url(rel), md: twinUrl(rel), title, description, body: md.trim(), section: data.layout === 'home' ? '' : sectionOf(rel) });
      }
      // Sidebar order first, then anything not in the sidebar.
      const order: string[] = [];
      for (const g of suite.sidebar) for (const it of g.items ?? []) {
        const link = (it.link ?? '').replace(/^\//, '').replace(/\.html$/, '');
        const p = pages.find((pg) => pg.rel === `${link}.md` || pg.rel === `${link}index.md`);
        if (p && !order.includes(p.rel)) order.push(p.rel);
      }
      const home = pages.find((p) => p.rel === 'index.md');
      const rest = pages.filter((p) => p !== home && !order.includes(p.rel)).map((p) => p.rel).sort();
      const ordered = [...(home ? [home.rel] : []), ...order, ...rest].map((r) => pages.find((p) => p.rel === r)!);

      const sections = new Map<string, Page[]>();
      for (const p of ordered) { if (p === home) continue; const s = p.section || 'More'; sections.set(s, [...(sections.get(s) ?? []), p]); }
      const other = suite.id === 'guide' ? `${ORIGIN}/dev/llms.txt` : `${ORIGIN}/guide/llms.txt`;
      const llms = `# ${suite.title}\n\n> ${suite.description}\n\nEvery page below is Markdown. The HTML page is the same URL ending in \`.html\` (or \`/\` for an index). The whole suite in one file: ${ORIGIN}${base}llms-full.txt. The ${suite.id === 'guide' ? 'developer docs' : 'user guide'}: ${other}. The studio itself: ${STUDIO}.\n\n` +
        (home ? `- [${suite.title}](${home.md}): ${home.description}\n\n` : '') +
        [...sections].map(([s, ps]) => `## ${s}\n\n${ps.map((p) => `- [${p.title}](${p.md}): ${p.description}`).join('\n')}\n`).join('\n');
      writeFileSync(join(out, 'llms.txt'), llms);
      writeFileSync(join(out, 'llms-full.txt'), `# ${suite.title}\n\n> ${suite.description}\n\n` + ordered.map((p) => `<page url="${p.url}" title="${p.title.replace(/"/g, '&quot;')}">\n\n${p.body}\n\n</page>`).join('\n\n') + '\n');
      writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${ordered.map((p) => `  <url><loc>${p.url}</loc></url>`).join('\n')}\n</urlset>\n`);
      writeFileSync(join(out, 'pages.json'), JSON.stringify(ordered.map(({ rel, url: u, md, title, description, section }) => ({ rel, url: u, md, title, description, section })), null, 2));
    },
  });
}

/** A `layout: home` page keeps its hero and features in frontmatter; spell them out for the Markdown twin. */
function homeMarkdown(src: string): string {
  const fmText = /^---\n([\s\S]*?)\n---/.exec(src)?.[1] ?? '';
  const get = (k: string) => new RegExp(`^\\s{2}${k}:\\s*(.+)$`, 'm').exec(fmText)?.[1]?.replace(/^["']|["']$/g, '') ?? '';
  let s = `# ${get('name')}${get('text') ? `: ${get('text')}` : ''}\n\n${get('tagline')}\n\n`;
  const feats = [...fmText.matchAll(/-\s+title:\s*(.+)\n\s+details:\s*(.+)(?:\n\s+link:\s*(.+))?/g)];
  if (feats.length) s += feats.map((f) => `- ${f[3] ? `[${f[1].replace(/^["']|["']$/g, '')}](${f[3].trim()})` : f[1]}: ${f[2].replace(/^["']|["']$/g, '')}`).join('\n') + '\n\n';
  return s;
}
