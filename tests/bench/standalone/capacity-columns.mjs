import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const types = { u8:Uint8Array, i8:Int8Array, u16:Uint16Array, i32:Int32Array, u32:Uint32Array, f32:Float32Array, f64:Float64Array };
const byType = new Map(Object.entries(types).map(([key, Type]) => [Type, key]));
const clockColumns = { dispatch:Float64Array, cursor:Float64Array, notified:Float64Array, commit:Float64Array, submit:Float64Array };
const graphTypes = { ...clockColumns, planned:Uint8Array, stages:Uint8Array, submitted:Uint32Array,
  done:Uint16Array, failures:Uint8Array, notes:Uint16Array };

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// Delta each byte plane separately. Integer byte differences preserve signed
// zero, NaN payloads, and every bit of a fractional double timestamp. Ordinary
// subtraction of floating point clock values need not round trip.
function deltas(bytes, stride) {
  const packed = new Uint8Array(bytes.length);
  let at = 0;
  for (let b=0; b<stride; b++) {
    let previous = 0;
    for (let i=b; i<bytes.length; i+=stride) {
      packed[at++] = bytes[i] - previous;
      previous = bytes[i];
    }
  }
  return packed;
}

function restore(packed, stride) {
  const bytes = new Uint8Array(packed.length);
  let at = 0;
  for (let b=0; b<stride; b++) {
    let previous = 0;
    for (let i=b; i<packed.length; i+=stride) {
      previous = (previous + packed[at++]) & 255;
      bytes[i] = previous;
    }
  }
  return bytes;
}

function encode(view) {
  const type = byType.get(view.constructor);
  assert(type && view.byteLength <= 64 * 1024 * 1024, 'Invalid observation column');
  const bytes = Buffer.from(view.buffer, view.byteOffset, view.byteLength);
  const delta = view.BYTES_PER_ELEMENT > 1;
  const packed = delta ? deltas(bytes,view.BYTES_PER_ELEMENT) : bytes;
  return { type, length:view.length, sha256:digest(bytes), delta, deflate:deflateRawSync(packed).toString('base64') };
}

function decode({ type, length, sha256, deflate, delta=false }) {
  assert(Object.hasOwn(types, type) && Number.isSafeInteger(length) && length >= 0);
  const Type = types[type], size = length * Type.BYTES_PER_ELEMENT;
  assert(size <= 64 * 1024 * 1024);
  const packed = inflateRawSync(Buffer.from(deflate, 'base64'), { maxOutputLength:Math.max(size, 1) });
  assert.equal(packed.byteLength, size);
  assert.equal(typeof delta, 'boolean');
  const bytes = delta ? restore(packed,Type.BYTES_PER_ELEMENT) : packed;
  assert.equal(digest(bytes), sha256);
  return new Type(bytes.buffer, bytes.byteOffset, length);
}

export function compressColumns(columns) {
  return Object.fromEntries(Object.entries(columns).map(([name, value]) => [name, encode(value)]));
}

export function expandColumns(columns) {
  return Object.fromEntries(Object.entries(columns).map(([name, value]) => [name, decode(value)]));
}

function checkGraph({ count, length, roster }, columns) {
  assert(Number.isInteger(count) && count > 0 && count <= 128);
  assert(Number.isInteger(length) && length >= 0 && length <= 40000);
  assert.equal(roster.length, count);
  assert.equal(new Set(roster.map(session => session.id)).size, count);
  const width = { stages:count, submitted:3 };
  for (const [key, Type] of Object.entries(graphTypes)) {
    assert(columns[key] instanceof Type);
    assert.equal(columns[key].length, length * (width[key] ?? 1));
  }
}

export function packGraph({ raw, ...graph }) {
  assert.equal(new Uint8Array(new Uint16Array([1]).buffer)[0], 1, 'Raw clock capture requires little endian');
  const views = {};
  for (const [key, Type] of Object.entries(graphTypes)) {
    const bytes = Buffer.from(raw[key], 'base64');
    assert.equal(bytes.byteLength % Type.BYTES_PER_ELEMENT,0);
    views[key] = new Type(bytes.buffer, bytes.byteOffset, bytes.byteLength / Type.BYTES_PER_ELEMENT);
  }
  checkGraph(graph, views);
  return { ...graph, columns:compressColumns(views) };
}

export function expandGraph(graph) {
  const columns = expandColumns(graph.columns);
  checkGraph(graph, columns);
  return { ...graph, columns };
}
