import { describe, expect, it, vi } from 'vitest';
import { MASTER_CHAIN, MAX_TRACKS, TRACK_FX } from '@wubl/engine';
import { duplicateHint, duplicateProjection, emptyTrackHint } from '../src/track-projection.ts';
import { connectPlaybackTelemetry, moduleLoadHint, modulePlacement, playbackProjection } from '../src/playback-telemetry.ts';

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
    expect(emptyTrackHint(store as never)).toContain('no instrument DSP');
  });
});

describe('track load preview', () => {
  function source() {
    const {store,track,projectedLoadBasis,projectedLoad} = fixture();
    track.instrument = {kind:'poly'};
    const report = {active:true,calibration:'ready',load:.53};
    return {store:{...store,performance:report,studio:{...store.studio,performanceReport:report}},track,report,projectedLoadBasis,projectedLoad};
  }

  it('distinguishes measured kinds, reference estimates and a frozen copy', () => {
    const {store,track,projectedLoadBasis}=source();
    expect(duplicateHint(store as never,0)).toContain('≈76% LOAD (Poly)');
    projectedLoadBasis.mockReturnValue('measured-kind');
    expect(duplicateProjection(store as never,0)).toMatchObject({projected_load:.76,projection_basis:'measured-kind'});
    track.frozen = {};
    expect(duplicateProjection(store as never,0)).toMatchObject({modules:0,projected_load:.53,projection_basis:'no-live-modules'});
    expect(emptyTrackHint(store as never)).toContain('53%. 1 of 64 tracks');
  });

  it('projects a duplicate against the saved implementation and treats an unpinned slot as historical', () => {
    const {store, track, projectedLoadBasis, projectedLoad} = source();
    const pin = { protocol: 'flow', projection: 'wasm', hash: 'compiled' };
    Object.assign(track.instrument!, { pin });
    track.effects = [{ kind: 'fx-saturate' }];
    duplicateProjection(store as never, 0);
    expect(projectedLoadBasis.mock.calls).toEqual([['poly', pin], ['fx-saturate', null]]);
    expect(projectedLoad.mock.calls).toEqual(projectedLoadBasis.mock.calls);
  });

  it('withholds estimates for an unavailable cost, inactive report or fully occupied mixer', () => {
    const {store,track,report,projectedLoad}=source();
    projectedLoad.mockReturnValue(Number.NaN);
    expect(duplicateProjection(store as never,0).projected_load).toBeNull();
    report.active=false;
    expect(duplicateHint(store as never,0)).toBe('⌥-drag');
    expect(emptyTrackHint(store as never)).not.toContain('%');
    report.active=true;
    store.project.tracks=Array.from({length:MAX_TRACKS},()=>track);
    expect(duplicateHint(store as never,0)).toBe('No free track');
    store.project.tracks[1]=Object.assign({...track,instrument:null},{slots:[]});
    expect(duplicateProjection(store as never,0).available).toBe(true);
  });
});

it('publishes live levels at the meter rate while disarm and peak capture remain immediate',()=>{
  let notify=()=>{};
  const studio={audio:{native:false},live:'on',liveLevel:.2,meters:{},reports:{seq:0},
    deviceSnapshot:()=>[],subscribe:(fn:()=>void)=>{ notify=fn; }};
  const store={studio,live:'on',liveLevel:0,performance:{fps:15}};
  const time=vi.spyOn(performance,'now').mockReturnValue(0);
  try {
    connectPlaybackTelemetry(store as never,()=>{});
    notify();
    expect(store.liveLevel).toBe(.2);
    studio.liveLevel=.5;
    time.mockReturnValue(20);
    notify();
    expect(store.liveLevel).toBe(.2);
    expect(studio.liveLevel).toBe(.5);
    time.mockReturnValue(67);
    notify();
    expect(store.liveLevel).toBe(.5);
    studio.live='off';
    studio.liveLevel=0;
    time.mockReturnValue(68);
    notify();
    expect(store.live).toBe('off');
    expect(store.liveLevel).toBe(0);
  } finally { time.mockRestore(); }
});
