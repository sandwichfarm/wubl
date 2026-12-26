import type { Result } from '@sandwichfarm/flow/types';
import { checkReport, MAX_REPORT_ENTRIES, MAX_REPORT_TEXT, PERFORMER_MODES, REPORT_KINDS } from './index.ts';
import type { Hello, ReportEntry, ReportMessage } from './index.ts';
import { finite, integer, record, requireAudio } from './audio-flow-fields.ts';
import { bytes } from './audio-flow-pcm.ts';

const FORMAT = 'utf16le/1';

/** Keep the common case as one ordinary map. A worst-case report exceeds even
 * 256 KiB of UTF-8. Its 122,880 UTF-16 units and 256 compact rows fit in one signal. */
export function reportSignal(report: ReportMessage): { meta: unknown; data?: Uint8Array } {
  let units = 0;
  let surrogate = false;
  for (const { detail, suggestion = '' } of report.entries) {
    units += detail.length + suggestion.length;
    surrogate ||= /[\ud800-\udfff]/u.test(detail) || /[\ud800-\udfff]/u.test(suggestion);
  }
  // Upper bounds include map keys, fixed fields, string lengths and nine bytes per scalar.
  if (!surrogate && 192 + report.entries.length * 128 + units * 3 <= 65536) return { meta: report };
  const data = new Uint8Array(units * 2);
  const view = new DataView(data.buffer);
  let offset = 0;
  function text(value: string) {
    for (let i = 0; i < value.length; i++) {
      view.setUint16(offset, value.charCodeAt(i), true);
      offset += 2;
    }
    return value.length;
  }
  const entries = report.entries.map(e => [
    REPORT_KINDS.indexOf(e.kind), e.mode ? PERFORMER_MODES.indexOf(e.mode) + 1 : 0,
    text(e.detail), text(e.suggestion ?? ''), e.event ?? null, e.note ?? null,
    e.frame ?? null, e.bar ?? null, e.beat ?? null,
  ]);
  return { meta: { ...report, format: FORMAT, entries }, data };
}

function unpack(rows: unknown, data: Uint8Array): ReportEntry[] {
  requireAudio(Array.isArray(rows) && rows.length <= MAX_REPORT_ENTRIES, 'report rows');
  const view = bytes(data, data.byteLength);
  let offset = 0;
  function text(length: unknown): string {
    requireAudio(integer(length, 0, MAX_REPORT_TEXT) && length * 2 <= view.byteLength - offset, 'report text');
    let value = '';
    for (let i = 0; i < length; i++) {
      value += String.fromCharCode(view.getUint16(offset, true));
      offset += 2;
    }
    return value;
  }
  const entries = rows.map((row: unknown) => {
    requireAudio(Array.isArray(row) && row.length === 9, 'report tuple');
    const [kind, mode, detail, suggestion, ...numbers] = row as unknown[];
    requireAudio(integer(kind, 0, REPORT_KINDS.length - 1) && integer(mode, 0, PERFORMER_MODES.length), 'report category');
    requireAudio(numbers.every(n => n === null || finite(n)), 'report values');
    const [event, note, frame, bar, beat] = numbers.map(n => finite(n) ? n : undefined);
    const entry = { kind: REPORT_KINDS[kind]!, mode: PERFORMER_MODES[mode - 1], detail: text(detail),
      suggestion: text(suggestion), event, note, frame, bar, beat };
    requireAudio(entry.detail.trim(), 'report detail');
    return entry;
  });
  requireAudio(offset === view.byteLength, 'report length');
  return entries;
}

export function deviceReport(meta: Record<string, unknown>, data?: Uint8Array): ReportMessage {
  const packed = meta.format === FORMAT;
  requireAudio(packed ? !!data?.byteLength : meta.format === undefined && !data?.byteLength, 'report format');
  const report = checkReport(packed ? { ...meta, entries: unpack(meta.entries, data!) } : meta);
  if (typeof report === 'string') throw new TypeError(report);
  return report;
}

/** Only a declared report for this exact interval can accompany a native result.
 * The caller commits the validated reports and PCM together after all checks. */
export function decodeAudioReport(meta: unknown, data: Uint8Array | undefined, hello: Hello | undefined,
  result: Pick<Result, 'start' | 'count'>): ReportMessage {
  const report = hello?.reports === true && record(meta) && meta.type === 'report' ? deviceReport(meta, data) : undefined;
  if (!report || report.t0 !== result.start || report.frames !== result.count) throw new TypeError('invalid processor effect');
  return report;
}
