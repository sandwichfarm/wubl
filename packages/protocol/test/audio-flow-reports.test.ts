import { expect, it } from 'vitest';
import { Op } from '@sandwichfarm/flow/types';
import { encodeRecord, decodeRecord } from '@sandwichfarm/flow/wire';
import { encodeValue } from '@sandwichfarm/flow/cbor';
import { decodeDeviceSignal, encodeDeviceSignal, MAX_REPORT_ENTRIES, MAX_REPORT_TEXT, type ReportMessage } from '../src/index.ts';

const header = {
  type: 'report', t0: 48000, frames: 512, dropped: 0,
  summary: { inferred: 0, adjusted: 1, infeasible: 0, limited: 0 },
} as const;

function exchange(report: ReportMessage) {
  const packed = encodeDeviceSignal(report);
  const buffer = encodeRecord({ op: Op.Signal, generation: 1, id: 1, ...packed });
  expect(buffer.byteLength).toBeLessThanOrEqual(256 * 1024);
  const record = decodeRecord(buffer);
  expect(decodeDeviceSignal(record.meta, record.data)).toEqual(report);
  return packed;
}

it('preserves the maximum performance report in a single bounded FLOW signal', () => {
  const large = Number.MAX_SAFE_INTEGER;
  const report: ReportMessage = {
    ...header, dropped: large, t0: large - 512,
    summary: { inferred: large, adjusted: large, infeasible: large, limited: large },
    entries: Array.from({ length: MAX_REPORT_ENTRIES }, () => ({
      kind: 'adjusted', mode: 'ASSIST',
      detail: '弦'.repeat(MAX_REPORT_TEXT), suggestion: '音'.repeat(MAX_REPORT_TEXT),
      event: large, note: 60.5, frame: large, bar: large, beat: 2.5,
    })),
  };
  expect(() => encodeValue(report)).toThrow('byte limit');
  const { meta, data } = exchange(report);
  expect(data?.byteLength).toBe(245760);
  expect(encodeValue(meta).length).toBeLessThan(14 * 1024);
  expect(meta).toMatchObject({ format: 'utf16le/1' });
});

it('preserves compact plain maps, optional fields, multilingual text and a cut surrogate', () => {
  const basic = { ...header, entries: [{ kind: 'adjusted', detail: 'ordinary' }] } as const;
  expect(exchange(basic)).toEqual({ meta: basic });
  const special = { ...header, entries: [{ kind: 'adjusted', detail: '𝄞\uD834' }] } as const;
  expect(exchange(special).data).toEqual(Uint8Array.of(0x34, 0xd8, 0x1e, 0xdd, 0x34, 0xd8));
  const detail = '𝄞'.repeat(120);
  const repeated: ReportMessage = {
    ...header, summary: { ...header.summary, adjusted: 0, inferred: 128 },
    entries: Array.from({ length: 128 }, () => ({ kind: 'inferred', detail })),
  };
  expect(exchange(repeated).data?.byteLength).toBe(61440);
});

it('decodes an independently written row with a fixed field order', () => {
  const entries = [[1, 3, 1, 1, 17, 64, 48112, 4, 2.125]];
  const meta = { ...header, format: 'utf16le/1', entries };
  const entry = {
    kind: 'adjusted', mode: 'HUMAN', detail: 'Ω', suggestion: 'é', event: 17,
    note: 64, frame: 48112, bar: 4, beat: 2.125,
  };
  expect(decodeDeviceSignal(meta, Uint8Array.of(0xa9, 0x03, 0xe9, 0x00))).toEqual({ ...header, entries: [entry] });
});

it('rejects unknown encodings, invalid rows, text overruns and unclaimed tail bytes', () => {
  const row = [1, 1, 1, 0, null, null, null, null, null];
  const meta = { ...header, format: 'utf16le/1', entries: [row] };
  const valid = Uint8Array.of(0x41, 0);
  for (const data of [undefined, valid.subarray(0, 1), Uint8Array.of(0x41, 0, 0), Uint8Array.of(0x20, 0)]) {
    expect(() => decodeDeviceSignal(meta, data)).toThrow('report');
  }
  for (const format of [undefined, 'utf16be/1']) {
    expect(() => decodeDeviceSignal({ ...meta, format }, valid)).toThrow('report format');
  }
  for (const entries of [
    null, Array(257).fill(row), [row.slice(1)], [[5, ...row.slice(1)]], [[1, 4, ...row.slice(2)]],
    [[1, 1, 241, ...row.slice(3)]], [[1, 1, 1, 0, NaN, ...row.slice(5)]],
  ]) expect(() => decodeDeviceSignal({ ...meta, entries }, valid)).toThrow('report');
});
