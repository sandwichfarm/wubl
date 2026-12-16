// Renders the boot menu's images (iso/boot/grub/themes/wubl/*.png) from the same block-character
// logo the console loader draws (iso/rootfs/usr/lib/wubl/screen.sh), so the two screens match
// cell for cell. Run after changing the logo: node iso/boot/render-assets.mjs
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const out = fileURLToPath(new URL('./grub/themes/wubl/', import.meta.url));
const C = { blue: '#3D7BFF', green: '#1FD18A', white: '#F4F4F4', orange: '#FF6B1A', text: '#EDEDF0', muted: '#9A9AA6', panel: '#16161B', line: '#2A2A32' };

// The logo, one string per console row. The first 13 columns are the mark (four encoder squares).
const LOGO = [
  '██████ ██████                          ██        ██',
  '██████ ██████   ██  ▄  ██  ██    ██   ██▄▄▄▄    ██',
  '██████ ██████   ██ ███ ██  ██    ██   ██▀▀▀██   ██',
  '                ▀██▀ ▀██▀  ▀██▄▄██▀   ██▄▄▄█▀   ▀█▄▄',
  '██████ ██████',
  '██████ ██████',
  '██████ ██████',
];
const colour = (row, col) => col >= 13 ? C.text : row < 3 ? (col < 6 ? C.blue : C.green) : (col < 6 ? C.white : C.orange);

// One console cell is 1 x 2: a full block fills it, half blocks fill the top or bottom half.
function logoSvg(cell) {
  const w = cell, h = cell * 2, cols = Math.max(...LOGO.map(l => [...l].length));
  let rects = '';
  LOGO.forEach((line, r) => [...line].forEach((ch, c) => {
    const x = c * w, y = r * h, f = colour(r, c);
    if (ch === '█') rects += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${f}"/>`;
    if (ch === '▀') rects += `<rect x="${x}" y="${y}" width="${w}" height="${h / 2}" fill="${f}"/>`;
    if (ch === '▄') rects += `<rect x="${x}" y="${y + h / 2}" width="${w}" height="${h / 2}" fill="${f}"/>`;
  }));
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * w}" height="${LOGO.length * h}" shape-rendering="crispEdges">${rects}</svg>`, width: cols * w, height: LOGO.length * h };
}

const square = (fill, size = 14) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" fill="${fill}"/></svg>`, width: size, height: size });
const solid = (fill, width, height) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${fill}"/></svg>`, width, height });

const images = {
  'logo.png': logoSvg(10),
  // Boot entries carry the encoder colour of what they do.
  'icons/ram.png': square(C.green),
  'icons/drive.png': square(C.blue),
  'icons/safe.png': square(C.white),
  'icons/keys.png': square(C.orange),
  'icons/power.png': square(C.line),
  // The highlighted entry: a panel with a blue edge on the left (GRUB's 9-slice pixmap).
  'select_w.png': solid(C.blue, 4, 36),
  'select_c.png': solid(C.panel, 8, 36),
  'select_e.png': solid(C.panel, 8, 36),
};

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
for (const [name, { svg, width, height }] of Object.entries(images)) {
  await page.setViewportSize({ width, height });
  await page.setContent(`<style>html,body{margin:0;background:transparent}</style>${svg}`);
  writeFileSync(out + name, await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width, height } }));
  console.log(name, width + 'x' + height);
}
await browser.close();
