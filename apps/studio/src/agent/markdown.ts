/**
 * Markdown for the agent's replies, parsed to a tree that the chat renders as Svelte elements.
 *
 * Model output is untrusted, so nothing here produces HTML: there is no `{@html}` and no `innerHTML` anywhere
 * on this path. Raw HTML in a reply stays literal text. Images are never loaded: `![alt](url)` becomes a link.
 * Links keep only http, https and mailto addresses; any other address (javascript:, data:, relative…) leaves
 * the link text as plain text.
 *
 * It covers what chat replies use: paragraphs (a single newline is a line break), headings, fenced and indented
 * code, lists (nested, ordered, task boxes), quotes, rules, tables; inline code, bold, italic, strikethrough,
 * links and bare URLs. Every rule runs in linear time or close to it, and nesting stops at a fixed depth, so a
 * hostile reply (10 000 asterisks, 500 nested quotes) cannot stall the UI.
 */

export type Inline =
  | { readonly t: 'text'; readonly v: string }
  | { readonly t: 'code'; readonly v: string }
  | { readonly t: 'br' }
  | { readonly t: 'b' | 'i' | 's'; readonly c: readonly Inline[] }
  | { readonly t: 'a'; readonly href: string; readonly c: readonly Inline[] };

export type Align = 'left' | 'center' | 'right' | null;
export type Block =
  | { readonly t: 'p'; readonly c: readonly Inline[] }
  | { readonly t: 'h'; readonly level: 1 | 2 | 3 | 4 | 5 | 6; readonly c: readonly Inline[] }
  | { readonly t: 'code'; readonly lang: string; readonly text: string }
  | { readonly t: 'list'; readonly ordered: boolean; readonly start: number; readonly items: readonly ListItem[] }
  | { readonly t: 'quote'; readonly c: readonly Block[] }
  | { readonly t: 'hr' }
  | { readonly t: 'table'; readonly align: readonly Align[]; readonly head: readonly (readonly Inline[])[]; readonly rows: readonly (readonly (readonly Inline[])[])[] };
export interface ListItem { readonly task: boolean | null; readonly c: readonly Block[] }

/** Deeper than this, quotes and lists stay text, and emphasis stays literal. */
const MAX_DEPTH = 8;
/** Longer replies are cut (with a note): a chat bubble is no place for a megabyte. */
export const MAX_CHARS = 200_000;

/** The address a link may point at, or null. Only absolute http, https and mailto addresses. */
export function safeHref(raw: string): string | null {
  const s = raw.trim();
  // No control characters or whitespace inside: browsers strip some of them before reading the scheme.
  if (!s || /[\u0000-\u0020\u007f-\u009f]/.test(s)) return null;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'mailto:') return null;
  // Only addresses written with that scheme, so "  JaVa\tscript:" style tricks never reach URL normalising.
  if (!/^(https?:\/\/|mailto:)/i.test(s)) return null;
  return u.href;
}

// ---------------------------------------------------------------- blocks

const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^`\s]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}>[ \t]?/;
const BULLET = /^( {0,3})([-*+])([ \t]+|$)/;
const ORDERED = /^( {0,3})(\d{1,9})([.)])([ \t]+|$)/;
const TABLE_SEP = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const blank = (l: string) => /^[ \t]*$/.test(l);

export function parse(src: string): Block[] {
  let text = src.replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
  let cut = false;
  if (text.length > MAX_CHARS) { text = text.slice(0, MAX_CHARS); cut = true; }
  const out = blocks(text.split('\n'), 0);
  if (cut) out.push({ t: 'p', c: [{ t: 'text', v: `… (cut at ${MAX_CHARS.toLocaleString('en')} characters: copy the reply to read all of it)` }] });
  return out;
}

function listMarker(l: string): { ordered: boolean; start: number; width: number; delim: string } | null {
  const b = BULLET.exec(l);
  if (b) return { ordered: false, start: 1, width: b[1]!.length + 1 + Math.min(b[3]!.length || 1, 4), delim: b[2]! };
  const o = ORDERED.exec(l);
  if (o) return { ordered: true, start: Number(o[2]), width: o[1]!.length + o[2]!.length + 1 + Math.min(o[4]!.length || 1, 4), delim: o[3]! };
  return null;
}

/** Whether a line starts a block other than a paragraph (so it ends the paragraph above it). */
function interrupts(l: string): boolean {
  if (FENCE.test(l) || RULE.test(l) || QUOTE.test(l)) return true;
  const h = HEADING.exec(l);
  if (h && (h[2] !== undefined || /#$/.test(l.trim()))) return true;
  const m = listMarker(l);
  // A numbered list only interrupts a paragraph from 1, so "in 2024. we…" stays a sentence.
  return !!m && !blank(l.slice(m.width)) && (!m.ordered || m.start === 1);
}

function cells(row: string): string[] {
  let s = row.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (ch === '|') { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function blocks(lines: readonly string[], depth: number): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i]!;
    if (blank(l)) { i++; continue; }

    const f = FENCE.exec(l);
    if (f) {
      const mark = f[1]!;
      const indent = l.length - l.trimStart().length;
      const body: string[] = [];
      i++;
      // Unclosed: the block runs to the end of the reply.
      while (i < lines.length && !new RegExp(`^ {0,3}${mark[0] === '`' ? '`' : '~'}{${mark.length},}[ \\t]*$`).test(lines[i]!)) {
        const line = lines[i]!;
        body.push(line.slice(Math.min(indent, line.length - line.trimStart().length)));
        i++;
      }
      i++;
      out.push({ t: 'code', lang: f[2]!.slice(0, 32), text: body.join('\n') });
      continue;
    }

    if (/^ {4}/.test(l)) {
      const body: string[] = [];
      while (i < lines.length && (/^ {4}/.test(lines[i]!) || (blank(lines[i]!) && i + 1 < lines.length && /^ {4}/.test(lines[i + 1]!)))) body.push(lines[i++]!.slice(4));
      out.push({ t: 'code', lang: '', text: body.join('\n') });
      continue;
    }

    const h = HEADING.exec(l);
    if (h && (h[2] !== undefined || /#$/.test(l.trim()))) {
      out.push({ t: 'h', level: h[1]!.length as 1 | 2 | 3 | 4 | 5 | 6, c: inline(h[2] ?? '', depth) });
      i++;
      continue;
    }

    if (RULE.test(l)) { out.push({ t: 'hr' }); i++; continue; }

    if (QUOTE.test(l)) {
      const body: string[] = [];
      while (i < lines.length && !blank(lines[i]!)) {
        const q = QUOTE.exec(lines[i]!);
        if (q) body.push(lines[i]!.slice(q[0].length));
        else if (interrupts(lines[i]!)) break;
        else body.push(lines[i]!); // a lazy continuation of the quoted paragraph
        i++;
      }
      out.push(depth >= MAX_DEPTH ? { t: 'p', c: lineBreaks(body.join('\n'), depth) } : { t: 'quote', c: blocks(body, depth + 1) });
      continue;
    }

    const m = listMarker(l);
    if (m) {
      const items: ListItem[] = [];
      while (i < lines.length) {
        const im = listMarker(lines[i]!);
        if (!im || im.ordered !== m.ordered || im.delim !== m.delim) break;
        const first = lines[i]!.slice(im.width);
        const body = [first];
        i++;
        // The item runs on while lines are indented to its content, or are lazy paragraph lines; one blank line
        // inside is fine when the next line is still indented.
        while (i < lines.length) {
          const n = lines[i]!;
          const ind = n.length - n.trimStart().length;
          if (blank(n)) {
            const next = lines[i + 1];
            if (next !== undefined && !blank(next) && next.length - next.trimStart().length >= im.width) { body.push(''); i++; continue; }
            break;
          }
          if (ind >= im.width) { body.push(n.slice(im.width)); i++; continue; }
          if (ind >= 2 && listMarker(n.trimStart())) { body.push(n.trimStart()); i++; continue; }
          if (listMarker(n) || interrupts(n)) break;
          if (blank(body.at(-1) ?? '')) break;
          body.push(n.trimStart());
          i++;
        }
        let task: boolean | null = null;
        const tb = /^\[([ xX])\][ \t]+/.exec(body[0]!);
        if (tb) { task = tb[1] !== ' '; body[0] = body[0]!.slice(tb[0].length); }
        items.push({ task, c: depth >= MAX_DEPTH ? [{ t: 'p', c: lineBreaks(body.join('\n'), depth) }] : blocks(body, depth + 1) });
        // A blank line between items keeps the list going.
        if (i < lines.length && blank(lines[i]!) && i + 1 < lines.length) {
          const nm = listMarker(lines[i + 1]!);
          if (nm && nm.ordered === m.ordered && nm.delim === m.delim) i++;
        }
      }
      out.push({ t: 'list', ordered: m.ordered, start: m.start, items });
      continue;
    }

    if (l.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!) && lines[i + 1]!.includes('-')) {
      const head = cells(l);
      const align: Align[] = cells(lines[i + 1]!).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null));
      if (align.length === head.length || lines[i + 1]!.includes('|')) {
        i += 2;
        const rows: Inline[][][] = [];
        while (i < lines.length && !blank(lines[i]!) && lines[i]!.includes('|') && !interrupts(lines[i]!)) {
          const r = cells(lines[i]!);
          rows.push(head.map((_, k) => inline(r[k] ?? '', depth)));
          i++;
        }
        out.push({ t: 'table', align: head.map((_, k) => align[k] ?? null), head: head.map((c) => inline(c, depth)), rows });
        continue;
      }
    }

    const para: string[] = [l.trimStart()];
    i++;
    while (i < lines.length && !blank(lines[i]!) && !interrupts(lines[i]!)) {
      // "Text\n---" or "Text\n===" underlines make a heading.
      if (/^ {0,3}(=+|-+)[ \t]*$/.test(lines[i]!) && para.length === 1) break;
      para.push(lines[i]!.trimStart());
      i++;
    }
    const under = i < lines.length ? /^ {0,3}(=+|-+)[ \t]*$/.exec(lines[i]!) : null;
    if (under && para.length === 1) { out.push({ t: 'h', level: under[1]![0] === '=' ? 1 : 2, c: inline(para[0]!.trimEnd(), depth) }); i++; continue; }
    out.push({ t: 'p', c: lineBreaks(para.join('\n').trimEnd(), depth) });
  }
  return out;
}

// ---------------------------------------------------------------- inline

/** A paragraph: a newline inside it is a line break, the way chat replies are written. */
function lineBreaks(s: string, depth: number): Inline[] {
  return inline(s.replace(/[ \t]+\n/g, '\n'), depth);
}

const PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const BARE_URL = /^(?:https?:\/\/|mailto:)[^\s<>"]*[^\s<>"'.,:;!?*_~)\]]/i;
const DELIMS = ['**', '__', '~~', '*', '_'] as const;
type Delim = (typeof DELIMS)[number];
const KIND: Record<Delim, 'b' | 'i' | 's'> = { '**': 'b', '__': 'b', '~~': 's', '*': 'i', '_': 'i' };
const word = (ch: string | undefined) => !!ch && /[\p{L}\p{N}]/u.test(ch);

export function inline(s: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let text = '';
  const flush = () => { if (text) { out.push({ t: 'text', v: text }); text = ''; } };
  /** Per delimiter, the position from which no closing delimiter exists (searching is never repeated). */
  const noClose = new Map<string, number>();
  /** Characters link parsing may still look at in this text: a reply full of "[" can't make it quadratic. */
  const budget = { left: 4 * s.length + 4096 };
  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;

    if (ch === '\\' && i + 1 < s.length && PUNCT.test(s[i + 1]!)) { text += s[i + 1]; i += 2; continue; }
    if (ch === '\n') { flush(); out.push({ t: 'br' }); i++; continue; }

    if (ch === '`') {
      let n = 1;
      while (s[i + n] === '`') n++;
      const run = '`'.repeat(n);
      const end = noClose.get(run) !== undefined && i >= noClose.get(run)! ? -1 : findRun(s, run, i + n);
      if (end < 0) { noClose.set(run, Math.min(noClose.get(run) ?? Infinity, i)); text += run; i += n; continue; }
      let code = s.slice(i + n, end).replace(/\n/g, ' ');
      if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1);
      flush();
      out.push({ t: 'code', v: code });
      i = end + n;
      continue;
    }

    // [text](url) and ![alt](url): the image becomes a link to it (nothing loads).
    if (ch === '[' || (ch === '!' && s[i + 1] === '[')) {
      const open = ch === '!' ? i + 1 : i;
      const link = linkAt(s, open, budget);
      if (link) {
        const href = safeHref(link.url);
        const label = s.slice(open + 1, link.close);
        const c = depth >= MAX_DEPTH ? [{ t: 'text', v: label } as Inline] : inline(label, depth + 1);
        flush();
        if (href) out.push({ t: 'a', href, c: c.length ? c : [{ t: 'text', v: href }] });
        else out.push(...c);
        i = link.end;
        continue;
      }
    }

    // <https://…> autolinks; anything else in angle brackets is just text.
    if (ch === '<') {
      const m = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(s.slice(i, i + 2048));
      const href = m ? safeHref(m[1]!) : null;
      if (m && href) { flush(); out.push({ t: 'a', href, c: [{ t: 'text', v: m[1]! }] }); i += m[0].length; continue; }
    }

    // Bare URLs (at a word start).
    if ((ch === 'h' || ch === 'H' || ch === 'm' || ch === 'M') && !word(s[i - 1])) {
      const m = BARE_URL.exec(s.slice(i, i + 2048));
      if (m) {
        let url = m[0];
        // A closing parenthesis belongs to the URL only when it closes one the URL opened: "(see https://x.y/a)"
        // leaves the ")" out, ".../Foo_(bar)" keeps it.
        const count = (c: string) => url.split(c).length - 1;
        while (s[i + url.length] === ')' && count('(') > count(')')) url += ')';
        const href = safeHref(url);
        if (href) { flush(); out.push({ t: 'a', href, c: [{ t: 'text', v: url }] }); i += url.length; continue; }
      }
    }

    if (ch === '*' || ch === '_' || ch === '~') {
      let run = 1;
      while (s[i + run] === ch) run++;
      const tries = DELIMS.filter((x) => x[0] === ch && x.length <= run && (ch !== '~' || x.length === 2));
      let done = false;
      for (const d of tries) {
        const next = s[i + d.length];
        // Opens only before a non-space; "_" never inside a word (snake_case stays as written).
        if (depth >= MAX_DEPTH || next === undefined || /\s/.test(next) || (ch === '_' && word(s[i - 1]))) continue;
        const from = i + d.length;
        const known = noClose.get(d);
        const end = known !== undefined && from >= known ? -1 : closer(s, d, from);
        if (end < 0) { noClose.set(d, Math.min(known ?? Infinity, from)); continue; }
        flush();
        out.push({ t: KIND[d], c: inline(s.slice(from, end), depth + 1) });
        i = end + d.length;
        done = true;
        break;
      }
      if (done) continue;
      // Not emphasis: the whole run is text (so long runs are skipped in one step).
      text += ch.repeat(run);
      i += run;
      continue;
    }

    text += ch;
    i++;
  }
  flush();
  return out;
}

/** The next run of exactly `run` backticks at or after `from`, or -1. */
function findRun(s: string, run: string, from: number): number {
  let at = from;
  for (;;) {
    const k = s.indexOf(run, at);
    if (k < 0) return -1;
    let n = run.length;
    while (s[k + n] === '`') n++;
    if (n === run.length && s[k - 1] !== '`') return k;
    at = k + n;
  }
}

/** Where `d` closes, searching from `from`: after a non-space, and for "_" not inside a word. -1 when it doesn't. */
function closer(s: string, d: Delim, from: number): number {
  let at = from;
  for (;;) {
    const k = s.indexOf(d, at);
    if (k < 0) return -1;
    const ch = d[0]!;
    let run = 0;
    while (s[k + run] === ch) run++;
    // A single "*" doesn't close on a "**" (that is a bold of its own) unless the run is long enough for both.
    const fits = d.length === 2 ? run >= 2 : run === 1 || run >= 3;
    const prev = s[k - 1];
    const after = s[k + run];
    if (k > from && fits && prev !== undefined && !/\s/.test(prev) && prev !== '\\' && !(ch === '_' && word(after))) {
      // "**a**" inside a run like "***": close on the last d.length characters of the run.
      return d.length === 1 && run >= 3 ? k + run - 1 : d.length === 2 && run > 2 ? k + run - 2 : k;
    }
    at = k + Math.max(1, run);
  }
}

/** `[label](url "title")` starting at `open` (the "["): where the label closes and the whole link ends. */
function linkAt(s: string, open: number, budget: { left: number }): { close: number; url: string; end: number } | null {
  if (budget.left <= 0) return null;
  const from = open;
  const spent = (k: number) => { budget.left -= Math.max(1, k - from); };
  let depth = 0;
  let close = -1;
  const limit = Math.min(s.length, open + 2000);
  for (let k = open; k < limit; k++) {
    const c = s[k];
    if (c === '\\') { k++; continue; }
    if (c === '\n' && s[k + 1] === '\n') return null;
    if (c === '[') depth++;
    else if (c === ']' && --depth === 0) { close = k; break; }
  }
  if (close < 0 || s[close + 1] !== '(') { spent(close < 0 ? limit : close); return null; }
  let k = close + 2;
  while (s[k] === ' ') k++;
  let url = '';
  if (s[k] === '<') {
    const e = s.indexOf('>', k);
    if (e < 0) return null;
    url = s.slice(k + 1, e);
    k = e + 1;
  } else {
    let paren = 0;
    const start = k;
    while (k < s.length && k < start + 2048) {
      const c = s[k]!;
      if (/\s/.test(c)) break;
      if (c === '(') paren++;
      else if (c === ')') { if (paren === 0) break; paren--; }
      k++;
    }
    url = s.slice(start, k);
  }
  spent(k);
  while (s[k] === ' ') k++;
  // An optional title, which the chat does not show.
  if (s[k] === '"' || s[k] === "'") {
    const q = s[k]!;
    const e = s.indexOf(q, k + 1);
    if (e < 0) return null;
    k = e + 1;
    while (s[k] === ' ') k++;
  }
  if (s[k] !== ')') return null;
  return { close, url, end: k + 1 };
}

/** The plain text of a reply (what a reader sees), for search or a text-only copy. */
export function plain(nodes: readonly Inline[]): string {
  return nodes.map((n) => (n.t === 'text' || n.t === 'code' ? n.v : n.t === 'br' ? '\n' : plain(n.c))).join('');
}
