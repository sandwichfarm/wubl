import assert from 'node:assert/strict';
import {test} from 'node:test';
import {requestedScope,throttleTargets} from './throttle-targets.mjs';

function testPage(reason) {
  const root={}, child={}, local={}, events=new Map(), calls=[];
  const page={
    context:()=>({
      async newCDPSession(target) {
        if (target===local) throw Error(reason);
        return {send:(name,{rate})=>{ calls.push([target,name,rate]); }};
      },
    }),
    mainFrame:()=>root,
    frames:()=>[root,child,local],
    on:(event,fn)=>events.set(event,fn),
  };
  return {page,child,events,calls};
}

test('the default uses only one page session and rejects ambiguous configuration',async()=>{
  assert.equal(requestedScope({}),'page');
  assert.throws(()=>requestedScope({THROTTLE_SCOPE:'frame'}),/THROTTLE_SCOPE/);
  const {page,calls}=testPage('no session');
  const targets=await throttleTargets(page);
  await targets.apply(2);
  assert.deepEqual(calls,[[page,'Emulation.setCPUThrottlingRate',2]]);
});

test('apply the rate to separate renderers and invalidate a changed target',async()=>{
  const {page,calls,events,child}=testPage('This frame does not have a separate CDP session, it is part of the parent');
  const targets=await throttleTargets(page,true);
  await targets.apply(4);
  assert.deepEqual(targets.detail,{scope:'frames',frames:3,sessions:2});
  assert.deepEqual(calls.map(([target,,rate])=>[target,rate]),[[page,4],[child,4]]);
  assert.ok(targets.unchanged());
  events.get('framenavigated')();
  assert.equal(targets.unchanged(),false);
  await assert.rejects(throttleTargets(testPage('Detached frame').page,true),/Detached frame/);
});
