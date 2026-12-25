import { PNG } from 'pngjs';

// Neighbouring pixel differences tell a blurred header from a sharp one.
async function headerEdges(page) {
  const clip = { x: 0, y: 0, width: 1440, height: 32 };
  const { data, width, height } = PNG.sync.read(await page.screenshot({ clip }));
  const luminance = i => 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  let sum = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const i = (y * width + x) * 4;
      sum += Math.abs(luminance(i) - luminance(i - 4));
    }
  }
  return sum / (width * height);
}

export function publishingLayers(page, check) {
  const backdrop = selector => page.locator(selector).evaluate(dialog => {
    const scrim = dialog.previousElementSibling;
    return scrim ? getComputedStyle(scrim).backdropFilter : '';
  });
  const progressFilter = () => backdrop('[data-nostr-progress]');
  return {
    headerEdges: () => headerEdges(page),
    async publish(sharp) {
      await page.waitForTimeout(300);
      const blurred = await headerEdges(page);
      const filter = await backdrop('[data-nostr-publish-window]');
      check('with PUBLISH open the header behind is blurred (scrim backdrop-filter, header edge energy drops)',
        /blur\(8px\)/.test(filter) && blurred < sharp * 0.5,
        `${filter}, edges ${sharp.toFixed(2)} → ${blurred.toFixed(2)}`);
    },
    async signer() {
      const foreground = await backdrop('[data-nostr-signer-prompt]');
      const covered = await progressFilter();
      check('only the foreground signer blurs the studio', foreground === 'blur(8px)' && covered === 'none',
        `${foreground} over ${covered}`);
    },
    async progress() {
      check('the progress dialog resumes blurring the studio after signing', await progressFilter() === 'blur(8px)');
    },
  };
}
