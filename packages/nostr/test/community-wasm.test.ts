import { expect, it } from 'vitest';
import {
  deletion_scope, DeletionScope, first_page, fits_without_encoding, held_slots, next_page, select_relays,
} from '../src/generated/community.js';
import { isPrivateHost } from '../src/preferences.ts';
import { checkTime, copyUnsigned, kinds, limit, unsigned } from '../src/wire.ts';
import { alice } from './fixtures.ts';

it('rejects invalid clocks and bounds size estimates at the JS to Wasm integer boundary', () => {
  const event = unsigned(alice.pk, kinds.follows, [], '', 0);
  expect(() => checkTime(event, Number.NaN)).toThrow('Event is too far in the future');
  expect(() => copyUnsigned({ ...event, content: 'a'.repeat(limit.event) })).toThrow('Malformed event');
  for (const n of [limit.event, 0xffff_ffff]) {
    expect(fits_without_encoding(n, 0)).toBe(false);
    expect(fits_without_encoding(0, n)).toBe(false);
  }
});

it('retains the ownership and replacement-time boundaries on deletion requests', () => {
  expect(deletion_scope(kinds.deletion, kinds.song, true, 10, 10)).toBe(DeletionScope.IdOrAddress);
  expect(deletion_scope(kinds.deletion, kinds.song, true, 9, 10)).toBe(DeletionScope.Id);
  expect(deletion_scope(kinds.deletion, kinds.song, false, 10, 10)).toBe(DeletionScope.None);
  expect(deletion_scope(kinds.quote, kinds.song, true, 10, 10)).toBe(DeletionScope.None);
  expect(deletion_scope(kinds.deletion, kinds.deletion, true, 10, 10)).toBe(DeletionScope.None);
});

it('stops scanning after the 5,000th candidate even when all matches fail verification', () => {
  expect(first_page(1.5, false)).toBe(0);
  expect(first_page(Number.NaN, false)).toBe(0);
  const pages: number[] = [];
  for (let n = first_page(1, true); n > 0 && pages.length < 10; n = next_page(n, n, false)) pages.push(n);
  expect(pages).toEqual([100, 200, 400, 800, 1600, 3200, 5000]);
});

it('rejects partial, sparse and oversized packed outbox rows without retaining stale selections', () => {
  const route = (row: number[]) => Array.from(select_relays(Uint32Array.from(row), 2, 1));
  const good = [0, 1, 0];
  for (const bad of [[1], [1, 1], [2, 0], [1, 1, 4], [1, 0xffff_ffff]]) {
    expect(route([...good, ...bad])).toEqual([]);
    expect(route(good)).toEqual([0, 0]);
  }
  expect(held_slots(1, true)).toBe(1);
  expect(held_slots(8, true)).toBe(6);
  expect(held_slots(8, false)).toBe(8);
});

it('distinguishes Teredo and exact local domains from similar public names', () => {
  expect(isPrivateHost('[2001:0:1234::1]')).toBe(true);
  expect(isPrivateHost('[2001:1234::1]')).toBe(false);
  expect(isPrivateHost('home.arpa.')).toBe(true);
  expect(isPrivateHost('relay.home.arpa')).toBe(true);
  expect(isPrivateHost('relay.public-home.arpa')).toBe(false);
});
