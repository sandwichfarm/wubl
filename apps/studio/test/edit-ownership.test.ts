import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyClip, emptyProject } from '@wubl/engine';
import { sampleInfo } from '../src/samples.ts';
import { Store } from '../src/state.svelte.ts';
import { runTool, TOOLS, ToolError } from '../src/agent/tools.ts';

// Exercise the real history, guards and tool dispatch without opening audio devices or saving a song.
vi.mock('../src/audio/studio.ts', async (original) => ({
  ...await original<typeof import('../src/audio/studio.ts')>(),
  Studio: class {
    audio = { native: false };
    scheduler = { setBpm: vi.fn(), panic: vi.fn(), reorderTracks: vi.fn() };
    setProject = vi.fn();
    syncDevices = vi.fn();
    holdFrozen = vi.fn();
    renderBuffers = vi.fn();
    chainLatency = () => 0;
    subscribe = vi.fn();
  },
}));
vi.mock('../src/samples.ts', async original => ({
  ...await original<typeof import('../src/samples.ts')>(),
  onSamplesChanged: vi.fn(),
  sampleInfo: vi.fn(),
}));

beforeEach(() => {
  const identity = (value: unknown) => value;
  vi.stubGlobal('$state', Object.assign(identity, { raw: identity }));
  vi.stubGlobal('localStorage', { getItem: () => null });
  vi.stubGlobal('window', { setTimeout: vi.fn(), addEventListener: vi.fn() });
  vi.stubGlobal('requestAnimationFrame', vi.fn());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const song = () => new Store(emptyProject(), {} as HTMLElement);
const actors = (s: Store) => s.history.map(row => row.actor);
const fail = () => { throw new ToolError('job failed'); };

function pause() {
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  return {
    wait() {
      started.resolve();
      return gate.promise;
    },
    async during<T>(result: Promise<T>, musician: () => void) {
      expect(await Promise.race([started.promise, result])).toBeUndefined();
      try { musician(); } finally {
        gate.resolve();
        await result; // Finish the call before the test tears down its browser stubs, even if an edit threw.
      }
      return result;
    },
  };
}

// Pause the handler at an exact point. A transport call is allowed to start even in SUGGEST,
// where the edit guard must still reject any attempt by that handler to change the song.
async function during(s: Store, call: (agent: Store, wait: Promise<void>) => Promise<void>, musician: () => void) {
  const hold = pause();
  const transport = TOOLS.find(t => t.name === 'transport')!;
  vi.spyOn(transport, 'run').mockImplementationOnce(async agent => {
    await call(agent, hold.wait());
    return { ok: true };
  });
  return hold.during(runTool(s, 'transport', { action: 'play' }), musician);
}

describe('editing during an agent call', () => {
  it('orders the undo steps by when the edits landed, even across a wait', async () => {
    const s = song();
    const before = s.project;
    const result = await during(s, async (agent, wait) => {
      agent.renameTrack(0, 'ONE');
      await wait;
      agent.renameTrack(2, 'THREE');
    }, () => s.renameTrack(1, 'TWO'));
    expect(result.ok).toBe(true);
    expect(actors(s)).toEqual(['agent', 'you', 'agent']);
    s.undo();
    expect(s.project.tracks[2]?.name).toBe(before.tracks[2]?.name);
    expect(s.project.tracks[1]?.name).toBe('TWO');
    s.undo();
    expect(s.project.tracks[1]?.name).toBe(before.tracks[1]?.name);
    expect(s.project.tracks[0]?.name).toBe('ONE');
    s.undo();
    expect(s.project).toEqual(before);
    s.redo();
    s.redo();
    s.redo();
    expect(s.project.tracks.slice(0, 3).map(t => t.name)).toEqual(['ONE', 'TWO', 'THREE']);
  });

  it.each(['locked', 'assist', 'suggest'] as const)('applies the %s restriction only to the agent', async rule => {
    const s = song();
    if (rule === 'locked') s.setLock(s.project.tracks[0]!.id, true);
    else s.agentMode = rule;
    s.agentScope = [s.project.tracks[1]!.id];
    s.clearHistory();
    const result = await during(s, async (agent, wait) => {
      await wait;
      agent.renameTrack(0, 'AGENT');
    }, () => s.renameTrack(0, 'MINE'));
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(new RegExp(rule, 'i')) });
    expect(s.project.tracks[0]?.name).toBe('MINE');
    expect(actors(s)).toEqual(['you']);
  });

  it('keeps an encoder gesture separate from an agent edit of the same parameter', async () => {
    const s = song();
    const before = s.project;
    await during(s, async (agent, wait) => {
      agent.setBpm(150);
      await wait;
    }, () => {
      s.setBpm(140);
      s.setBpm(135);
    });
    expect(actors(s)).toEqual(['agent', 'you']);
    s.undo();
    expect(s.project.bpm).toBe(150);
    s.undo();
    expect(s.project).toEqual(before);
  });

  it('groups uninterrupted agent edits across a wait', async () => {
    const s = song();
    const before = s.project;
    const result = await during(s, async (agent, wait) => {
      agent.renameTrack(0, 'ONE');
      await wait;
      agent.renameTrack(1, 'TWO');
    }, () => expect(s.undoCount).toBe(1));
    expect(result.ok).toBe(true);
    expect(actors(s)).toEqual(['agent']);
    s.undo();
    expect(s.project).toEqual(before);
  });
});

describe('taking back agent edits', () => {
  it('drops all failed edits from undo and redo, including before a musician edit', async () => {
    const s = song();
    const before = s.project;
    const result = await during(s, async (agent, wait) => {
      agent.renameTrack(0, 'ONE');
      await wait;
      agent.renameTrack(2, 'THREE');
      fail();
    }, () => s.renameTrack(1, 'MINE'));
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('job failed') });
    expect(actors(s)).toEqual(['you']);
    expect(s.proposals).toHaveLength(0);
    const kept = s.project;
    expect(kept.tracks[1]?.name).toBe('MINE');
    expect(kept.tracks[0]).toEqual(before.tracks[0]);
    expect(kept.tracks[2]).toEqual(before.tracks[2]);
    s.undo();
    expect(s.project).toEqual(before);
    s.redo();
    expect(s.project).toEqual(kept);
  });

  it('names a later change to the same value and still rolls back the rest', async () => {
    const s = song();
    const before = s.project;
    const result = await during(s, async (agent, wait) => {
      agent.setBpm(150);
      agent.renameTrack(0, 'ONE');
      await wait;
      fail();
    }, () => s.setBpm(135));
    expect(s.project.bpm).toBe(135);
    expect(s.project.tracks[0]).toEqual(before.tracks[0]);
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/bpm|tempo/i) });
    expect(actors(s)).toEqual(['you']);
    s.undo();
    expect(s.project).toEqual(before);
  });

  it('rejects only the agent changes on either side of the musician edit', async () => {
    const s = song();
    const before = s.project;
    await during(s, async (agent, wait) => {
      agent.renameTrack(0, 'ONE');
      await wait;
      agent.renameTrack(2, 'THREE');
    }, () => s.renameTrack(1, 'MINE'));
    const [proposal] = s.pendingProposals;
    expect(proposal?.tracks).toEqual([before.tracks[0]!.id, before.tracks[2]!.id]);
    expect(await s.rejectProposals([proposal!.id])).toBeNull();
    expect(s.project.tracks[1]?.name).toBe('MINE');
    expect(s.project.tracks[0]).toEqual(before.tracks[0]);
    expect(s.project.tracks[2]).toEqual(before.tracks[2]);
  });

  it('removes only the surviving agent edits when the musician also edited the same tempo', async () => {
    const s = song();
    const before = s.project;
    await during(s, async (agent, wait) => {
      agent.setBpm(150);
      agent.renameTrack(0, 'ONE');
      await wait;
      agent.setBpm(160);
    }, () => s.setBpm(135));
    expect(s.project.bpm).toBe(160);
    expect(await s.rejectProposals(s.pendingProposals.map(p => p.id))).toBeNull();
    expect(s.project.bpm).toBe(135);
    expect(s.project.tracks[0]).toEqual(before.tracks[0]);
  });

  it('keeps edits made while auditioning a proposal, including when rejecting it', async () => {
    const s = song();
    const before = s.project;
    await runTool(s, 'set_track', { track: 1, name: 'LOW' });
    const id = s.pendingProposals[0]!.id;
    expect(s.toggleAudition(id)).toBeNull();
    s.renameTrack(2, 'MINE');
    expect(await s.rejectProposals([id])).toBeNull();
    expect(s.project.tracks[0]).toEqual(before.tracks[0]);
    expect(s.project.tracks[2]?.name).toBe('MINE');
    s.undo();
    expect(s.project.tracks[2]?.name).toBe('MINE');
    expect(s.project.tracks[0]?.name).toBe('LOW');
  });

  it('makes no proposal for a call where only the musician edited', async () => {
    const s = song();
    await during(s, async (_, wait) => wait, () => s.setBpm(90));
    expect(s.pendingProposals).toHaveLength(0);
    expect(actors(s)).toEqual(['you']);
  });
});

describe('undo while a call is open', () => {
  it.each([true, false])('respects a musician undo mid-call (success = %s)', async success => {
    const s = song();
    const before = s.project;
    const result = await during(s, async (agent, wait) => {
      agent.renameTrack(0, 'ONE');
      await wait;
      if (!success) fail();
    }, () => {
      s.renameTrack(1, 'MINE');
      s.undo();
      expect(s.project.tracks[1]).toEqual(before.tracks[1]);
      expect(s.project.tracks[0]?.name).toBe('ONE');
    });
    expect(result.ok).toBe(success);
    expect(s.project.tracks[1]).toEqual(before.tracks[1]);
    expect(s.project.tracks[0]?.name).toBe(success ? 'ONE' : before.tracks[0]?.name);
    s.redo();
    expect(s.project.tracks[1]?.name).toBe('MINE');
    expect(s.project.tracks[0]?.name).toBe(success ? 'ONE' : before.tracks[0]?.name);
  });

  it('restores an earlier redo branch if the call fails without another edit', async () => {
    const s = song();
    const before = s.project;
    s.renameTrack(1, 'MINE');
    s.undo();
    const result = await during(s, async (agent, wait) => {
      agent.renameTrack(0, 'ONE');
      await wait;
      fail();
    }, () => expect(s.project.tracks[0]?.name).toBe('ONE'));
    expect(result.ok).toBe(false);
    expect(s.project).toEqual(before);
    expect(s.redoCount).toBe(1);
    s.redo();
    expect(s.project.tracks[1]?.name).toBe('MINE');
    expect(s.project.tracks[0]).toEqual(before.tracks[0]);
  });

  it('leaves a superseded redo branch discarded when a musician edit split the failed call', async () => {
    const s = song();
    s.renameTrack(2, 'OLD FUTURE');
    s.undo();
    const result = await during(s, async (agent, wait) => {
      agent.renameTrack(0, 'ONE');
      await wait;
      agent.renameTrack(0, 'TWO');
      fail();
    }, () => s.renameTrack(1, 'MINE'));
    expect(result.ok).toBe(false);
    expect(s.redoCount).toBe(0);
    s.redo();
    expect(s.project.tracks[1]?.name).toBe('MINE');
    expect(s.project.tracks[2]?.name).not.toBe('OLD FUTURE');
  });

  it('aborts a stale write after undo without changing the live tempo or resurrecting the first write', async () => {
    const s = song();
    const before = s.project;
    const result = await during(s, async (agent, wait) => {
      agent.renameTrack(0, 'ONE');
      await wait;
      agent.setBpm(150);
    }, () => s.undo());
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/history|undo/i) });
    expect(s.studio.scheduler.setBpm).not.toHaveBeenCalledWith(150);
    expect(s.project).toEqual(before);
    expect(s.pendingProposals).toHaveLength(0);
    expect(s.redoCount).toBe(0);
  });

  it('never restores a failed agent edit from the redo stack', async () => {
    const s = song();
    const before = s.project;
    const result = await during(s, async (agent, wait) => {
      agent.renameTrack(0, 'ONE');
      await wait;
      fail();
    }, () => s.undo());
    expect(result.ok).toBe(false);
    s.redo();
    expect(s.project).toEqual(before);
    expect(s.history).toHaveLength(0);
  });

  it('keeps an agent edit undone while its call finishes', async () => {
    const s = song();
    const before = s.project;
    await during(s, async (agent, wait) => {
      agent.renameTrack(0, 'ONE');
      await wait;
    }, () => s.undo());
    expect(s.project).toEqual(before);
    expect(s.pendingProposals).toHaveLength(0);
  });
});

describe('dry runs', () => {
  it('keeps the musician edit made while a batch dry run is waiting', async () => {
    const s = song();
    const before = s.project;
    const hold = pause();
    const render = s.studio.renderBuffers;
    const setTrack = TOOLS.find(t => t.name === 'set_track')!;
    const run = setTrack.run;
    vi.spyOn(setTrack, 'run').mockImplementationOnce(async (agent, input) => {
      const result = await run(agent, input);
      await hold.wait();
      return result;
    });
    const answer = runTool(s, 'batch_edit', {
      dry_run: true,
      operations: [{ tool: 'set_track', input: { track: 1, name: 'DRY' } }],
    });
    const result = await hold.during(answer, () => {
      expect.soft(s.project).toBe(before);
      expect.soft(s.undoCount).toBe(0);
      expect.soft(s.studio.renderBuffers).toBe(render);
      s.renameTrack(1, 'MINE');
    });
    expect(result).toMatchObject({ ok: true, result: { dry_run: true } });
    expect(s.project.tracks[0]).toEqual(before.tracks[0]);
    expect(s.project.tracks[1]?.name).toBe('MINE');
    expect(actors(s)).toEqual(['you']);
    expect(s.pendingProposals).toHaveLength(0);
    s.undo();
    expect(s.project).toEqual(before);
  });

  it('resolves new tracks, clips and returns inside the draft without changing selection or sending audio', async () => {
    const s = song();
    const before = s.project;
    const operations = [
      { tool: 'track', input: { action: 'add', at: before.tracks.length + 1, name: 'DRY' }, as: 'new' },
      { tool: 'clip', input: { action: 'create', track: '$new.track', slot: 2 } },
      { tool: 'clip', input: { action: 'rename', track: '$new.track', slot: 2, name: 'DRAFT' } },
      { tool: 'returns', input: { action: 'add' }, as: 'bus' },
      { tool: 'set_track', input: { track: '$bus.added', volume_db: -4 } },
    ];
    const result = await runTool(s, 'batch_edit', { dry_run: true, operations });
    expect(result).toMatchObject({ ok: true, result: { results: [
      { track: before.tracks.length + 1 }, { slot: 2 }, { clip: { name: 'DRAFT' } }, { added: 'C' }, { volume_db: -4 },
    ] } });
    expect(s.project).toBe(before);
    expect([s.track, s.scene]).toEqual([0, 0]);
    expect(s.studio.setProject).not.toHaveBeenCalled();
    expect(s.studio.syncDevices).not.toHaveBeenCalled();
    expect(s.history).toEqual([]);
  });

  it('checks freeze and flatten on the draft only, including a busy engine (#75)', async () => {
    const s = song();
    s.editTrack(0, track => ({ ...track, instrument: { id: 'synth', kind: 'poly', params: {} } }));
    s.placeTimelineClip(0, 0, emptyClip());
    const operations = ['freeze', 'flatten'].map(action => ({ tool: 'track', input: { action, track: 1 } }));
    const check = () => runTool(s, 'batch_edit', { dry_run: true, operations });
    expect(await check()).toMatchObject({ ok: true, result: {
      dry_run: true, results: [{ checked_only: true, frozen: true }, { checked_only: true, frozen: false }],
    } });
    s.studio.exporting = true;
    expect(await check()).toMatchObject({ ok: false, error: expect.stringMatching(/busy rendering/) });
    s.studio.exporting = false;
    expect(s.studio.renderBuffers).not.toHaveBeenCalled();
    const flatten = await runTool(s, 'track', { action: 'flatten', track: 1 });
    expect(flatten).toMatchObject({ ok: false, error: expect.stringMatching(/not frozen/) });
  });

  it.each([['settings', 'set'], ['sample', 'delete'], ['transport', 'play'], ['module_health', 'recover']])(
    'refuses a dry run that would change %s outside the song', async (tool, action) => {
      const s = song();
      const operations = [{ tool, input: { action } }];
      const result = await runTool(s, 'batch_edit', { dry_run: true, operations });
      expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/dry run can't undo/) });
      expect(s.history).toEqual([]);
    },
  );

  it('checks agent permissions on draft changes without losing redo', async () => {
    const s = song();
    s.setLock(s.project.tracks[0]!.id, true);
    s.renameTrack(2, 'MINE');
    s.undo();
    const before = s.project;
    const operations = [
      { tool: 'set_track', input: { track: 2, name: 'DRAFT' } },
      { tool: 'set_track', input: { track: 1, name: 'LOCKED' } },
    ];
    const result = await runTool(s, 'batch_edit', { dry_run: true, operations });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/operation 2.*locked/) });
    expect(s.project).toBe(before);
    expect(s.redoCount).toBe(1);
    s.redo();
    expect(s.project.tracks[2]?.name).toBe('MINE');
  });
});

describe('delayed agent edits', () => {
  it.each(['freeze', 'sample'] as const)('attributes a completed %s to the agent', async operation => {
    const s = song();
    const hold = pause();
    const pending = operation === 'freeze' ? freezeTrack(s, hold.wait) : placeSample(s, hold.wait);
    const result = await hold.during(pending, () => s.renameTrack(1, 'MINE'));
    expect(result).toMatchObject({ ok: true, result: { ok: true } });
    expect(actors(s)).toEqual(['you', 'agent']);
    expect(s.pendingProposals[0]?.tracks).toEqual([s.project.tracks[0]!.id]);
    const track = s.project.tracks[0]!;
    if (operation === 'freeze') expect(track.frozen).toBeDefined();
    else expect(track.slots[0]?.audio).toBeDefined();
    s.undo();
    expect(s.project.tracks[0]?.frozen).toBeUndefined();
    expect(s.project.tracks[0]?.slots[0]).toBeNull();
    expect(s.project.tracks[1]?.name).toBe('MINE');
  });

  it('preserves redo when the musician undoes a change before the agent writes', async () => {
    const s = song();
    const before = s.project;
    s.renameTrack(1, 'MINE');
    const hold = pause();
    const result = await hold.during(placeSample(s, hold.wait), () => s.undo());
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/history|undo/i) });
    expect(s.project).toEqual(before);
    expect(s.pendingProposals).toHaveLength(0);
    expect(s.redoCount).toBe(1);
    s.redo();
    expect(s.project.tracks[1]?.name).toBe('MINE');
    expect(s.project.tracks[0]?.slots[0]).toBeNull();
  });

  it.each(['freeze', 'sample'] as const)('checks a lock added while waiting for a %s', async operation => {
    const s = song();
    const hold = pause();
    const pending = operation === 'freeze' ? freezeTrack(s, hold.wait) : placeSample(s, hold.wait);
    const id = s.project.tracks[0]!.id;
    const result = await hold.during(pending, () => s.setLock(id, true));
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/locked/) });
    expect(s.isLocked(id)).toBe(true);
    expect(actors(s)).toEqual(['you']);
    expect(s.project.tracks[0]?.frozen).toBeUndefined();
    expect(s.project.tracks[0]?.slots[0]).toBeNull();
  });
});

function freezeTrack(s: Store, wait: () => Promise<void>) {
  s.editTrack(0, track => ({ ...track, instrument: { id: 'synth', kind: 'poly', params: {} } }));
  s.placeTimelineClip(0, 0, emptyClip());
  s.clearHistory();
  vi.mocked(s.studio.renderBuffers).mockImplementationOnce(async () => {
    await wait();
    return { frames: 480, bodyFrames: 480, sampleRate: 48000, pcm: [new Float32Array(960)], skipped: [], reports: [] };
  });
  return runTool(s, 'track', { action: 'freeze', track: 1 });
}

function placeSample(s: Store, wait: () => Promise<void>) {
  const sample = 'sha256:' + 'b'.repeat(64);
  vi.mocked(sampleInfo).mockImplementationOnce(async id => {
    await wait();
    return { id, name: 'KICK', frames: 48000, seconds: 1, bytes: 384000, created: 0 };
  });
  return runTool(s, 'clip', { action: 'audio', track: 1, slot: 1, sample });
}
