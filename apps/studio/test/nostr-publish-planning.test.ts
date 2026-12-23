import './nostr/no-network.ts';
import { describe, expect, it, vi } from 'vitest';
import { assetKey } from '../src/nostr/ledger.ts';
import type { ProjectSources } from '../src/nostr/project-assets.ts';
import { host, installPublishing, local, notify, publishing, ready } from './nostr/publishing.ts';

installPublishing();
const preset = assetKey.preset('keys', 'WARM');
const parts = new Set([preset]);

describe('Publishing preview freshness', () => {
  it('keeps a dry run that already includes a pending edit', async () => {
    await ready();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    host.project = { ...host.project, name: 'Night tram' };
    notify();
    const preview = await publishing.dryRun(parts);
    expect(preview?.plan.song?.title).toBe('Night tram');
    host.sources.mockClear();
    await vi.advanceTimersByTimeAsync(1);
    expect(host.sources).not.toHaveBeenCalled();
    expect(publishing.dry).toBe(preview);
    host.project = { ...host.project, name: 'Day tram' };
    notify();
    await vi.advanceTimersByTimeAsync(1);
    expect(host.sources).toHaveBeenCalledTimes(1);
    expect(publishing.dry).toBeNull();
    expect(publishing.plan?.song?.title).toBe('Day tram');
  });

  it('keeps a completed dry run when a slower lookup for the same project finishes', async () => {
    await ready();
    const first = Promise.withResolvers<ProjectSources>();
    host.sources.mockReturnValueOnce(first.promise);
    const earlier = publishing.refresh();
    const preview = await publishing.dryRun(parts);
    expect(preview?.events.map(event => event.key)).toEqual([preset]);
    first.resolve(local);
    expect(await earlier).toBeNull();
    expect(publishing.dry).toBe(preview);
    expect(publishing.planning).toBe(false);
  });

  it('ignores a superseded error while a newer refresh is still pending', async () => {
    await ready();
    const first = Promise.withResolvers<ProjectSources>();
    const second = Promise.withResolvers<ProjectSources>();
    host.sources.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const earlier = publishing.refresh();
    const current = publishing.refresh();
    first.reject(new Error('old lookup'));
    expect(await earlier).toBeNull();
    expect(publishing.error).toBeNull();
    expect(publishing.planning).toBe(true);
    second.resolve(local);
    expect(await current).not.toBeNull();
    expect(publishing.planning).toBe(false);
  });
});
