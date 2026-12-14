// Drives the real upstream napplet CLI (PATH, $WUBL_NAPPLET, or Deno + JSR). Dry run only: nothing is uploaded or published.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateSecretKey, nip19 } from 'nostr-tools';
import { describe, expect, it } from 'vitest';
import { resolveNapplet } from '../../packages/cli/src/napplet.ts';

const root = join(import.meta.dirname, '../..');

describe('wubl deploy --dry-run (upstream napplet)', () => {
  it('signs a manifest that carries ["t","wubl"] and ["t","wubl-<role>"]', () => {
    expect(resolveNapplet(), 'napplet CLI not found').not.toBeNull();
    const dir = join(mkdtempSync(join(tmpdir(), 'wubl-deploy-')), 'fx-tape');
    cpSync(join(root, 'devices/fx-tape'), dir, { recursive: true, filter: (s) => !s.includes('node_modules') && !s.includes('.napplet') });
    cpSync(join(root, 'devices/fx-tape/node_modules'), join(dir, 'node_modules'), { recursive: true, dereference: false });
    const out = execFileSync(process.execPath, [join(root, 'packages/cli/bin/wubl.mjs'), 'deploy', dir, '--dry-run', '--json', '--relay', 'wss://relay.example.com', '--server', 'https://blossom.example.com', '--', '--sec', nip19.nsecEncode(generateSecretKey())], { encoding: 'utf8', timeout: 240_000 });
    const report = JSON.parse(out) as { dryRun: boolean; manifests: { signedEvent: { tags: string[][]; kind: number } }[] };
    expect(report.dryRun).toBe(true);
    expect(report.manifests.length).toBeGreaterThan(0);
    for (const m of report.manifests) {
      expect(m.signedEvent.tags).toContainEqual(['t', 'wubl']);
      expect(m.signedEvent.tags).toContainEqual(['t', 'wubl-effect']);
    }
  }, 300_000);
});
