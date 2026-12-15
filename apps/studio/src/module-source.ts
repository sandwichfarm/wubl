// Building a module's HTML from its JavaScript and reading the JavaScript back. No generated code: unit tests import it.

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The single-file HTML of a module: `runtime` (the device SDK as the global `wubl`), then the module's script. */
export function wrapModule(name: string, code: string, runtime: string): string {
  const js = code.replace(/<\/script/gi, '<\\/script');
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(name)}</title></head><body><script>${runtime}</script><script>${js}</script></body></html>\n`;
}

const HEAD = '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>';

/**
 * A module's own JavaScript: kept with it, or read back out of HTML that `moduleHtml` built (the runtime script,
 * then the module's). Null for anything else (bundled modules, HTML built elsewhere).
 */
export function moduleSource(m: { readonly html: string; readonly source?: string }): string | null {
  if (typeof m.source === 'string') return m.source;
  if (!m.html.startsWith(HEAD)) return null;
  // Both scripts have every `</script` escaped, so this boundary and the closing tag occur once each.
  const start = m.html.indexOf('</script><script>');
  const end = m.html.lastIndexOf('</script></body>');
  if (start < 0 || end < start) return null;
  const last = m.html.slice(start + 17, end);
  return last.replace(/<\\\/script/gi, '</script');
}

