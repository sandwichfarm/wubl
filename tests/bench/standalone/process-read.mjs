import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validMark } from './process-marks.mjs';

export const self = row => row[0]+row[1];
export const waited = row => row[2]+row[3];
export const inclusive = rows => [...rows.values()].reduce((s,r) => s+self(r)+waited(r),0);

function count(n) {
  assert.ok(Number.isSafeInteger(n) && n >= 0, 'Invalid native counter');
  return n;
}

function readRows(data, format, body) {
  const rows = new Map();
  if (format === 's') {
    for (const [id,...row] of body) {
      assert.ok(data.identities.has(id) && !rows.has(id) && row.length === 8);
      rows.set(id,row.map(count));
    }
  } else {
    const previous = data.samples.at(-1);
    assert.ok(previous && !previous.issues.length && previous.rows.size*8 === body.length);
    let i = 0;
    for (const [id, prior] of previous.rows) {
      rows.set(id,prior.map(value => count(value+body[i++])));
    }
  }
  return rows;
}

function sample(data, entry) {
  const [kind,at,duration,name='',issues=[],values] = entry;
  assert.ok(Array.isArray(issues) && issues.every(x => typeof x === 'string'));
  const end = count(at)+count(duration);
  const position = data.samples.length;
  assert.ok(!position || at >= data.samples.at(-1).end, 'Overlapping observer reads');
  const rows = readRows(data,kind,kind==='s'?values:entry[3]);
  const label = kind === 's' ? name : '';
  const row = {position,at,end,mid:at+duration/2,name:label,issues,rows};
  data.samples.push(row);
  if (label) {
    assert.ok(typeof label==='string' && validMark(label.replace(/\/check$/,'')));
    assert.ok(!data.cuts.has(label), 'Duplicate native boundary');
    data.cuts.set(label,row);
  }
  for (const [id, counters] of rows) {
    const identity = data.identities.get(id);
    identity.maxSelf = Math.max(identity.maxSelf,self(counters));
  }
}

function identity(data, [_,id,serial,born,parent,native]) {
  assert.equal(id,data.identities.size+1);
  assert.ok(count(serial) && (parent ? data.identities.has(parent) : parent===0));
  assert.equal(typeof native,'boolean');
  const reused = data.serials.has(serial);
  data.serials.add(serial);
  data.identities.set(id,{serial,born:count(born),parent,native,reused,maxSelf:0});
}

function threadSample(data, [_,name,at,duration,rows,missing,observerNs]) {
  const handles = new Set();
  assert.ok(validMark(name) && !data.threads.has(name));
  assert.ok(missing.every(id => data.identities.has(id)));
  for (const [id,tid,role,ns] of rows) {
    assert.ok(data.identities.has(id) && count(tid)>0 && !handles.has(tid));
    assert.ok(['main','worker','worklet','audio'].includes(role));
    count(ns);
    handles.add(tid);
  }
  data.threads.set(name,{at,end:count(at)+count(duration),rows,missing,observerNs});
}

function consume(data, entry) {
  assert.ok(!data.receipt,'Data after terminal receipt');
  if (entry.type === 'terminal') {
    data.receipt = entry;
    return;
  }
  const [kind,id,alias,flag,exit,error] = entry;
  switch (kind) {
    case 'i': return identity(data,entry);
    case 'c':
      assert.ok(id>1 && data.identities.has(id) && !data.identities.get(id).detached);
      data.identities.get(id).detached = true;
      return;
    case 'h': {
      const [,at,span,prior,found,setupNs,issues] = entry;
      assert.ok(!data.services && [at,span,prior,found,setupNs].every(v => count(v)>=0));
      data.services = {at,span,prior,found,setupNs,issues};
      return;
    }
    case 'n':
      assert.ok(data.identities.has(id) && !data.identities.get(id).native);
      data.identities.get(id).native = true;
      return;
    case 's': case 'd': return sample(data,entry);
    case 'e':
      assert.ok(data.identities.has(alias) && [flag,exit,error].every(x => typeof x==='boolean'));
      data.events.push({at:count(id),alias,fork:flag,exit,error});
      return;
    case 't': return threadSample(data,entry);
    default: throw Error('Unknown resource record');
  }
}

export function parseNative(lines) {
  const [header,...rest] = lines;
  assert.equal(header.type,'launch');
  assert.ok(['full','boundary'].includes(header.mode));
  assert.equal(header.periodNs,50e6);
  const [numer,denom] = header.timebase;
  assert.ok(count(numer) && count(denom) && count(header.periodNs));
  const result = {
    header, ms:numer/denom/1e6, identities:new Map(), serials:new Set(),
    events:[], samples:[], cuts:new Map(), threads:new Map(),
  };
  for (const entry of rest) consume(result,entry);
  return result;
}

function readLines(dir, name) {
  const contents = readFileSync(join(dir,'process',name+'.jsonl'),'utf8');
  return contents.trimEnd().split('\n').map(line => JSON.parse(line));
}

export function readCapture(dir) {
  const data = parseNative(readLines(dir,'native'));
  const [settings,...records] = readLines(dir,'marks');
  assert.equal(settings.type,'session');
  assert.equal(settings.mode,data.header.mode);
  assert.ok(['web','desktop'].includes(settings.host));
  assert.ok(settings.steadyMs===null || count(settings.steadyMs));
  const outcome = records.at(-1)?.type === 'close' ? records.pop() : null;
  const marks = new Map();
  for (const mark of records) {
    assert.ok(validMark(mark.name) && !marks.has(mark.name));
    count(mark.leadNs);
    assert.ok(count(mark.requestNs) <= count(mark.replyNs));
    assert.ok(mark.captured.length===3 && mark.captured.every(x => typeof x==='boolean'));
    assert.ok(mark.rows.every(row => /^[\w .-]{1,96}$/.test(row.role)));
    marks.set(mark.name,mark);
  }
  return {...data,settings,marks,outcome};
}
