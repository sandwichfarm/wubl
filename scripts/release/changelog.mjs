// The root CHANGELOG.md: one section per release, gathered from the changelogs Changesets writes
// for each package of the fixed group (.changeset/config.json). A changeset that names several
// packages appears once, under its biggest bump, and the "Updated dependencies" lists are left out.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, readJson } from './packages.mjs';

export const CHANGELOG = join(ROOT, 'CHANGELOG.md');
const KINDS = ['Major', 'Minor', 'Patch'];

/** Directories of the fixed group's packages (packages/* and apps/*), by name. */
function groupDirs() {
  const [group = []] = readJson(join(ROOT, '.changeset/config.json')).fixed ?? [];
  const dirs = [];
  for (const parent of ['packages', 'apps']) {
    for (const d of readdirSync(join(ROOT, parent), { withFileTypes: true })) {
      const pkg = join(ROOT, parent, d.name, 'package.json');
      if (d.isDirectory() && existsSync(pkg) && group.includes(readJson(pkg).name)) dirs.push(join(ROOT, parent, d.name));
    }
  }
  return dirs;
}

/** The body of `## <version>` in a changelog, or undefined. */
export function section(text, version) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.trim() === `## ${version}`);
  if (start < 0) return undefined;
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
}

/** `### Minor Changes` blocks → [{ kind, text }], one per top-level bullet. */
function entries(body) {
  const out = [];
  let kind;
  let current;
  for (const line of body.split('\n')) {
    const heading = /^### (\w+) Changes/.exec(line);
    if (heading) { kind = heading[1]; current = undefined; continue; }
    if (!kind) continue;
    if (line.startsWith('- ')) { current = { kind, text: line }; out.push(current); continue; }
    if (current && (line.startsWith(' ') || line === '')) current.text += '\n' + line;
  }
  return out
    .map((e) => ({ ...e, text: e.text.trimEnd() }))
    .filter((e) => !/^- Updated dependencies\b/.test(e.text));
}

/** Every distinct entry of `version` across the fixed group, each under its biggest bump. */
export function collect(version) {
  const seen = new Map();
  for (const d of groupDirs()) {
    const file = join(d, 'CHANGELOG.md');
    if (!existsSync(file)) continue;
    const body = section(readFileSync(file, 'utf8'), version);
    if (body === undefined) continue;
    for (const e of entries(body)) {
      const prev = seen.get(e.text);
      if (!prev || KINDS.indexOf(e.kind) < KINDS.indexOf(prev.kind)) seen.set(e.text, e);
    }
  }
  return [...seen.values()];
}

export function render(list) {
  return KINDS.map((kind) => {
    const items = list.filter((e) => e.kind === kind);
    return items.length ? `### ${kind} Changes\n\n${items.map((e) => e.text).join('\n')}\n` : '';
  }).filter(Boolean).join('\n');
}
