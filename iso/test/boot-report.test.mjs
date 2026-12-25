import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processSamples, removalCheck } from '../boot-report.mjs';

const attached = {
  usb: 'sda', toram: '498 7', medium: 'tmpfs', uptime: 52.44, mem_used_mb: 1109,
  studio: true, engine: true, pipewire: true, cage: true,
};
const detached = { ...attached, usb: '', uptime: 114.92, mem_used_mb: 1251 };

test('record the first complete process sample and peak guest memory while running', () => {
  const booting = { ...attached, engine: false, mem_used_mb: 1500 };
  assert.throws(() => processSamples([booting]), /No report/);
  assert.deepEqual(processSamples([booting, attached, detached]), { first: attached, peak_guest_mib: 1251 });
});

test('an absent drive or incomplete report cannot establish the initial state', () => {
  for (const before of [undefined, detached, { ...attached, uptime: null }, { ...attached, medium: '/dev/sda' }]) {
    assert.throws(() => removalCheck(before), /boot drive/);
  }
});

test('removal needs a later sample from the running RAM session', () => {
  const removed = removalCheck(attached);
  assert.ok(removed(detached));
  for (const change of [
    { uptime: attached.uptime }, { uptime: 2 }, { usb: 'sda' }, { usb: undefined },
    { medium: '/dev/sda' }, { toram: '' }, { studio: false }, { engine: false },
    { pipewire: false }, { cage: false },
  ]) assert.ok(!removed({ ...detached, ...change }));
});
