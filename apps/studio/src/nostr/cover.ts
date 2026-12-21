/**
 * A cover for a published mix when the song has none: its waveform and title on the studio's ground, flat (DESIGN
 * rule 5). Music apps show a track without art as a blank tile, so every track wubl publishes carries one.
 */
export const COVER_SIZE = 1000;

/** Where the bars and lines go: pure, so it is tested without a canvas. */
export function coverLayout(peaks: readonly number[], title: string, artist: string) {
  const pad = 80, size = COVER_SIZE, mid = 560, height = 300, n = Math.max(1, peaks.length);
  const step = (size - pad * 2) / n, width = Math.max(2, step * 0.6);
  const bars = peaks.map((p, i) => {
    const h = Math.max(4, Math.min(1, p) * height);
    return { x: pad + i * step, y: mid - h / 2, w: width, h };
  });
  const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + '…' : s);
  return { size, pad, bars, title: clip(title || 'untitled', 28), artist: clip(artist, 40) };
}

/** The cover as PNG bytes, or null where there is no OffscreenCanvas (the track then goes without an image). */
export async function drawCover(peaks: readonly number[], title: string, artist: string): Promise<Uint8Array | null> {
  if (typeof OffscreenCanvas === 'undefined') return null;
  const l = coverLayout(peaks, title, artist);
  const canvas = new OffscreenCanvas(l.size, l.size), g = canvas.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#0A0A0C';
  g.fillRect(0, 0, l.size, l.size);
  g.fillStyle = '#FF6B1A';
  for (const b of l.bars) g.fillRect(b.x, b.y, b.w, b.h);
  g.fillStyle = '#EDEDF0';
  g.font = '700 64px "Space Grotesk", system-ui, sans-serif';
  g.fillText(l.title, l.pad, 180);
  g.fillStyle = '#8A8A96';
  g.font = '500 32px "Space Grotesk", system-ui, sans-serif';
  if (l.artist) g.fillText(l.artist, l.pad, 236);
  g.font = '700 28px "JetBrains Mono", ui-monospace, monospace';
  g.fillText('made in wubl', l.pad, l.size - l.pad);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}
