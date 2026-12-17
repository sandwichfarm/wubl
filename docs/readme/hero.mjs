// Renders docs/readme/hero.png (the README heading) from hero.html, headless.
// Run from the repo root: node docs/readme/hero.mjs
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const html = new URL('./hero.html', import.meta.url);
const out = fileURLToPath(new URL('./hero.png', import.meta.url));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 2200, height: 900 } });
await page.goto(html.href);
await page.waitForLoadState('networkidle');
await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 110, width: 2200, height: 740 } });
await browser.close();
