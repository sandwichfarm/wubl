import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';

export async function bounded(promise, limit = 3000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('Observer response timed out')), limit);
  });
  try { return await Promise.race([promise, timeout]); }
  finally { clearTimeout(timer); }
}

// A private socket keeps the app's CDP descriptors and stdout/stderr intact.
// Launch credentials and real PIDs never enter the evidence files.
export async function processLink({ dir, mode, binary, host }) {
  const raw = join(dir, 'process');
  mkdirSync(dir, {recursive:true, mode:0o700});
  mkdirSync(raw, {mode:0o700});
  const folder = mkdtempSync(join(tmpdir(), 'wpr-'));
  const address = join(folder, 'observer');
  const server = createServer();
  const ready = once(server, 'listening');
  server.listen(address);
  await ready;
  let socket, input, closed;
  const connection = once(server, 'connection').then(([peer]) => {
    socket = peer;
    server.close();
    closed = once(socket, 'close').then(() => true, () => false);
    input = createInterface({input:socket})[Symbol.asyncIterator]();
  });
  const receive = async () => {
    const line = await bounded(input.next());
    assert.ok(!line.done, 'Observer disconnected');
    return JSON.parse(line.value);
  };
  return {
    env:{
      ...(host ? {FLOW_PROCESS_HOST:host} : {}),
      FLOW_PROCESS_EXECUTABLE:binary, FLOW_PROCESS_MODE:mode,
      FLOW_PROCESS_RAW:join(raw, 'native.jsonl'), FLOW_PROCESS_SOCKET:address,
    },
    async connect() {
      await bounded(connection);
      const { pid, args } = await receive();
      assert.ok(Number.isInteger(pid) && pid > 1, 'Missing launch identity');
      assert.ok(Array.isArray(args));
      if (host) {
        socket.write(JSON.stringify({enroll:true})+'\n');
        assert.equal((await receive()).enrolled,true);
      }
      return {pid,args};
    },
    async sample(mark) {
      socket.write(JSON.stringify({mark})+'\n');
      const reply = await receive();
      assert.equal(reply.mark, mark);
      return new Map(reply.ids);
    },
    async close() {
      try { return closed ? await bounded(closed) : false; }
      finally {
        if (server.listening) server.close();
        socket?.destroy();
        rmSync(folder, {recursive:true, force:true});
      }
    },
  };
}
