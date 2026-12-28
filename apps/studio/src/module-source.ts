// Editable source is separate from the bytes and provenance used to launch a module.

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The single-file HTML of a module: `runtime` (the device SDK as the global `wubl`), then the module's script. */
export function wrapModule(name: string, code: string, runtime: string): string {
  const js = code.replace(/<\/script/gi, '<\\/script');
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(name)}</title></head><body><script>${runtime}</script><script>${js}</script></body></html>\n`;
}

const HEAD = '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>';

interface SourceRecord {
  readonly html?: string;
  readonly source?: string;
  readonly sourceFormat?: 'javascript' | 'html';
  readonly protocol?: 'napplet' | 'flow';
  readonly projection?: 'iframe' | 'wasm';
}

/** Recover source only within the binding the host selected. A compiled guest has no editable Web source. */
export function moduleSource(m: SourceRecord): string | null {
  if (m.projection === 'wasm' || typeof m.html !== 'string') return null;
  if (m.protocol === 'flow') {
    if (m.sourceFormat === 'javascript' || (m.source !== undefined && m.source !== m.html)) return null;
    return m.html;
  }
  if (m.sourceFormat === 'html') return null;
  if (typeof m.source === 'string') return m.source;
  if (!m.html.startsWith(HEAD)) return null;
  // Both scripts have every `</script` escaped, so this boundary and the closing tag occur once each.
  const start = m.html.indexOf('</script><script>');
  const end = m.html.lastIndexOf('</script></body>');
  if (start < 0 || end < start) return null;
  const last = m.html.slice(start + 17, end);
  return last.replace(/<\\\/script/gi, '</script');
}

