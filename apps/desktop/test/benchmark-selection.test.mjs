import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchBenchmark } from './session.mjs';

test('rejects an executable override that conflicts with package identity',()=>{
  const oldExe=process.env.WUBL_BENCH_EXECUTABLE, oldDir=process.env.WUBL_BENCH_DIR, oldHw=process.env.WUBL_BENCH_HARDWARE;
  process.env.WUBL_BENCH_EXECUTABLE='/other/wubl'; process.env.WUBL_BENCH_DIR='/package'; process.env.WUBL_BENCH_HARDWARE='0';
  try { assert.throws(()=>launchBenchmark('desktop'),/cannot be combined/); }
  finally {
    for(const [key,value] of [['WUBL_BENCH_EXECUTABLE',oldExe],['WUBL_BENCH_DIR',oldDir],['WUBL_BENCH_HARDWARE',oldHw]]) {
      if(value===undefined) delete process.env[key]; else process.env[key]=value;
    }
  }
});
