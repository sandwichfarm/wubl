import { describe, expect, it } from 'vitest';
import { currentOf, short, timeline } from '../src/ui/feed-view.ts';
import { countdown, customSats, invoiceExpiry, isInvoice, ZAP_AMOUNTS } from '../src/ui/zap-view.ts';

// BOLT 11's own examples: one with a 60 s expiry field, one with the default hour.
const MINUTE = 'lnbc2500u1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpuaztrnwngzn3kdzw5hydlzf03qdgm2hdq27cqv3agm2awhz5se903vruatfhq77w3ls4evs3ch9zw97j25emudupq63nyw24cg27h2rspfj9srp';
const HOUR = 'lnbc1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdpl2pkx2ctnv5sxxmmwwd5kgetjypeh2ursdae8g6twvus8g6rfwvs8qun0dfjkxaq8rkx3yf5tcsyz3d73gafnh3cax9rn449d9p5uxz9ezhhypd0elx87sjle52x86fux2ypatgddc6k63n7erqz25le42c4u4ecky03ylcqca784w';
const SIGNED_AT = 1_496_314_658_000;

describe('FEED comments panel', () => {
  const c = (id: string, position: number | undefined, createdAt = 0) => ({ id, position, createdAt });

  it('lists timed comments by their place in the song, then whole-song ones, oldest first', () => {
    const list = [c('whole-new', undefined, 9), c('late', 72.5), c('whole-old', undefined, 1), c('early', 3, 5), c('early-first', 3, 2)];
    expect(timeline(list).map((x) => x.id)).toEqual(['early-first', 'early', 'late', 'whole-old', 'whole-new']);
  });

  it('marks the last timed comment at or before the playhead', () => {
    const list = [c('a', 3), c('b', 72.5), c('whole', undefined)];
    expect(currentOf(list, undefined)).toBeNull();
    expect(currentOf(list, 2.9)).toBeNull();
    expect(currentOf(list, 3)).toBe('a');
    expect(currentOf(list, 80)).toBe('b');
  });
});

describe('FEED zap dialog', () => {
  it('offers 21 to 21K sats, labelled short', () => {
    expect(ZAP_AMOUNTS.map(short)).toEqual(['21', '100', '500', '1K', '5K', '21K']);
  });

  it('reads whole sats from the custom field', () => {
    expect(customSats(' 2 100 ')).toBe(2100);
    expect(customSats('21,000')).toBe(21000);
    for (const bad of ['', '0', '1.5', '-5', '1e3', 'abc', '10000001']) expect(customSats(bad)).toBeNull();
  });

  it('counts down in m:ss, never below zero', () => {
    expect(countdown(83_000)).toBe('1:23');
    expect(countdown(59_001)).toBe('1:00');
    expect(countdown(3_600_000)).toBe('60:00');
    expect(countdown(-5)).toBe('0:00');
  });

  it('reads an invoice’s expiry, the default hour, and falls back when it can’t', () => {
    expect(invoiceExpiry(MINUTE, SIGNED_AT)).toBe(SIGNED_AT + 60_000);
    expect(invoiceExpiry(HOUR, SIGNED_AT)).toBe(SIGNED_AT + 3_600_000);
    // Far from now, or not an invoice: an hour from now.
    expect(invoiceExpiry(MINUTE, SIGNED_AT + 30 * 86_400_000)).toBe(SIGNED_AT + 30 * 86_400_000 + 3_600_000);
    expect(invoiceExpiry('lnbcrt1fake', 1000)).toBe(1000 + 3_600_000);
  });

  it('only lets an invoice-shaped string into the QR and the lightning: link', () => {
    expect(isInvoice(MINUTE)).toBe(true);
    expect(isInvoice(MINUTE.toUpperCase())).toBe(true);
    for (const bad of ['javascript:alert(1)', 'lnbc1 x', 'https://x.example', `${MINUTE}?amount=1`]) expect(isInvoice(bad)).toBe(false);
  });
});
