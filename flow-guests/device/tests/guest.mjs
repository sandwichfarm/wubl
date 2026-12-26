// A direct ABI host for locally compiled fixtures. The measured samples never leave memory.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeValue, encodeValue } from '@sandwichfarm/flow/cbor';

const root = process.env.WUBL_FLOW_GUEST_DIR || join(import.meta.dirname, '..', '..', 'dist');
const offer = { profile: 'wubl.audio/1', minor: 0, rate: 48000, capacity: 256, maxBytes: 4194304 };
const bytes = (samples) => new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
const aligned = (n) => Math.ceil(n / 8) * 8;

export function load(name) {
  return new WebAssembly.Module(readFileSync(join(root, name + '.wasm')));
}

export function configure(sampleRate = 48000, blockFrames = 512) {
  return { type: 'configure', protocol: '0.6.0', sampleRate, blockFrames, channels: 2, encoding: 'f32' };
}

function region(guest, kind) {
  const descriptor = guest.flow_region(kind);
  const offset = Number(descriptor & 0xFFFF_FFFFn);
  const length = Number(descriptor >> 32n);
  assert.equal(offset % 8, 0);
  return new Uint8Array(guest.memory.buffer, offset, length);
}

// This independent test peer checks emitted sections and control metadata
// before relying on any host adapter or generated registry.
export function checkDescriptor(module, { name, role }) {
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  const sections = WebAssembly.Module.customSections(module, 'flow.descriptor');
  assert.equal(sections.length, 1);
  const descriptor = JSON.parse(new TextDecoder().decode(sections[0]));
  assert.deepEqual(descriptor, { abi: 65536, profile: offer.profile, name, role });
}

export class Guest {
  #exports;
  #input;
  #output;

  constructor(module, rate = offer.rate) {
    this.#exports = new WebAssembly.Instance(module, {}).exports;
    assert.equal(this.#exports.flow_version(), 65536);
    this.#input = region(this.#exports, 0);
    this.#output = region(this.#exports, 1);
    const ready = decodeValue(this.#call(1, encodeValue({ ...offer, rate })));
    assert.equal(ready.capacity, offer.capacity);
    assert.equal(ready.maxBytes, 65536);
    this.hello = structuredClone(ready.description);
  }

  checkIntroduction(actual, expected) {
    assert.deepEqual(actual, { ...expected, profile: offer.profile, encodings: ['f32'], transport: 'flow' });
    assert.throws(() => this.#exports.memory.grow(1), RangeError);
  }

  headerOnly(outputBytes, frames = 2) {
    // Two stereo frames require 16 bytes.
    const bytes = new Uint8Array(24);
    const prefix = new DataView(bytes.buffer);
    prefix.setUint32(8, frames, true);
    prefix.setUint32(20, outputBytes, true);
    this.#call(3, bytes);
  }

  #call(opcode, payload) {
    this.#input.set(payload);
    const size = this.#exports.flow_call(opcode, payload.length);
    if (size < 0) throw new RangeError(`FLOW operation ${opcode} failed with code ${size}`);
    assert.ok(size <= this.#output.length);
    return this.#output.slice(0, size);
  }

  signal(message, data = new Uint8Array()) {
    const meta = encodeValue(message);
    const body = new Uint8Array(aligned(4 + meta.length) + data.length);
    new DataView(body.buffer).setUint32(0, meta.length, true);
    body.set(meta, 4);
    body.set(data, body.length - data.length);
    const reply = this.#call(5, body);
    if (!reply.length) return undefined;
    const length = new DataView(reply.buffer).getUint32(0, true);
    assert.equal(reply.length, aligned(4 + length));
    return structuredClone(decodeValue(reply.subarray(4, 4 + length)));
  }

  render({ type = 'render', t0, frames, input, sidechain, ...value }) {
    assert.equal(type, 'render');
    if (input) value.hasInput = true;
    if (sidechain) value.hasSidechain = true;
    return this.#work({ t0, frames, input, sidechain }, value);
  }

  live({ t0 = 0, frames = 512, input, bpm = 120 }) {
    return this.#work({ t0, frames, input }, bpm);
  }

  #work({ t0, frames, input, sidechain }, value) {
    const meta = encodeValue(value);
    const start = aligned(24 + meta.length);
    const size = (input?.byteLength ?? 0) + (sidechain?.byteLength ?? 0);
    const body = new Uint8Array(start + size);
    const prefix = new DataView(body.buffer);
    prefix.setBigUint64(0, BigInt(t0), true);
    prefix.setUint32(8, frames, true);
    prefix.setUint32(12, meta.length, true);
    prefix.setUint32(16, size, true);
    prefix.setUint32(20, frames * 8, true);
    body.set(meta, 24);
    if (input) body.set(bytes(input), start);
    if (sidechain) body.set(bytes(sidechain), start + size - sidechain.byteLength);
    const result = this.#call(3, body);
    assert.equal(result.length, frames * 8);
    return new Float32Array(result.buffer);
  }

  close() {
    assert.equal(this.#call(9, new Uint8Array()).length, 0);
  }
}
