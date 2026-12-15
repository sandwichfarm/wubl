import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PARITY, renderParity } from '../src/agent/parity.ts';

// The tool files are read as text: importing them would start the studio.
const dir = join(import.meta.dirname, '../src/agent');
const sources = readdirSync(dir).filter((f) => /^tools.*\.ts$/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8'));
const all = sources.join('\n');
const tools = new Set([...all.matchAll(/^\s{4}name: '([a-z_]+)',$/gm)].map((m) => m[1]!));
const doc = join(import.meta.dirname, '../../../docs/parity.md');

describe('human ↔ agent parity', () => {
  it('finds the tools', () => {
    expect(tools.size).toBeGreaterThan(20);
    expect(tools.has('get_session')).toBe(true);
  });

  it('names only tools and actions that exist', () => {
    for (const r of PARITY) {
      if (!r.tool) { expect(r.why, `${r.action}: no tool and no reason`).toBeTruthy(); continue; }
      const [name, action] = r.tool.split('.');
      expect(tools.has(name!), `${r.action}: no tool ${name}`).toBe(true);
      if (action) expect(all.includes(`'${action}'`), `${r.action}: ${name} has no action ${action}`).toBe(true);
    }
  });

  it('lists every tool', () => {
    const used = new Set(PARITY.flatMap((r) => (r.tool ? [r.tool.split('.')[0]!] : [])));
    expect([...tools].filter((t) => !used.has(t))).toEqual([]);
  });

  it('docs/parity.md is the table', () => {
    const want = renderParity();
    if (process.env.UPDATE_PARITY) writeFileSync(doc, want);
    expect(readFileSync(doc, 'utf8')).toBe(want);
  });
});
