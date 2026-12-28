import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { check } from './binding-check.mjs';
import { sha } from '../standalone/manifest.mjs';
import { fixturePolicy, isolatedHost } from './isolated-host.mjs';
import { schedule } from './plan.mjs';
import { browserCode, browserServices, fixture, probePcm, trial } from './studio.mjs';

const plan = schedule();
const sample = (series,arm) => ({ ...plan.find(s => s.series === series && s.arm === arm) });
const stateHash = sha('state');

// Runtime-independent packages exercise the public export resolver, policy
// isolation and exact registration. The real bindings use binding-check.mjs.
function packages(t) {
  const root = mkdtempSync(join(tmpdir(),'flow-admission-'));
  t.after(() => rmSync(root,{ recursive:true, force:true }));
  for (const id of ['device','host']) {
    const dir = join(root,'packages',id);
    mkdirSync(join(dir,'generated'),{ recursive:true });
    writeFileSync(join(dir,'package.json'),JSON.stringify({
      name:'@wubl/'+id, type:'module', exports:{ '.':'./index.js','./flow':'./index.js' },
    }));
    writeFileSync(join(dir,'index.js'),id === 'device'
      ? 'export function runDevice(value) { globalThis.test = value }'
      : 'export { REVIEWED_DISPATCH as DeviceHost } from "./generated/device-policies.ts"');
    writeFileSync(join(dir,'generated/device-policies.ts'),'export const REVIEWED_DISPATCH = {}');
  }
  const doc = join(root,'devices/fx-saturate/dist');
  mkdirSync(doc,{ recursive:true });
  writeFileSync(join(doc,'device.html'),'local-effect');
  return root;
}

test('the isolated host adds only the independently built fixture and leaves the original registry unchanged', async t => {
  const root = packages(t);
  const spec = sample('transport','I');
  const app = () => ({ documentPin:sha('local-effect'),source:'effect',applicationPin:sha('effect') });
  const guest = await fixture(spec,root);
  const hash = guest.artifact.sha256;
  const policy = await fixturePolicy(root,spec,hash,app);
  const override = await isolatedHost(root,policy);
  assert.ok(override.includes(hash) && override.includes(app().documentPin));
  assert.ok(!(await isolatedHost(root,null)).includes(hash));
  await assert.rejects(fixturePolicy(root,spec,sha('unreviewed'),app),/Wrong guest digest/);
  assert.equal(await fixturePolicy(root,sample('packed','I'),hash,app),null);
  const original = await fixture(sample('transport','A'),root);
  assert.equal(original.options.applicationPin,undefined);
});

function rawMeasure(code) {
  assert.ok(code.includes('new TestHost.DeviceHost(document.body)'));
  const input = JSON.parse(code.split('return await Probe.run(').at(-1).split(', host);')[0]);
  const { blocks,fixture,count } = input;
  return {
    allReadyMs:4, mounts:Array.from({ length:count }, () => ({
      mountedMs:1,helloMs:2,initMs:4, transport:'flow',hash:fixture.artifact.sha256,
    })),
    observations:[{
      direct:false, frames:512*blocks*count, pcm:probePcm[input.task], detached:Array(count).fill(count === 1 ? 0 : blocks),
      batchMs:Array(blocks).fill(1),
      receiptMs:Array(blocks).fill(1), elapsedMs:blocks,
    }],
  };
}

async function setup(t, series,arm = 'I') {
  const root = packages(t);
  let clock = 0;
  const calls = [], controller = new AbortController();
  const app = {
    devices:Array.from({ length:64 }, () => ({ status:'streaming' })),
    setMaster:v => assert.equal(v,-40), setHorizonLock:v => assert.equal(v,40),
    studio:{
      devices:new Map(), audio:{driver:'silent'},ctx:{ sampleRate:48000,state:'running' },
      meters:{master:[1]}, audibleFrame:0, horizonLock:40,
    },
    seek:() => calls.push('seek'), togglePlay() { app.playing = !app.playing; },
  };
  globalThis.window = { __wubl:app };
  globalThis.location = { origin:'http://127.0.0.1' };
  t.mock.method(performance,'getEntriesByType',() => [{ name:location.origin+'/',duration:2,transferSize:3,encodedBodySize:2 }]);
  t.after(() => { delete globalThis.window; delete globalThis.location; });
  const cdp = { send:async method => calls.push(method),detach:async () => calls.push('detach') };
  const page = {
    url:() => location.origin+'/', context:() => ({ newCDPSession:async () => cdp }),
    goto:async url => calls.push(url), evaluate:async fn => typeof fn === 'string' ? rawMeasure(fn) : fn(),
    waitForTimeout:async ms => assert.equal(ms,600),
    route:async (url,handler) => handler({ fulfill:async o => assert.match(o.body,/frame-src 'none'/) }),
  };
  const session = {
    errors:[], page, version:'159', mark:async name => calls.push(name),
    processRoles:() => new Map(), close:async () => calls.push('close'),
  };
  const services = {
    ...await browserServices(),
    launch:async opt => { calls.push(opt.resourceMode); return session; },
    ready:async (_page,n) => calls.push(n), prepareChains:async () => calls.push('pairs'),
    layoutProof:async () => ({ semanticLayoutHash:stateHash,placements:[] }),
    readProcess:() => ({ runtime:'159',terminal:{ok:true} }),
    setupObservation:async () => calls.push('setup'),startObservation:async () => calls.push('arm'),
    boundary:(s,name) => s.mark(name),endObservation:async () => calls.push('end'),
    finishObservation:async () => calls.push('finish'),
    now:() => clock, wait:async ms => { clock += ms; app.studio.audibleFrame += 48*ms; },
  };
  const row = sample(series,arm);
  const ctx = {
    row,services,dir:root,signal:controller.signal,policy:{workers:true,pins:[]}, code:await browserCode(),
  };
  const run = () => trial({root,dist:root},ctx);
  return { calls, app, session, controller, services, row, run, ctx };
}

test('the cold and warm admissions have independent navigation witnesses and verified placement', async t => {
  const { run,row,calls } = await setup(t,'launch');
  await run();
  assert.ok(calls.includes('Storage.clearDataForOrigin'));
  assert.equal(calls.filter(s => s === 'pairs').length,2);
  assert.equal(calls.filter(s => s === 'admitted').length,1);
  assert.equal(row.cold.rate,48000);
  assert.equal(row.warm.semanticLayoutHash,stateHash);
  assert.ok(row.accounting.terminal);
});

test('the probe discards Studio and evaluates only a separately hashed host, guest and driver', async t => {
  const { run,row,calls } = await setup(t,'packed');
  await run();
  assert.ok(calls.includes('http://127.0.0.1/probe.html'));
  assert.equal(row.probeHost.policy,null);
  assert.equal(row.probeHost.sha256.length,64);
  assert.equal(row.stage,'complete');
  assert.equal(row.observations[0].latencyMs.count,375);
  assert.equal(row.applicationPinned,true);
});

test('only instrumented memory controls capture the graph and finish it after shutdown', async t => {
  const { run,row,calls,app,services } = await setup(t,'observed');
  const worker = { handle:{ processingWorkerHash:stateHash } };
  app.studio.devices.set('ref-fx-0',worker);
  services.layoutProof = async () => ({ placements:[{ id:'ref-fx-0',kind:'fx-saturate' }] });
  await assert.rejects(run,/Wrong processor digest/);
  app.studio.devices.clear();
  await run();
  assert.equal(row.workerMode,'policy');
  assert.deepEqual(calls.slice(-3),['end','close','finish']);
  const plain = await setup(t,'boundary','A');
  await plain.run();
  assert.equal(plain.row.workerMode,'main');
  assert.equal(plain.calls[0],'boundary');
  assert.equal(plain.calls.includes('setup'),false);
});

test('an aborted driver closes even if the body rejects, retaining the actual failure phase', async t => {
  const { run,row,calls,controller,services } = await setup(t,'launch');
  services.ready = async () => { controller.abort(); throw Error('interrupted'); };
  await assert.rejects(run,/interrupted/);
  assert.equal(row.stage,'cold-landing');
  assert.ok(calls.includes('close'));
});

test('an invalid binding preflight closes page and browser and reports the fixture', async t => {
  const root = packages(t), calls = [];
  const page = {
    route:async () => {}, goto:async () => {}, addScriptTag:async () => {},
    evaluate:async () => ({ transport:'inc',pcm:[1,1] }), close:async () => calls.push('page'),
  };
  const browser = { newPage:async () => page, close:async () => calls.push('browser') };
  await assert.rejects(check(Array(5).fill(root),{ launch:async () => browser }), /transport A/);
  assert.deepEqual(calls,['page','browser']);
});

test('the metered and application-pinned controls must use the exact inventoried gain binary', async t => {
  const { row,run,ctx } = await setup(t,'restricted','W');
  const guest = await fixture(row);
  const wasm = { artifact:guest.artifact };
  ctx.summary = { authoring:{ tasks:[{ name:'gain', wasm }] } };
  await run();
  assert.deepEqual(row.sharedGain, { producer:'I', authorization:'restricted', projection:'wasm' });
  assert.equal(row.mounts.length,16);
  wasm.artifact = { sha256:sha('invalid') };
  row.series = 'pinned';
  await assert.rejects(run,/Wrong guest digest/);
});
