import { expect, it, vi } from 'vitest';
import { torusBody, torusScene } from '@wubl/device-torus/performance';
import { BUS_FX, emptyClip, MASTER_CHAIN, PPQ, TICKS_PER_BAR as BAR, type Clip } from '@wubl/engine';
import { groupMembers, ungroup } from '../src/edit.ts';
import { describeChange } from '../src/history.ts';
import { song } from './agent-session.ts';

it('trims Torus at the clip meter boundary independently in Groove and on a moved timeline copy', () => {
  const s = song(), end = 3 * PPQ;
  const clip: Clip = {
    ...emptyClip('ORBIT', 2), meter: { beats: 3, unit: 4 },
    notes: [0, end].map(tick => ({ tick, pitch: 60, dur: PPQ, vel: 1 })),
    torus: { mode: 'reset', initial: torusScene(), events: [
      { id: 'keep', tick: end - 1, action: 'spawn', body: torusBody() },
      { id: 'cut', tick: end, action: 'drop', body: torusBody() },
    ] },
  };
  s.setClip(0, 0, clip);
  s.placeClip(0, 0, 0);
  const id = s.selectedRegion!.id;
  s.makeRegionUnique(0, id);
  s.dropRegion(0, id, { track: 1, start: BAR }, false);
  s.setClipBars(1);
  expect(s.arrangement.lanes[0]).toEqual([]);
  expect(s.selectedRegion).toMatchObject({ startTick: BAR, clip: { lengthTicks: end } });
  expect(s.selectedClip?.notes).toHaveLength(1);
  expect(s.selectedClip?.torus?.events.map(e => e.id)).toEqual(['keep']);
  expect(s.selectedTrack.slots[0]).toBeNull();
  expect(s.project.tracks[0]!.slots[0]).toBe(clip);
  s.selectRegion(1, null);
  s.track = 0;
  s.setClipBars(1);
  expect(s.selectedClip?.torus?.events.map(e => e.id)).toEqual(['keep']);
  expect(s.sceneBars(0)).toBe(1);
  s.setClip(1, 0, emptyClip('FOUR'));
  expect(s.sceneBars(0)).toBe(4 / 3);
});

it('preserves the outer mix when dissolving a nested group', () => {
  const s = song(), initial = s.project;
  expect(s.groupTracks([0, 1], 'DRUMS')).toBe(0);
  expect(s.groupTracks([0, 3], 'RHYTHM')).toBe(0);
  expect(describeChange(initial, s.project)).toBe('add tracks');
  expect(groupMembers(s.project, 0)).toEqual([1, 2, 3, 4]);
  expect(ungroup(s.project, 2)).toBe('that is not a group');
  const next = ungroup(s.project, 1);
  if (typeof next === 'string') throw new Error(next);
  expect(groupMembers(next, 0)).toEqual([1, 2, 3]);
  expect(next.tracks.slice(1, 4).map(t => t.id)).toEqual(initial.tracks.slice(0, 3).map(t => t.id));
});

it('copies an instrument into the first free track and excludes feedback from its sidechain choices', () => {
  const s = song();
  s.addDevice('poly');
  const original = s.selectedTrack.instrument!;
  s.duplicateModule(0, 0);
  expect(s.track).toBe(1);
  expect(s.selectedTrack.instrument?.kind).toBe('poly');
  expect(s.selectedTrack.instrument?.id).not.toBe(original.id);
  expect(s.setSidechain(1, 0)).toBe(true);
  expect(s.sidechainOf(1)).toEqual({ kind: 'track', track: 0 });
  expect(s.sidechainChoices(0)[1]).toBe(false);
  expect(s.setSidechain(0, 1)).toBe(false);
  expect(s.sidechainOf(0)).toBeNull();
});

it('replaces only the last effect of a full master chain and resets its selection on clear', () => {
  const s = song();
  s.addDevice('poly', MASTER_CHAIN);
  expect(s.status).toContain('takes effects only');
  s.selectBus(MASTER_CHAIN);
  for (let i = 0; i < BUS_FX; i++) s.addDevice('fx-eq');
  const full = s.chainView().effects;
  s.addDevice('fx-limit');
  expect(s.chainView().effects.slice(0, -1)).toEqual(full.slice(0, -1));
  expect(s.chainView().effects.at(-1)?.kind).toBe('fx-limit');
  expect(s.deviceSlot).toBe(BUS_FX);
  s.clearChain(MASTER_CHAIN);
  expect(s.deviceSlot).toBe(1);
  expect(s.chainView().effects).toEqual([]);
  s.undo();
  expect(s.chainView().effects).toHaveLength(BUS_FX);
});

it('wraps keyboard focus through visible panes when the editor is maximised', () => {
  const s = song();
  s.usePreset('COMPOSE');
  expect(s.panes).toEqual(['left', 'centre', 'bottom', 'right']);
  s.cycleFocus(1);
  expect(s.focus).toBe('bottom');
  s.setLayout(l => ({ ...l, bottom: { ...l.bottom, max: true } }));
  expect(s.panes).toEqual(['bottom', 'right']);
  s.cycleFocus(-1);
  expect(s.focus).toBe('right');
  s.cycleFocus(1);
  expect(s.focus).toBe('bottom');
});

it('keeps a rejected proposal reversible after a conflicting rename and an unrelated edit', async () => {
  const s = song();
  const proposal = await s.transact(writer => {
    writer.renameTrack(0, 'LEAD');
    return writer.recordProposal('rename', { name: 'LEAD' });
  }, { actor: 'agent' });
  expect(await s.rejectProposals([proposal!.id])).toBeNull();
  s.renameTrack(1, 'BASS');
  s.renameTrack(0, 'PAD');
  s.undoDecision();
  expect(s.selectedTrack.name).toBe('PAD');
  expect(s.decisionCount).toBe(1);
  expect(s.pendingProposals).toEqual([]);
  s.undo();
  s.undoDecision();
  expect(s.project.tracks.slice(0, 2).map(t => t.name)).toEqual(['LEAD', 'BASS']);
  expect(s.history.at(-1)?.label).toBe('undo reject');
  expect(s.pendingProposals.map(p => p.id)).toEqual([proposal!.id]);
  expect(s.decisionCount).toBe(0);
});

it('toggles the existing loop bounds when no region is selected', () => {
  const s = song();
  const loop = { on: false, startTick: BAR, endTick: 3 * BAR };
  s.setLoop(() => loop);
  s.loopSelection();
  expect(s.arrangement.loop).toEqual({ ...loop, on: true });
  s.loopSelection();
  expect(s.arrangement.loop).toEqual(loop);
});

it('does not claim a tempo point moved when only the list was copied', () => {
  const s = song();
  s.addTempo(BAR, 100);
  const arr = s.arrangement;
  s.edit(p => ({ ...p, arrangement: { ...arr, tempo: [...arr.tempo!] } }));
  expect(s.history.at(-1)?.label).toBe('tempo points');
});

it('removes a single marker by position even when two have the same name', () => {
  const s = song();
  s.addMarker(BAR, 'BREAK');
  s.addMarker(3 * BAR, 'BREAK');
  const before = s.arrangement.markers;
  s.removeMarker(BAR);
  expect(s.arrangement.markers).toEqual([{ tick: 3 * BAR, name: 'BREAK' }]);
  s.undo();
  expect(s.arrangement.markers).toEqual(before);
});

it('shortens an unselected clip in its own meter and keeps the editor on the original slot', () => {
  const s = song();
  const selected = emptyClip('INTRO');
  const end = 3 * PPQ;
  const clip: Clip = {
    ...emptyClip('WALTZ', 2), meter: { beats: 3, unit: 4 },
    notes: [end - PPQ, end].map(tick => ({ tick, pitch: 60, dur: PPQ, vel: 1 })),
  };
  s.setClip(0, 0, selected);
  s.setClip(1, 2, clip);
  const before = s.project;
  s.setClipBarsAt(1, 1, 1);
  expect(s.project).toBe(before);
  s.setClipBarsAt(1, 2, 1);
  expect(s.project.tracks[1]!.slots[2]).toMatchObject({ lengthTicks: end, notes: [clip.notes[0]] });
  expect(s.selectedClip).toBe(selected);
  s.undo();
  expect(s.project).toBe(before);
});

it('swaps just one module, retaining its identity and clamping saved values to the new ranges', () => {
  const s = song();
  s.studio.scheduler.param = vi.fn();
  const params = { gain: 2, pan: -2, shape: 0.4, retired: 1 };
  const module = { id: 'one', kind: 'poly', params };
  const other = { ...module, id: 'two' };
  s.editTrack(0, t => ({ ...t, instrument: module }));
  s.editTrack(1, t => ({ ...t, instrument: other }));
  const before = s.project;
  const specs = ['gain', 'pan', 'shape'].map(id => ({ id, name: id, min: -1, max: 1, default: 0 }));
  expect(s.swapModule(module.kind, 'keys', specs, module.id)).toEqual({ swapped: 1, dropped: ['retired'] });
  expect(s.selectedTrack.instrument).toEqual({ id: 'one', kind: 'keys', pin: s.builtinPin('keys'), params: { gain: 1, pan: -1, shape: 0.4 } });
  expect(s.project.tracks[1]!.instrument).toBe(other);
  s.undo();
  expect(s.project).toBe(before);
  expect(s.studio.scheduler.param).toHaveBeenCalledWith(module.id, 'retired', 1);
});

it('removes a numbered master effect, resets selection and ignores the instrument slot', () => {
  const s = song();
  s.selectBus(MASTER_CHAIN);
  s.addDevice('fx-eq');
  s.addDevice('fx-limit');
  const before = s.chainView().effects;
  expect(s.deviceSlot).toBe(2);
  s.removeDevice(MASTER_CHAIN, 0);
  expect(s.chainView().effects).toEqual(before);
  expect(s.deviceSlot).toBe(2);
  s.removeDevice(MASTER_CHAIN, 1);
  expect(s.chainView().effects).toEqual([before[1]]);
  expect(s.deviceSlot).toBe(1);
  s.undo();
  expect(s.chainView().effects).toEqual(before);
});

it('averages tap intervals and starts a fresh tempo after a pause', () => {
  const s = song();
  const time = vi.spyOn(performance, 'now');
  const tap = (ms: number) => { time.mockReturnValue(ms); s.tap(); };
  const initial = s.project.bpm;
  tap(0);
  expect(s.project.bpm).toBe(initial);
  tap(600);
  expect(s.project.bpm).toBe(100);
  tap(1000);
  expect(s.project.bpm).toBe(120);
  tap(3100);
  expect(s.project.bpm).toBe(120);
  tap(3850);
  expect(s.project.bpm).toBe(80);
  expect(s.studio.scheduler.setBpm).toHaveBeenLastCalledWith(80);
});
