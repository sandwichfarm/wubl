import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trialTable } from './trial-table.mjs';

test('a failed observation retains counters without implying that missing timings were zero',()=>{
  const text=trialTable([{arm:'main',N:32,failed:true,invalid:['stopped'],xruns:10,margin:{p05:-2}},
    {arm:'candidate',N:32,trial:1,xruns:0,cpu:{complete:false,pct:220}}]);
  const [header,a,b]=text.trimEnd().split('\n').map(line=>line.split(','));
  const field=(record,key)=>record[header.indexOf(key)];
  assert.equal(field(a,'steady'),'failed');
  assert.equal(field(a,'xruns'),'10');
  assert.equal(field(a,'marginP5Ms'),'-2');
  assert.equal(field(a,'latePcm'),'');
  assert.equal(field(a,'within40'),'');
  assert.equal(field(b,'xruns'),'0');
  assert.equal(field(b,'totalCpuPct'),'');
  assert.equal(field(b,'fromPlay'),'unverifiable');
});

test('quotes punctuation and handles spreadsheet labels as plain text',()=>{
  const text=trialTable([{arm:'=a+b',error:'lost "renderer",\n retry',failed:true}]);
  assert.ok(text.includes("'=a+b"));
  assert.ok(text.includes('"lost ""renderer"",  retry"'));
  assert.equal(text.trimEnd().split('\n').length,2);
  assert.throws(()=>trialTable([]),/observation/);
});

test('separates fresh process readiness, Play latency and callback deadlines', () => {
  const text = trialTable([{
    ready16Ms: 234.5, firstPlan: { toPlanMs: 4.25 },
    nativeTiming: { startup: { overBudgetCallbacks: 1 }, steady: { overBudgetCallbacks: 2 }, drain: { overBudgetCallbacks: 3 } },
  }, {}]);
  const [header, current, legacy] = text.trimEnd().split('\n').map(line => line.split(','));
  const expected = { ready16Ms: 234.5, playToPlanMs: 4.25, startupOverBudget: 1, overBudget: 2, drainOverBudget: 3 };
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(current[header.indexOf(key)], String(value));
    assert.equal(legacy[header.indexOf(key)], '');
  }
});
