const { test } = require('node:test');
const assert = require('node:assert/strict');
const { encode, PcmRoutes } = require('../bridge.cjs');
const RINGS = 73;

test('reject invalid IPC before touching the native process',()=>{
  const block={t:'blk',track:0,t0:512,data:new Float32Array(1024)};
  assert.equal(encode(block).length,4110);
  assert.equal(encode({ ...block, track: 63 })[5], 63);
  for(const m of [{t:'input',arm:true},{t:'custom'},{t:'gains',gains:[],master:5},
    {...block,t0:1},{...block,track:RINGS},{t:"gains",gains:new Float32Array(16),master:1},{...block,data:new Float32Array(512)},
    {...block,data:new Float32Array(1024).fill(NaN)},{t:'click',at:-1},{t:'quiet',until:Infinity}])
    assert.equal(encode(m),undefined);
});

test('tagged PCM retains its track, frame, generation and typed-array slice', () => {
  const storage = new Float32Array(1026).fill(-1);
  const data = storage.subarray(1, 1025).fill(0.25);
  data[1023] = 0.75;
  const block = { t: 'blk', track: 63, t0: 512, token: 2 ** 48, data };
  const packet = encode(block);
  assert.equal(packet.readUInt32LE(0), packet.length - 4);
  assert.equal(packet[4], 3);
  assert.equal(packet[5], block.track);
  assert.equal(packet.readBigUInt64LE(6), BigInt(block.t0));
  assert.equal(packet.readBigUInt64LE(14), BigInt(block.token));
  const samples = new Float32Array(data.length);
  Buffer.from(samples.buffer).set(packet.subarray(22));
  assert.deepEqual(samples, data);
  assert.equal(encode({ ...block, track: 64 }), undefined);
  assert.equal(encode({ ...block, token: 0 }), undefined);
  assert.equal(encode({ ...block, track: 64, token: undefined })[4], 1);
});

test('forwards only bounded integer adaptive horizon boosts',()=>{
  const packet=encode({t:'horizonBoost',ms:125});
  assert.ok(packet);
  assert.deepEqual(JSON.parse(packet.subarray(5).toString()),{t:'horizonBoost',ms:125});
  for(const ms of [0,151,-1,1.5,NaN,Infinity,'80'])
    assert.equal(encode({t:'horizonBoost',ms}),undefined);
});

test('validates frame-stamped routing and keeps legacy immediate gains',()=>{
  const gains = {t:'gains',master:0.75,gains:new Float32Array(RINGS * 2).fill(0.5)};
  const expected = {t:'expectTracks',mask:Array(RINGS).fill(1)};
  const decode = message => JSON.parse(encode(message).subarray(5).toString());
  assert.deepEqual(decode(gains), {...gains,gains:[...gains.gains],direct:Array(RINGS).fill(1)});
  assert.deepEqual(decode({...gains,at:512,preserveRouting:true}), {
    ...gains,gains:[...gains.gains],direct:Array(RINGS).fill(1),at:512,preserveRouting:true,
  });
  assert.deepEqual(decode({...expected,at:1024}), {...expected,at:1024});
  for (const at of [-512, 1, 512.5, null, NaN, Infinity, '512', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(encode({...gains,at}), undefined);
    assert.equal(encode({...expected,at}), undefined);
  }
  assert.equal(encode({...gains,preserveRouting:'true'}), undefined);
});

test('worker blocks and control frames honor both sides of a planned handoff and a hard revoke', () => {
  const routes = new PcmRoutes();
  const accepts = (token,t0) => routes.accepts({t:'blk',track:3,token,t0});
  for (const command of [
    {t:'pcmOpen',track:3,token:71,t0:512}, {t:'pcmClose',track:3,token:71,until:2048},
    {t:'pcmOpen',track:3,token:72,t0:2048},
  ]) {
    routes.update(command);
    assert.deepEqual(JSON.parse(encode({...command,extra:false}).subarray(5).toString()),command);
    const bad = {...command,[command.t==='pcmOpen'?'t0':'until']:513};
    assert.equal(encode(bad),undefined);
    routes.update(bad);
  }
  assert.ok(!accepts(71,0) && accepts(71,1536) && !accepts(71,2048));
  assert.ok(!accepts(72,1536) && accepts(72,2048));
  routes.update({t:'pcmClose',track:3,token:72,until:2560});
  routes.update({t:'pcmOpen',track:3,token:73,t0:2560});
  assert.ok(accepts(71,1536) && accepts(72,2048) && !accepts(72,2560) && accepts(73,2560));
  routes.update({t:'pcmClose',track:3,token:71});
  assert.ok(!accepts(71,1536) && accepts(72,2048));
  routes.update({t:'flush'});
  assert.ok(!accepts(72,2048));
});

test('forwards only bounded one-step horizon reductions at a known project frame',()=>{
  const packet=encode({t:'horizonTrim',ms:30,at:512,extra:true});
  assert.deepEqual(JSON.parse(packet.subarray(5).toString()),{t:'horizonTrim',ms:30,at:512});
  for (const [ms,at] of [[10,512],[25,512],[40,512],[20,-1],[30,NaN],[20,undefined]])
    assert.equal(encode({t:'horizonTrim',ms,at}),undefined);
});
