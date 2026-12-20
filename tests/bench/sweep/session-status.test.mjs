import {test} from 'node:test';
import {EventEmitter} from 'node:events';
import assert from 'node:assert/strict';
import {watchSession} from './session-status.mjs';

test('failure evidence distinguishes a renderer crash from a later process exit',async()=>{
  const page=Object.assign(new EventEmitter(),{isClosed:()=>false});
  const child=new EventEmitter();
  const status=watchSession({page,app:{process:()=>child}});
  page.emit('crash');
  const atCrash=await status();
  page.isClosed=()=>true;
  const pending=status();
  child.signalCode='SIGTERM';
  child.emit('exit');
  assert.deepEqual(await pending,{closed:true,crashed:true,exitCode:null,signal:'SIGTERM'});
  assert.deepEqual(atCrash,{closed:false,crashed:true,exitCode:null,signal:null});
  assert.equal(child.listenerCount('exit'),0);
});

test('a normal but premature web process exit keeps the zero exit code',async()=>{
  const page=Object.assign(new EventEmitter(),{isClosed:()=>true});
  const status=watchSession({page,child:{exitCode:0}});
  assert.deepEqual(await status(),{closed:true,crashed:false,exitCode:0,signal:null});
});
