import { describe, expect, it } from 'vitest';
import { diagnose, LevelWindow, toDb, type ChainLevels, type StageLevel } from '../src/audio/levels.ts';

const st = (chain: number, title: string, db: number | null, more: Partial<StageLevel> = {}): StageLevel => ({ chain, title, db, running: true, ...more });
const track = (stages: StageLevel[], more: Partial<ChainLevels> = {}): ChainLevels => ({
  notes: 4, stages, pre_fader_db: stages.at(-1)?.db ?? null, post_fader_db: stages.at(-1)?.db ?? null,
  fader: { mute: false, soloedElsewhere: false, volume_db: 0 }, ...more,
});

describe('levels', () => {
  it('measures peaks and converts to dBFS', () => {
    const w = new LevelWindow();
    w.stage(2, 0, new Float32Array([0.1, -0.5, 0.25, 0]));
    w.stage(2, 0, new Float32Array([0.2, 0.2]));
    w.meters([0, 0.3], [0.1, 0.2]);
    w.meters([0.4, 0.1], [0.05, 0.5]);
    expect(w.stages.get('2:0')).toBe(0.5);
    expect(w.strips).toEqual([0.4, 0.3]);
    expect(w.master).toEqual([0.1, 0.5]);
    expect(w.ticks).toBe(2);
    w.chainsDone = true;
    w.stage(2, 0, new Float32Array([0.9]));
    w.meters([0.6], [0, 0]);
    expect(w.stages.get('2:0')).toBe(0.5);
    expect(w.strips[0]).toBe(0.6);
    expect(toDb(1)).toBe(0);
    expect(toDb(0.5)).toBe(-6);
    expect(toDb(0)).toBeNull();
    expect(toDb(1e-6)).toBeNull();
  });

  it('names the effect that turns sound into silence', () => {
    const d = diagnose(track([st(0, 'POLY', -9), st(1, 'FILTER', null)]), true);
    expect(d).toMatch(/lost at chain 1 \(FILTER\).*-9 dB in.*silence out/);
  });

  it('names an effect that takes most of the level off', () => {
    expect(diagnose(track([st(0, 'POLY', -6), st(1, 'FILTER', -58)]), true)).toMatch(/lost at chain 1 \(FILTER\).*52 dB down/);
    expect(diagnose(track([st(0, 'POLY', -6), st(1, 'FILTER', -20), st(2, 'DELAY', -21)]), true)).toMatch(/FILTER \(chain 1\) takes 14 dB off/);
  });

  it('blames the module that cut the most when the track ends up too quiet to hear', () => {
    const d = diagnose(track([st(0, 'POLY', -13.9), st(1, 'FILTER', -36.7)], { post_fader_db: -44.7 }), true);
    expect(d).toMatch(/too quiet to hear \(-44.7 dB after the fader\), mostly because of chain 1 \(FILTER\): -13.9 dB in, -36.7 dB out \(23 dB down\)/);
    expect(diagnose(track([st(0, 'POLY', -30)], { post_fader_db: -58 }), true)).toMatch(/very quiet after the fader.*raise/);
  });

  it('skips bypassed effects and flags stopped ones', () => {
    expect(diagnose(track([st(0, 'POLY', -6), st(1, 'FILTER', null, { bypassed: true }), st(2, 'DELAY', -7)]), true)).toBeNull();
    expect(diagnose(track([st(0, 'POLY', -6), st(1, 'FILTER', null, { running: false, status: 'stopped' }), st(2, 'DELAY', -7)]), true)).toMatch(/FILTER \(chain 1\) is stopped and skipped/);
  });

  it('tells an instrument that got no notes from one that got notes and stayed silent', () => {
    expect(diagnose(track([st(0, 'POLY', null)], { notes: 0 }), true)).toMatch(/no notes reached/);
    expect(diagnose(track([st(0, 'POLY', null)], { notes: 3 }), true)).toMatch(/3 notes reached POLY but it put out silence/);
    expect(diagnose(track([st(0, 'POLY', -52)], { notes: 2 }), true)).toMatch(/2 notes reached POLY but it put out only -52 dB, too quiet to hear: check its own settings \(its filter cutoff/);
    expect(diagnose(track([st(0, 'POLY', null, { running: false, status: 'stopped' })]), true)).toMatch(/not running \(stopped\)/);
  });

  it('blames the fader when the chain is loud but the strip is silent', () => {
    const loud = [st(0, 'POLY', -6)];
    expect(diagnose(track(loud, { post_fader_db: null, fader: { mute: true, soloedElsewhere: false, volume_db: 0 } }), true)).toMatch(/muted/);
    expect(diagnose(track(loud, { post_fader_db: null, fader: { mute: false, soloedElsewhere: true, volume_db: 0 } }), true)).toMatch(/another track is soloed/);
    expect(diagnose(track(loud, { post_fader_db: null, fader: { mute: false, soloedElsewhere: false, volume_db: -70 } }), true)).toMatch(/volume is -70 dB/);
    // No cause: the meters may simply not have caught up, so no verdict.
    expect(diagnose(track(loud, { post_fader_db: null }), true)).toBeNull();
  });

  it('warns about clipping and is quiet when all is well', () => {
    expect(diagnose(track([st(0, 'POLY', -3)], { post_fader_db: 2.5 }), true)).toMatch(/clips/);
    expect(diagnose(track([st(0, 'POLY', -6), st(1, 'FILTER', -8)]), true)).toBeNull();
  });

  it('does not fault a return that nothing was sent to', () => {
    expect(diagnose({ input_db: null, stages: [st(1, 'REVERB', null)], pre_fader_db: null, post_fader_db: null }, false)).toBeNull();
    expect(diagnose({ input_db: -12, stages: [st(1, 'REVERB', null)], pre_fader_db: null, post_fader_db: null }, false)).toMatch(/lost at chain 1 \(REVERB\)/);
  });
});
