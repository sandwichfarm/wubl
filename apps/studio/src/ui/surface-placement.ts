import type { Store } from '../state.svelte.ts';

type Placement = { x: number; y: number; scale: number; w: number; h: number; z: number; seen: number; dirty: boolean };
const hide = (frame: HTMLIFrameElement) => { frame.style.left = '-20000px'; frame.style.transform = ''; };

/** Place each surface over its active slot without moving or reloading the iframe. */
export function startSurfacePlacement(store: Store): () => void {
  const placed = new Map<HTMLIFrameElement, Placement>();
  let raf = 0, nextPlace = 0, pass = 0, wasExporting = false;
  function setFrameInert(exporting: boolean) {
    if (exporting || wasExporting) for (const d of store.devices) {
      const frame = store.studio.frameOf(d.instanceId);
      if (frame && frame.inert !== exporting) frame.inert = exporting;
    }
    wasExporting = exporting;
  }
  function readSlots() {
    if (store.overlay > 0 || store.finder || store.help) return;
    for (const [id, slot] of store.activeSurfaces) {
      const frame = store.studio.frameOf(id);
      const sz = store.studio.deviceInfo(id)?.hello?.surface;
      if (!frame || !sz) continue;
      const b = slot.el.getBoundingClientRect();
      if (b.width < 8 || b.height < 8) continue;
      const scale = Math.min(b.width / sz.w, b.height / sz.h, 3);
      const x = b.left + (b.width - sz.w * scale) / 2;
      const y = b.top + (b.height - sz.h * scale) / 2;
      const prev = placed.get(frame);
      if (prev && prev.x === x && prev.y === y && prev.scale === scale && prev.z === slot.z && prev.w === sz.w && prev.h === sz.h) prev.seen = pass;
      else placed.set(frame, { x, y, scale, w: sz.w, h: sz.h, z: slot.z, seen: pass, dirty: true });
    }
  }
  function writeSlots() {
    // Batch writes after the last geometry read. Release references to removed frames.
    for (const [frame, p] of placed) {
      if (p.seen !== pass) { hide(frame); placed.delete(frame); continue; }
      if (!p.dirty) continue;
      p.dirty = false;
      frame.style.width = `${p.w}px`;
      frame.style.height = `${p.h}px`;
      frame.style.left = `${p.x}px`;
      frame.style.top = `${p.y}px`;
      frame.style.transform = `scale(${p.scale})`;
      frame.style.zIndex = String(p.z);
    }
  }
  function place(now: number) {
    raf = requestAnimationFrame(place);
    if (now + 1 < nextPlace) return;
    const interval = 1000 / (store.performance?.fps ?? 60);
    nextPlace = nextPlace < now - interval ? now + interval : nextPlace + interval;
    setFrameInert(store.studio.exporting);
    pass++;
    readSlots();
    writeSlots();
  }
  raf = requestAnimationFrame(place);
  return () => { cancelAnimationFrame(raf); for (const f of placed.keys()) hide(f); };
}
