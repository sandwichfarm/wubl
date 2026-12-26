import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { LANES, RATE, QUANTUM, RECORD_VERSION } from './bench-format.mjs';
import { decodeWeb } from './web-decode.mjs';

const active = new WeakMap();

// This runs in the trusted page after Studio's output is running. Deliver
// requests through the same FIFO as ordinary writes and controls. The private
// reply channel is used only at arm, phase boundaries and terminal drain.
async function request(args) {
  const sink = window.__wublWebSink;
  if (!sink || sink.ctx.state !== 'running' || sink.ctx.sampleRate !== 48000) {
    throw Error('A running 48 kHz staged Web mixer is required');
  }
  const transfer = [];
  const message = { t: 'webObserver', op: args.op, serial: args.serial };
  if (args.op === 'arm') {
    const { port1, port2 } = new MessageChannel();
    sink.reply = port1;
    message.reply = port2;
    message.buffer = new ArrayBuffer(args.bytes);
    message.captureFrames = args.captureFrames;
    transfer.push(port2, message.buffer);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      sink.reply.close();
      reject(Error('Web mixer observation timed out'));
    }, 5000);
    sink.reply.onmessage = ({ data }) => {
      const after = performance.now(), wallAfter = Date.now();
      clearTimeout(timer);
      if (data.capture) {
        sink.stream = data.capture.buffer;
        delete data.capture.buffer;
        sink.reply.close();
      }
      const pageMs = (after + before) / 2;
      resolve({ ...data, pageMs, skewMs: (after - before) / 2, before, after, wallBefore, wallAfter,
        contextBefore, contextAfter: sink.ctx.currentTime, timeOrigin: performance.timeOrigin });
    };
    const contextBefore = sink.ctx.currentTime;
    const before = performance.now(), wallBefore = Date.now();
    sink.port.postMessage(message, transfer);
  });
}

function extract({ offset, size, last }) {
  const sink = window.__wublWebSink;
  const data = new Uint8Array(sink.stream, offset, size).toBase64();
  if (last) delete sink.stream;
  return data;
}

function allocation({ seconds = 320, lanes = LANES, captureFrames = 240000 }) {
  const within = (value, limit) => Number.isSafeInteger(value) && value > 0 && value <= limit;
  if (!within(seconds, 600) || !within(lanes, LANES) || !within(captureFrames, 60 * RATE)) {
    throw RangeError('Invalid Web capture limits');
  }
  // 128-frame receipts, packed 512-frame admissions and room for changes.
  // Reserve only virtual capacity up front. Any exhaustion invalidates the run.
  const quanta = Math.ceil(seconds * RATE / QUANTUM);
  const bytes = 4 * (65536 + quanta * (36 + Math.ceil(lanes / 2)) + 2 * captureFrames);
  return { seconds, lanes, captureFrames, bytes };
}

async function barrier(page, session, args) {
  const serial = session.serial++;
  const mark = await page.evaluate(request, { ...args, serial });
  if (mark.serial !== serial || mark.version !== RECORD_VERSION) throw Error('Unexpected Web observer reply');
  return mark;
}

export async function armWeb(page, options = {}) {
  if (active.has(page)) throw Error('Web observation already armed');
  const limits = allocation(options);
  const session = { serial: 0, limits, marks: [] };
  session.arm = await barrier(page, session, { op: 'arm', ...limits });
  active.set(page, session);
  return session.arm;
}

function current(page) {
  const session = active.get(page);
  if (!session) throw Error('Web observer is not armed');
  return session;
}

export async function markWeb(page, phase) {
  const session = current(page);
  const mark = await barrier(page, session, { op: 'mark' });
  const point = { phase, ...mark };
  session.marks.push(point);
  return point;
}

function receipt(session, reply) {
  const { marks, arm, limits } = session;
  const { capture, ...end } = reply;
  const all = [arm, ...marks, end];
  const clockOrigin = arm.timeOrigin;
  let skewBoundMs = 1;
  for (const point of all) {
    const before = point.wallBefore - point.before;
    const after = point.wallAfter - point.after;
    skewBoundMs = Math.max(skewBoundMs, point.skewMs, Math.abs(before - clockOrigin) + 1,
      Math.abs(after - clockOrigin) + 1, Math.abs(point.wallMs - clockOrigin - point.pageMs) + point.skewMs);
  }
  return { ...capture, limits, arm, end, marks, clockOrigin, skewBoundMs, clockStepMs: 1, cursorStepFrames: QUANTUM };
}

// Playwright's page protocol cannot transfer an ArrayBuffer directly. Read
// only its used prefix in bounded base64 chunks, after the measurement closes.
async function download(page, bytes) {
  const buffer = new ArrayBuffer(bytes);
  const output = Buffer.from(buffer);
  for (let offset = 0; offset < bytes;) {
    const size = Math.min(768 * 1024, bytes - offset);
    const chunk = await page.evaluate(extract, { offset, size, last: offset + size === bytes });
    if (output.write(chunk, offset, 'base64') !== size) throw Error('Short Web observation transfer');
    offset += size;
  }
  return buffer;
}

async function retain(error, meta, buffer) {
  const dir = process.env.TEST_RUN_DIR;
  if (dir) {
    await writeFile(join(dir, 'web-failed.bin.gz'), gzipSync(Buffer.from(buffer), { level: 1 }));
    await writeFile(join(dir, 'web-failed.json'), JSON.stringify(meta));
  }
  throw Object.assign(error, { receipt: meta, partial: buffer });
}

export async function readWeb(page, sink) {
  const session = current(page);
  active.delete(page);
  const meta = receipt(session, await barrier(page, session, { op: 'read' }));
  const buffer = await download(page, meta.offset * 4);
  meta.sha256 = createHash('sha256').update(new Uint8Array(buffer)).digest('hex');
  try {
    return { ...meta, ...decodeWeb(buffer, meta, sink) };
  } catch (error) {
    return retain(error, meta, buffer);
  }
}
