// Composes what https://wubl.one serves: the homepage (apps/web/dist) at the root and the studio
// (apps/studio/dist, unchanged, built with base './') at /app/. The desktop app, the e2e suite and the
// benchmarks keep reading apps/studio/dist directly; only this directory is deployed.
//
//   pnpm build:site      (builds the modules, the studio and the homepage, then runs this)
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const web = join(root, 'apps/web/dist'), studio = join(root, 'apps/studio/dist'), out = join(root, 'dist-site');
for (const [name, dir] of [['homepage', web], ['studio', studio]]) {
  if (!existsSync(join(dir, 'index.html'))) { console.error(`build-site: no ${name} build at ${dir}`); process.exit(1); }
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(web, out, { recursive: true });
cpSync(studio, join(out, 'app'), { recursive: true });

// bunny serves 404.html for every miss. Send /app (no slash) and old studio paths on, otherwise say so plainly.
const css = readFileSync(join(web, 'index.html'), 'utf8').match(/<link rel="stylesheet"[^>]*>/)?.[0] ?? '';
writeFileSync(join(out, '404.html'), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Not found · wubl</title>
<meta name="robots" content="noindex">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<script>if (/^\\/app$/.test(location.pathname)) location.replace('/app/' + location.search + location.hash);</script>
${css}
</head>
<body>
<main class="scene" style="border:0">
<p class="lab">404</p>
<h2>Nothing plays here.</h2>
<p class="cta"><a class="r" href="/app/">OPEN THE STUDIO ↗</a><a class="w" href="/">WUBL.ONE</a><a class="q" href="https://docs.wubl.one/">DOCS</a></p>
</main>
</body>
</html>
`);
const studioJs = readFileSync(join(out, 'app/index.html'), 'utf8').match(/assets\/index-[\w-]+\.js/)?.[0];
console.log(`dist-site: homepage at /, studio at /app/ (${studioJs}), 404.html`);
