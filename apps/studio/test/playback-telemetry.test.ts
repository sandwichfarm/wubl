import { describe, expect, it, vi } from 'vitest';
import { MASTER_CHAIN, TRACK_FX } from '@wubl/engine';
import { EMPTY_TRACK_HINT, moduleLoadHint, modulePlacement, playbackProjection } from '../src/playback-telemetry.ts';

function fixture() {
  const projectedLoad = vi.fn(() => .76);
  const projectedLoadBasis = vi.fn((): 'measured-kind' | 'poly-reference' | null => 'poly-reference');
  const track = { name:'BASS', instrument:null as null | {kind:string}, effects:[] as {kind:string}[], frozen:null as null | object };
  const store = { performance:{active:true,calibration:'ready' as 'pending' | 'ready' | 'unavailable'}, audioRunning:true,
    studio:{projectedLoad,projectedLoadBasis}, track:0, chain:0, project:{tracks:[track],masterEffects:[] as {kind:string}[]} };
  return {store,track,projectedLoad,projectedLoadBasis};
}

describe('browser playback projections', () => {
  it('only presents a finite, calibrated estimate for an additional module', () => {
    const {store,projectedLoad,projectedLoadBasis}=fixture();
    const estimate=playbackProjection(store as never,'vocoder');
    expect(estimate.tag).toBe('→ 76%');
    expect(estimate.detail).toContain('(poly reference)');
    projectedLoadBasis.mockReturnValue('measured-kind');
    expect(playbackProjection(store as never,'poly').detail).not.toContain('poly reference');
    projectedLoad.mockReturnValue(NaN);
    expect(playbackProjection(store as never,'poly').tag).toBe('LOAD —');
    store.audioRunning=false;
    projectedLoad.mockClear();
    expect(playbackProjection(store as never,'poly').detail).toContain('Start audio');
    expect(projectedLoad).not.toHaveBeenCalled();
  });

  it('does not present an additional-module estimate as a replacement estimate', () => {
    const {store,track,projectedLoad}=fixture();
    track.instrument={kind:'poly'};
    expect(modulePlacement(store as never,'instrument')).toMatchObject({target:'BASS',replacement:true});
    const hint=moduleLoadHint(store as never,'vocoder','instrument');
    expect(hint.tag).toBe('REPLACE');
    expect(hint.detail).toContain('replacement cannot be estimated');
    expect(hint.detail).toContain('(poly reference)');
    expect(projectedLoad).not.toHaveBeenCalled();
  });

  it('uses the selected effect chain and detects a full chain or frozen track', () => {
    const {store,track}=fixture();
    track.effects=Array.from({length:TRACK_FX},()=>({kind:'fx-tape'}));
    expect(modulePlacement(store as never,'effect')).toMatchObject({target:'BASS',replacement:true});
    store.chain=MASTER_CHAIN;
    expect(modulePlacement(store as never,'effect')).toMatchObject({target:'MASTER',replacement:false});
    track.frozen={};
    expect(moduleLoadHint(store as never,'poly','instrument').tag).toBe('FROZEN');
  });

  it('does not compute a numerical projection for an inactive row or empty track', () => {
    const {store,projectedLoad}=fixture();
    const hint=moduleLoadHint(store as never,'poly','instrument',false);
    expect(hint.detail).toContain('(poly reference)');
    expect(projectedLoad).not.toHaveBeenCalled();
    expect(EMPTY_TRACK_HINT).toContain('no instrument DSP');
  });
});
