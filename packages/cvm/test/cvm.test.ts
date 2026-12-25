import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { contract, frameIdea, IDEA_LIMIT, makeModule, type CvmCaller } from '../src/index.ts';

const HTML = '<!doctype html><html><head></head><body>module</body></html>';
const SHA = createHash('sha256').update(HTML).digest('hex');

function fakeCvm(over: Partial<Record<string, Record<string, unknown>>> = {}) {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const results: Record<string, Record<string, unknown>> = {
    service_info: { available: true, actionCeilingSat: 200 },
    funded_admission: { status: 'accepted', admissionReference: 'adm-1' },
    start_session: { status: 'completed', code: 'ACTION_COMMITTED', sessionId: 's-1', artifactId: 'a-1', confirmedSpend: '120' },
    development_publication: { files: [{ path: 'index.html', sha256: SHA, url: 'https://blossom.test/' + SHA }] },
    ...over,
  };
  const call: CvmCaller = async (tool, args) => { calls.push({ tool, args }); return results[tool]!; };
  const fetch = async (url: string) => ({ ok: url.endsWith(SHA), status: 200, arrayBuffer: async () => new TextEncoder().encode(HTML).buffer as ArrayBuffer });
  return { calls, call, fetch };
}

describe('@wubl/cvm', () => {
  it.each(['instrument', 'effect'] as const)('frames a %s for the injected FLOW API', (role) => {
    const prompt = contract(role);
    expect(prompt).toContain('{"required":["flow"],"optional":[]}');
    expect(prompt).toContain('window.napplet.flow.onOpened');
    expect(prompt).toContain('format "wubl.device", ticksPerSecond 48000, capacity 256');
    expect(prompt).toContain('h.signal({type:"hello",transport:"flow",protocol:"0.6.0"');
    expect(prompt).toContain('h.onSignal');
    expect(prompt).toContain('h.onPull');
    expect(prompt).toContain('t0===p.start and frames===p.length');
    expect(prompt).toContain('h.fail(p.id');
    expect(prompt).toContain('h.reply(p.id,{type:"block",t0,frames,pcm');
    expect(prompt).toContain('Float32Array(frames*2)');
    expect(prompt).not.toMatch(/NAP-INC|napplet\.inc|@napplet\/|@wubl\//);
    if (role === 'effect') expect(prompt).toContain('input (absent means silence)');
  });

  it.each(['instrument', 'effect'] as const)('keeps the existing idea budget for a %s', (role) => {
    const prompt = contract(role);
    const room = IDEA_LIMIT - prompt.length;
    // A description accepted by the 0.31.0 CLI must still fit with the new contract.
    expect(room).toBeGreaterThanOrEqual(role === 'instrument' ? 1973 : 1972);
    const idea = 'x'.repeat(room);
    expect(frameIdea(' ' + idea + ' ', role)).toBe(prompt + idea);
    expect(() => frameIdea(idea + 'x', role)).toThrow(/room for/);
    expect(() => frameIdea('  ', role)).toThrow(/describe/);
  });

  it('runs service_info → funded_admission → start_session → preview files, and verifies the bytes', async () => {
    const f = fakeCvm();
    const m = await makeModule(f.call, { idea: 'a warm FM bell', role: 'instrument', fetch: f.fetch });
    expect(f.calls.map((c) => c.tool)).toEqual(['service_info', 'funded_admission', 'start_session', 'development_publication']);
    const [, adm, start, prev] = f.calls;
    expect(adm!.args).toMatchObject({ requestedCap: '200', unit: 'sat' });
    expect(start!.args).toMatchObject({ admissionReference: 'adm-1', maximum: '200' });
    expect(start!.args.idea).toBe(contract('instrument') + 'a warm FM bell');
    expect(Object.keys(start!.args).sort()).toEqual(['admissionReference', 'idea', 'idempotencyKey', 'maximum']);
    expect(adm!.args.idempotencyKey).not.toBe(start!.args.idempotencyKey);
    expect(prev!.args).toEqual({ action: 'preview', sessionId: 's-1', artifactId: 'a-1' });
    expect(m).toMatchObject({ html: HTML, sha256: SHA, sessionId: 's-1', artifactId: 'a-1', spend: '120' });
  });

  it('refuses bytes that do not match the hash the CVM verified', async () => {
    const f = fakeCvm({ development_publication: { files: [{ path: 'index.html', sha256: 'f'.repeat(64), url: 'https://blossom.test/' + SHA }] } });
    await expect(makeModule(f.call, { idea: 'x', role: 'effect', fetch: f.fetch })).rejects.toThrow(/does not match/);
  });

  it('surfaces admission and generation failures without retrying', async () => {
    const poor = fakeCvm({ funded_admission: { status: 'denied', code: 'INSUFFICIENT_FUNDS' } });
    await expect(makeModule(poor.call, { idea: 'x', role: 'effect', fetch: poor.fetch })).rejects.toThrow(/fund the account/);
    expect(poor.calls.map((c) => c.tool)).not.toContain('start_session');
    const broken = fakeCvm({ start_session: { status: 'failed', code: 'WORKER_OR_ARTIFACT_FAILED' } });
    await expect(makeModule(broken.call, { idea: 'x', role: 'effect', fetch: broken.fetch })).rejects.toThrow(/WORKER_OR_ARTIFACT_FAILED/);
    const low = fakeCvm();
    await expect(makeModule(low.call, { idea: 'x', role: 'effect', maximum: 10, fetch: low.fetch })).rejects.toThrow(/below/);
  });
});
