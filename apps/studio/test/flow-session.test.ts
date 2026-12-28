import { expect, it, vi } from 'vitest';
import { BLOCK } from '../src/audio/backend.ts';
import { attach, channel, instrument, playable, rig } from './simulated-studio.ts';

const voice = { id: 'one', kind: 'poly', params: {}, state: 'saved' };

it('holds the initial patch until introduction and never restores a stopped processor', async () => {
  const { studio } = rig(playable(voice));
  const port = channel(voice.id);
  vi.spyOn(studio.host, 'mount').mockResolvedValueOnce(port.handle);
  await studio['mountDevice'](voice);
  studio.restoreState(voice);
  expect(port.send).not.toHaveBeenCalled();
  port.reply(instrument);
  expect(port.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'configure' }));
  port.reply({ type: 'ready' });
  expect(port.send).toHaveBeenLastCalledWith({ type: 'state.set', state: { params: {}, device: 'saved' } });
  port.reply({ type: 'fault', message: 'closed' });
  port.send.mockClear();
  studio.restoreState(voice);
  expect(port.send).not.toHaveBeenCalled();
});

it('does not send a patch to a stopped insert when bypass is lifted', async () => {
  const fx = { id: 'insert', kind: 'fx-saturate', params: { drive: 0.3 } };
  const { studio } = rig(playable(voice, [{ ...fx, bypass: true }]));
  const port = await attach(studio, fx, { ...instrument, role: 'effect' });
  port.reply({ type: 'fault', message: 'closed' });
  port.send.mockClear();
  studio.setProject(playable(voice, [fx]));
  expect(port.send).not.toHaveBeenCalled();
});

it('admits only a report that still belongs to the exact render interval and processor', async () => {
  const { studio } = rig(playable(voice));
  const port = await attach(studio, voice, { ...instrument, reports: true });
  const retained = vi.spyOn(studio.reports, 'add');
  const plan = studio.scheduler.next();
  studio['dispatch'](plan, performance.now());
  const message = {
    type: 'report', t0: plan.t0, frames: BLOCK, dropped: 0,
    entries: [{ kind: 'limited', detail: 'voice limit', frame: plan.t0 }],
    summary: { inferred: 0, adjusted: 0, infeasible: 0, limited: 1 },
  };
  port.reply({ ...message, frames: BLOCK / 2 });
  expect(retained).not.toHaveBeenCalled();
  port.reply(message);
  expect(retained).toHaveBeenCalledOnce();
  studio['jobs'].clear();
  port.reply(message);
  expect(retained).toHaveBeenCalledOnce();
});
