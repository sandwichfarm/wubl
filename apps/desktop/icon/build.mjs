// The wubl mark (the orange square at the top left of the studio) as every icon file the builds and
// sites use. Run `node apps/desktop/icon/build.mjs` after changing icon.svg and commit what it writes:
//   icon.icns  macOS bundle        icon.ico  Windows executable        icon.png  Linux window
//   apps/web/public/favicon.svg and site/portal/favicon.svg  the same mark, for wubl.one and the docs
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const svg = readFileSync(here + 'icon.svg', 'utf8');
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
// `inset` is the transparent margin macOS expects around a Dock icon; the others fill the square.
async function png(size, inset = 0) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;box-sizing:border-box;width:${size}px;height:${size}px;padding:${size * inset}px}</style>${svg}`);
  return page.screenshot({ omitBackground: true, type: 'png' });
}
const u32 = (n, le) => { const b = Buffer.alloc(4); le ? b.writeUInt32LE(n) : b.writeUInt32BE(n); return b; };
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };

const mac = [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512]];
const chunks = [];
for (const [type, size] of mac) { const data = await png(size, 100 / 1024); chunks.push(Buffer.from(type), u32(data.length + 8), data); }
const body = Buffer.concat(chunks);
writeFileSync(here + 'icon.icns', Buffer.concat([Buffer.from('icns'), u32(body.length + 8), body]));

const win = [];
for (const size of [16, 24, 32, 48, 64, 128, 256]) win.push([size, await png(size)]);
let at = 6 + 16 * win.length;
const entries = win.map(([size, data]) => {
  const e = Buffer.concat([Buffer.from([size & 255, size & 255, 0, 0]), u16(1), u16(32), u32(data.length, true), u32(at, true)]);
  at += data.length; return e;
});
writeFileSync(here + 'icon.ico', Buffer.concat([u16(0), u16(1), u16(win.length), ...entries, ...win.map(([, d]) => d)]));

writeFileSync(here + 'icon.png', await png(512));
await browser.close();
for (const to of ['../../web/public/favicon.svg', '../../../site/portal/favicon.svg']) writeFileSync(here + to, svg);
