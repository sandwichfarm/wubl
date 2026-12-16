/**
 * Copy and paste that work in the browser and in the desktop app.
 *
 * The desktop app refuses the page's clipboard API (its permission handler says no to everything), so there the
 * studio asks the main process: `wublAgent.copy` writes text, and `wublEdit` runs the window's own edit commands
 * (copy, cut, paste, select all) on whatever is focused or selected, exactly as the Edit menu does.
 */
type EditAction = 'copy' | 'cut' | 'paste' | 'selectAll';
interface EditBridge { run(action: EditAction): Promise<void> }
declare global { interface Window { wublEdit?: EditBridge } }

/** How shortcut hints read on this machine: "⌘C" on a Mac, "Ctrl+C" elsewhere. */
export const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';

/** Put text on the clipboard. False when nothing could. */
export async function copyText(text: string): Promise<boolean> {
  if (window.wublAgent?.copy) {
    try { await window.wublAgent.copy(text); return true; } catch { /* fall through */ }
  }
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  // Last resort: a hidden field and the copy command (needs the click that called this).
  const keep = saveSelection();
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  keep();
  return ok;
}

/** True when the page has a text selection (a range, not a caret). Firefox's `toString()` can be "" for one. */
export function hasSelection(): boolean {
  const s = window.getSelection();
  return !!s && s.rangeCount > 0 && !s.isCollapsed;
}

/** Remember the selection now; the returned function puts it back (a menu click may have moved it). */
export function saveSelection(): () => void {
  const s = window.getSelection();
  const ranges = s ? Array.from({ length: s.rangeCount }, (_, i) => s.getRangeAt(i).cloneRange()) : [];
  return () => {
    const now = window.getSelection();
    if (!now || !ranges.length) return;
    now.removeAllRanges();
    for (const r of ranges) now.addRange(r);
  };
}

/**
 * Run an edit command on the focused field or the selection. Desktop: the window's own command. Browser:
 * `execCommand` for copy and cut; paste reads the clipboard (the browser may ask, or refuse) and `insert` puts it.
 */
export async function edit(action: EditAction, insert?: (text: string) => void): Promise<boolean> {
  if (window.wublEdit) {
    try { await window.wublEdit.run(action); return true; } catch { return false; }
  }
  if (action === 'paste') {
    if (!insert || !navigator.clipboard?.readText) return false;
    try { insert(await navigator.clipboard.readText()); return true; } catch { return false; }
  }
  try { return document.execCommand(action); } catch { return false; }
}
