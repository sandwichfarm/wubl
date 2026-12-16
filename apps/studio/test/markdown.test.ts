import { describe, expect, it } from 'vitest';
import { inline, parse, plain, safeHref, type Block, type Inline } from '../src/agent/markdown.ts';

/** Every link address anywhere in the tree. */
function hrefs(x: readonly (Block | Inline)[] | Block | Inline): string[] {
  if (Array.isArray(x)) return x.flatMap((y) => hrefs(y));
  const n = x as Block | Inline;
  switch (n.t) {
    case 'a': return [n.href, ...hrefs(n.c)];
    case 'p': case 'h': case 'b': case 'i': case 's': return hrefs(n.c as readonly Inline[]);
    case 'quote': return hrefs(n.c);
    case 'list': return n.items.flatMap((it) => hrefs(it.c));
    case 'table': return [...n.head, ...n.rows.flat()].flatMap((c) => hrefs(c));
    default: return [];
  }
}
const text = (s: string) => plain((parse(s)[0] as { c: Inline[] }).c);

describe('markdown: safety', () => {
  it('keeps raw HTML as text', () => {
    const b = parse('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>');
    expect(b).toEqual([
      { t: 'p', c: [{ t: 'text', v: '<script>alert(1)</script>' }] },
      { t: 'p', c: [{ t: 'text', v: '<img src=x onerror=alert(1)>' }] },
    ]);
  });

  it('drops links that are not http, https or mailto, keeping their text', () => {
    for (const url of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:msgbox', 'file:///etc/passwd', '/relative', '//evil.example/x', 'https://ok.example/\u0000x']) {
      const b = parse(`[click](${url})`);
      expect(hrefs(b), url).toEqual([]);
      expect(text(`[click](${url})`)).toContain('click');
    }
    expect(hrefs(parse('<javascript:alert(1)>'))).toEqual([]);
    expect(hrefs(parse('![x](javascript:alert(1))'))).toEqual([]);
  });

  it('links http, https and mailto, and images only as links', () => {
    expect(hrefs(parse('[a](https://wubl.one/x?y=1) [b](http://e.example) [c](mailto:me@example.com)'))).toEqual(['https://wubl.one/x?y=1', 'http://e.example/', 'mailto:me@example.com']);
    expect(parse('![a cat](https://img.example/cat.png)')).toEqual([{ t: 'p', c: [{ t: 'a', href: 'https://img.example/cat.png', c: [{ t: 'text', v: 'a cat' }] }] }]);
    expect(safeHref('https://a.example/"><script>')).toBe('https://a.example/%22%3E%3Cscript%3E');
  });

  it('links bare URLs and autolinks, leaving trailing punctuation out', () => {
    expect(hrefs(parse('See https://wubl.one/docs.'))).toEqual(['https://wubl.one/docs']);
    expect(hrefs(parse('(see https://en.wikipedia.org/wiki/Foo_(bar))'))).toEqual(['https://en.wikipedia.org/wiki/Foo_(bar)']);
    expect(hrefs(parse('<https://wubl.one>'))).toEqual(['https://wubl.one/']);
  });

  it('stays fast on hostile input', () => {
    const cases = ['*'.repeat(10000), '*a '.repeat(5000), '_a '.repeat(5000), '`'.repeat(10000), '`a '.repeat(5000), '['.repeat(10000), '[a](' .repeat(3000), '> '.repeat(5000) + 'x', '- '.repeat(5000) + 'x', '**a '.repeat(5000), '~~'.repeat(5000), 'https://a.b/' + '('.repeat(5000)];
    for (const c of cases) {
      const t0 = performance.now();
      parse(c);
      expect(performance.now() - t0, c.slice(0, 12)).toBeLessThan(400);
    }
  });

  it('stays fast on hostile input at the length cap', () => {
    for (const unit of ['[', '[a](', '*a ', '`a ', '> ', '<a ']) {
      const c = unit.repeat(Math.floor(200_000 / unit.length));
      const t0 = performance.now();
      parse(c);
      expect(performance.now() - t0, unit).toBeLessThan(400);
    }
  });

  it('caps nesting depth', () => {
    const deep = parse('> '.repeat(200) + 'deep');
    let d = 0;
    let b: Block | undefined = deep[0];
    while (b?.t === 'quote') { d++; b = b.c[0]; }
    expect(d).toBeLessThanOrEqual(9);
  });

  it('runs an unclosed fence to the end', () => {
    expect(parse('```js\nconst a = "<b>";\nmore')).toEqual([{ t: 'code', lang: 'js', text: 'const a = "<b>";\nmore' }]);
  });
});

describe('markdown: what chat replies use', () => {
  it('reads emphasis, code and strikethrough', () => {
    expect(inline('**bold** and *it* and _it_ and `x*y` and ~~gone~~')).toEqual([
      { t: 'b', c: [{ t: 'text', v: 'bold' }] }, { t: 'text', v: ' and ' },
      { t: 'i', c: [{ t: 'text', v: 'it' }] }, { t: 'text', v: ' and ' },
      { t: 'i', c: [{ t: 'text', v: 'it' }] }, { t: 'text', v: ' and ' },
      { t: 'code', v: 'x*y' }, { t: 'text', v: ' and ' },
      { t: 's', c: [{ t: 'text', v: 'gone' }] },
    ]);
    expect(inline('***both***')).toEqual([{ t: 'b', c: [{ t: 'i', c: [{ t: 'text', v: 'both' }] }] }]);
  });

  it('leaves snake_case, lone stars and arithmetic alone', () => {
    expect(plain(inline('set_param on my_track_2'))).toBe('set_param on my_track_2');
    expect(inline('2 * 3 * 4')).toEqual([{ t: 'text', v: '2 * 3 * 4' }]);
    expect(inline('\\*not italic\\*')).toEqual([{ t: 'text', v: '*not italic*' }]);
  });

  it('turns single newlines into line breaks inside a paragraph', () => {
    expect(parse('one\ntwo\n\nthree')).toEqual([
      { t: 'p', c: [{ t: 'text', v: 'one' }, { t: 'br' }, { t: 'text', v: 'two' }] },
      { t: 'p', c: [{ t: 'text', v: 'three' }] },
    ]);
  });

  it('reads underlined headings', () => {
    expect(parse('Title\n===\nSub\n---').map((x) => x.t === 'h' && x.level)).toEqual([1, 2]);
  });

  it('reads headings, rules, quotes and code', () => {
    const b = parse('# Title\n## Sub ##\nText\n\n---\n> quoted\n> more\n\n```\n**not bold**\n```\n\n    indented');
    expect(b.map((x) => x.t)).toEqual(['h', 'h', 'p', 'hr', 'quote', 'code', 'code']);
    expect(b[5]).toEqual({ t: 'code', lang: '', text: '**not bold**' });
    expect(b[6]).toEqual({ t: 'code', lang: '', text: 'indented' });
  });

  it('reads lists: bullets, numbers, nesting, tasks', () => {
    const [l] = parse('1. one\n2. two\n   - inner a\n   - inner b\n3. three');
    expect(l!.t).toBe('list');
    if (l!.t !== 'list') return;
    expect(l.ordered).toBe(true);
    expect(l.items).toHaveLength(3);
    expect(l.items[1]!.c.map((x) => x.t)).toEqual(['p', 'list']);
    const [t] = parse('- [x] done\n- [ ] to do');
    expect(t!.t === 'list' && t.items.map((x) => x.task)).toEqual([true, false]);
    // Starts elsewhere than 1, and a paragraph sentence starting with a number is not a list.
    const [s] = parse('4. four\n5. five');
    expect(s!.t === 'list' && s.start).toBe(4);
    expect(parse('Released\n2024. Then more')[0]!.t).toBe('p');
  });

  it('reads tables with alignment', () => {
    const [t] = parse('| Track | Gain |\n|:--|--:|\n| kick | -3 dB |\n| bass \\| sub | -6 dB |');
    expect(t).toEqual({
      t: 'table', align: ['left', 'right'],
      head: [[{ t: 'text', v: 'Track' }], [{ t: 'text', v: 'Gain' }]],
      rows: [[[{ t: 'text', v: 'kick' }], [{ t: 'text', v: '-3 dB' }]], [[{ t: 'text', v: 'bass | sub' }], [{ t: 'text', v: '-6 dB' }]]],
    });
  });
});
