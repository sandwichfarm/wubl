/**
 * The smallest viewport wubl's studio works in, measured headlessly (docs/viewport.md):
 * - width 1180: the narrowest the four panes and the (compacted) header fit side by side;
 * - height 600: the GROOVE grid still shows its eight scene rows (scrolling the rest) above the default editor.
 * Below it the studio isn't shown at all; TooSmall.svelte is.
 */
export const MIN_W = 1180;
export const MIN_H = 600;

export const fits = (w: number, h: number): boolean => w >= MIN_W && h >= MIN_H;
export const fitsNow = (): boolean => fits(window.innerWidth, window.innerHeight);

/** A phone or tablet (touch first, no hover): "screen". Anything else: "viewport", which a window resize can fix. */
export const handheld = (): boolean => matchMedia('(pointer: coarse)').matches && !matchMedia('(hover: hover)').matches;

/** Resolves once the viewport is big enough (at once if it already is). */
export function untilFits(): Promise<void> {
  if (fitsNow()) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => { if (fitsNow()) { window.removeEventListener('resize', check); resolve(); } };
    window.addEventListener('resize', check);
  });
}
