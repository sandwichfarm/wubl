import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installWorkloadInput, setupWorkload, selectWorkloadScene } from './workload-scene.mjs';

function installStudio(t) {
  const events = [], devices = [], sidechains = [];
  function create(kind, track) {
    const id = 'instrument-'+devices.length;
    devices.push({instanceId:id,kind,track,slot:0,status:'streaming',hello:{name:'vocoder',sidechain:true}});
    return {id,kind};
  }
  const tracks = Array.from({length:6},(_,i) => ({
    instrument:i<4 ? create('poly',i) : null, effects:[], sends:[], slots:[{notes:[]},{notes:[]}],
  }));
  const project = {tracks,bpm:120,masterEffects:[],returns:[]};
  const calls = new Map();
  const s = {
    devices, project, arrangement:{lanes:[[]]}, playing:true,
    studio:{xruns:0,lostBlocks:0,audio:{diagnostics:{callbacks:20}},disableLive(){events.push('disabled');}},
    usePreset(mode) { this.preset=mode; },
    addDevice(kind,i) {
      const device = create(kind,i);
      if (kind === 'fx-saturate') tracks[i].effects.push(device);
      else tracks[i].instrument=device;
    },
    createClip(i,j) { tracks[i].slots[j]={notes:[]}; },
    setClipNotes(i,j,notes) { tracks[i].slots[j].notes=notes(); },
    setParam(id,key,value) { calls.set(id+key,value); },
    setClip(i,j,clip) { tracks[i].slots[j]=clip; },
    setSidechain(i,source) { sidechains[i] = source; },
    sidechainOf(i) { return sidechains[i]; },
    addReturn() { project.returns.push({effects:[]}); return 0; },
    addModuleAt(kind,{track}) {
      const dst = kind === 'fx-reverb' ? project.returns[0].effects : project.masterEffects;
      dst.push(create(kind,track));
    },
    setSend(i,j,send) { tracks[i].sends[j]=send; },
    dropTrack(i) {
      tracks.push({...tracks[i],instrument:create('poly',tracks.length),effects:[]});
    },
    sceneBars:() => 2,
    placeScene(row,start,bars) { this.arrangement.lanes[0].push({row,start,bars}); },
    setLoop(write) { this.arrangement.loop=write(); },
    seek(tick) { this.position=tick; },
    togglePlay() { events.push(this.playing ? 'stop' : 'play'); this.playing=!this.playing; },
    setMaster(db) { this.master=db; },
  };
  globalThis.window = {
    __wubl:s, __clockProof:{mark:phase => events.push(phase)},
    __watchPlaybackStart:() => events.push('watch'),
  };
  globalThis.__flowGraph={press:() => events.push('press')};
  t.after(() => { delete globalThis.window; delete globalThis.__flowGraph; });
  let now=0;
  t.mock.method(globalThis,'setTimeout',(resolve,ms)=>{ now+=ms; resolve(); });
  t.mock.method(performance,'now',()=>now);
  return {s,events};
}

const options = {RING_TRACKS:7,MASTER_RING:15,modules:12};

test('both measured policies defer playback to the observer and retain setup growth and wait separately', async t=>{
  for (const startMode of ['immediate','settled']) {
    const {events,s} = installStudio(t);
    const paused = await setupWorkload({...options,startMode,deferPlay:true});
    assert.equal(paused,undefined);
    assert.deepEqual(events,['stop']);
    const setup = await window.__beginWorkload();
    assert.deepEqual(events,['stop','startup','watch','press','play','steady']);
    assert.equal(setup.loaded.length,12);
    assert.equal(setup.setupMs.growth,120);
    assert.equal(setup.setupMs.throughReady,120);
    assert.equal(setup.setupMs.deviceWait,0);
    assert.equal(setup.setupMs.beforePlay,100);
    assert.equal(setup.setupMs.throughPlay,220);
    assert.equal(s.sidechainOf(4),0);
    assert.equal(s.sidechainOf(5),'live');
    selectWorkloadScene();
    assert.equal(s.sidechainOf(4),0);
    assert.equal(s.sidechainOf(5),null);
    assert.equal(s.master,-18);
    assert.equal(s.scene,1);
    assert.equal(events.at(-1),'disabled');
  }
});

test('manual correctness and legacy immediate callers retain their original transport contract', async t=>{
  const manual = installStudio(t);
  const scene = await setupWorkload({...options,startMode:'manual'});
  assert.equal(scene.setupMs,undefined);
  assert.deepEqual(manual.events,['stop']);
  assert.equal(manual.s.playing,false);
  const immediate = installStudio(t);
  const playing = await setupWorkload({...options,startMode:'immediate'});
  assert.equal(playing.setupMs.growth,120);
  assert.equal(immediate.s.playing,true);
});

test('growth and guest introduction failures remain failures', async t=>{
  installStudio(t);
  await assert.rejects(setupWorkload({...options,modules:1}),/smaller/);
  const blocked = installStudio(t);
  blocked.s.devices[0].status = 'stopped';
  await assert.rejects(setupWorkload(options),/ready/);
  installStudio(t);
  await assert.rejects(setupWorkload({...options,modules:128}),/build requested/);
});

test('synthetic capture leaves hardware inaccessible on both hosts', async t=>{
  const media = {};
  const descriptor = Object.getOwnPropertyDescriptor(navigator,'mediaDevices');
  Object.defineProperty(navigator,'mediaDevices',{value:media,configurable:true});
  const tone = {frequency:{},connect(gain){return gain;},start(){this.started=true;}};
  const gain = {gain:{},connect(sink){return sink;}};
  globalThis.window = {__wubl:{studio:{audio:{ctx:{
    createOscillator:()=>tone,createGain:()=>gain,createMediaStreamDestination:()=>({stream:'synthetic'}),
  }}}}};
  t.after(()=>{
    delete globalThis.window;
    if (descriptor) Object.defineProperty(navigator,'mediaDevices',descriptor);
    else delete navigator.mediaDevices;
  });
  const result = await installWorkloadInput({page:{evaluate:fn=>fn()}},'browser');
  assert.equal(result.supported,true);
  assert.equal(await media.getUserMedia(),'synthetic');
  assert.equal(tone.started,true);
  assert.equal(tone.frequency.value,440);
  assert.equal(gain.gain.value,.5);
  const api = {dialog:{},systemPreferences:{}};
  const app = {evaluate:fn=>fn(api)};
  await assert.rejects(installWorkloadInput({app},'desktop'),/simulated/);
  const env = process.env;
  t.mock.property(process,'env',{...env,WUBL_TEST_CLOCK:'0',WUBL_TEST_HIDDEN:'1'});
  const session = {app,info:{driver:'simulated'}};
  await assert.rejects(installWorkloadInput(session,'desktop'),/Unexpected/);
  process.env.WUBL_TEST_CLOCK = '1';
  await installWorkloadInput(session,'desktop');
  assert.deepEqual(await api.dialog.showMessageBox(),{response:1,checkboxChecked:false});
  assert.equal(await api.systemPreferences.askForMediaAccess(),true);
});
