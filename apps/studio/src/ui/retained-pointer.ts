/** Cancel a gesture owned by a view before that view is hidden. */
export function retainedPointer() {
  let held: { id: number; path: EventTarget[] } | undefined;
  return {
    down(event: PointerEvent) { held = { id: event.pointerId, path: event.composedPath() }; },
    up(event: PointerEvent) { if (held?.id === event.pointerId) held = undefined; },
    cancel() {
      if (!held) return;
      const { id, path } = held;
      held = undefined;
      const owner = path.find((node): node is HTMLElement => node instanceof HTMLElement && node.hasPointerCapture(id));
      // The shared drag gesture listens on window; the pointer belongs to this view.
      window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: id }));
      if (owner) {
        owner.onpointermove = null;
        owner.onpointerup = null;
        if (owner.hasPointerCapture(id)) owner.releasePointerCapture(id);
      }
    },
  };
}
