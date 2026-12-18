import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentPanel } from '../src/agent/state.svelte.ts';

function session(projectReady: Promise<void>, reopened = false) {
  let openId: string | null = null;
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'wubl.openProject' ? openId : null });
  const conversation = {
    busy: false,
    entries: reopened ? [{ kind: 'user', text: 'a previous message' }] : [],
    meta: { project: reopened ? 'original' : null, projectName: reopened ? 'Original song' : '' },
    send: vi.fn(),
  };
  const panel = {
    active: { id: 'local', provider: 'ollama' },
    current: conversation,
    status: () => 'ready',
    keyOf: () => Promise.resolve(''),
    paused: [],
    store: { projectReady, project: { name: 'Current song' } },
  };
  return {
    conversation,
    setOpen: (id: string) => { openId = id; },
    send: () => AgentPanel.prototype.send.call(panel as unknown as AgentPanel, 'Make a bassline.'),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('assigning agent conversation projects', () => {
  it('waits for the initial project before sending the first message', async () => {
    const startup = Promise.withResolvers<void>();
    const s = session(startup.promise);
    const sent = s.send();
    await Promise.resolve();
    expect(s.conversation.send).not.toHaveBeenCalled();

    s.setOpen('first-project');
    startup.resolve();
    await sent;
    expect(s.conversation.meta).toEqual({ project: 'first-project', projectName: 'Current song' });
    expect(s.conversation.send).toHaveBeenCalledOnce();
  });

  it('can send after startup settles without creating a project', async () => {
    const s = session(Promise.resolve());
    await s.send();
    expect(s.conversation.meta).toEqual({ project: null, projectName: 'Current song' });
    expect(s.conversation.send).toHaveBeenCalledOnce();
  });

  it('leaves a resumed conversation under its original project', async () => {
    const startup = Promise.withResolvers<void>();
    const s = session(startup.promise, true);
    s.setOpen('another-project');
    await s.send();
    expect(s.conversation.meta).toEqual({ project: 'original', projectName: 'Original song' });
    expect(s.conversation.send).toHaveBeenCalledOnce();
  });
});
