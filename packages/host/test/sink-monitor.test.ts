import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SinkMonitor } from '../src/sink-monitor.ts';

const ports: MessagePort[] = [];
function channel() {
  const pair = new MessageChannel();
  ports.push(pair.port1, pair.port2);
  return pair;
}

function fixture() {
  const endpoint = channel().port1;
  const worker = vi.fn<() => MessagePort | null>(() => endpoint);
  const ping = vi.fn(), failed = vi.fn(), wallCheck = vi.fn(), idle = vi.fn(() => false);
  const monitor = new SinkMonitor({ worker, ping, failed, wallCheck, idle });
  return { monitor, worker, endpoint, ping, failed, wallCheck, idle };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  for (const port of ports.splice(0)) port.close();
});

it.each(['start', 'transfer'])('closes both private watch ports on %s failure and retains the heartbeat', point => {
  const { monitor, endpoint, failed, ping } = fixture();
  const pair = channel();
  const closeLocal = vi.spyOn(pair.port1, 'close');
  const closeRemote = vi.spyOn(pair.port2, 'close');
  vi.stubGlobal('MessageChannel', class { port1 = pair.port1; port2 = pair.port2; });
  const unsupported = () => { throw Error('operation unsupported'); };
  if (point === 'start') vi.spyOn(pair.port1, 'start').mockImplementation(unsupported);
  else vi.spyOn(endpoint, 'postMessage').mockImplementation(unsupported);
  monitor.watchWorker(endpoint, false);
  expect(closeLocal).toHaveBeenCalledOnce();
  expect(closeRemote).toHaveBeenCalledOnce();
  expect(failed).not.toHaveBeenCalled();
  monitor.start();
  expect(ping).toHaveBeenCalledExactlyOnceWith(1);
  vi.advanceTimersByTime(1000);
  expect(failed).toHaveBeenCalledExactlyOnceWith('sink worker unresponsive');
  monitor.stop();
  expect(vi.getTimerCount()).toBe(0);
});

it('leaves a shared control port open when it lacks close-event support', () => {
  const { monitor, endpoint, failed } = fixture();
  const close = vi.spyOn(endpoint, 'close');
  vi.spyOn(endpoint, 'start').mockImplementation(() => { throw Error('unsupported'); });
  monitor.watchWorker(endpoint, true);
  monitor.stop();
  expect(close).not.toHaveBeenCalled();
  expect(failed).not.toHaveBeenCalled();
});

it('starts heartbeat monitoring even when no private channel can be created', () => {
  const { monitor, endpoint, ping, failed } = fixture();
  vi.stubGlobal('MessageChannel', class { constructor() { throw Error('quota exceeded'); } });
  monitor.watchWorker(endpoint, false);
  monitor.advance(0, true);
  expect(ping).toHaveBeenCalledExactlyOnceWith(1);
  expect(failed).not.toHaveBeenCalled();
  monitor.stop();
});

it('installs only one close listener, ignoring a stale worker close after replacement', () => {
  const { monitor, endpoint, worker, failed } = fixture();
  const start = vi.spyOn(endpoint, 'start');
  monitor.watchWorker(endpoint, true);
  monitor.watchWorker(endpoint, true);
  expect(start).toHaveBeenCalledOnce();
  worker.mockReturnValue(null);
  endpoint.dispatchEvent(new Event('close'));
  expect(failed).not.toHaveBeenCalled();
  monitor.stop();
  worker.mockReturnValue(endpoint);
  endpoint.dispatchEvent(new Event('close'));
  expect(failed).not.toHaveBeenCalled();
});

it.each(['wall', 'audio'])('surfaces an undeliverable %s ping immediately', clock => {
  const { monitor, failed, ping } = fixture();
  ping.mockImplementation(() => { throw Error('detached port'); });
  if (clock === 'wall') monitor.start();
  else monitor.advance(100, true);
  expect(failed).toHaveBeenCalledExactlyOnceWith('sink worker unavailable');
  monitor.stop();
  expect(vi.getTimerCount()).toBe(0);
});

it('suppresses duplicate wall pings while audio clocks are fresh and stops when the worker leaves', () => {
  const { monitor, worker, ping, wallCheck } = fixture();
  monitor.advance(Number.NaN, true);
  expect(ping).not.toHaveBeenCalled();
  monitor.advance(10, true);
  monitor.progress();
  monitor.start();
  vi.advanceTimersByTime(499);
  expect(ping).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(1);
  expect(ping).toHaveBeenCalledTimes(2);
  expect(wallCheck).toHaveBeenCalledTimes(3);
  worker.mockReturnValue(null);
  vi.advanceTimersByTime(250);
  expect(vi.getTimerCount()).toBe(0);
  expect(wallCheck).toHaveBeenCalledTimes(3);
});

it('starts a new idle window after playback stops, including a coalesced clock', () => {
  const { monitor, ping, failed } = fixture();
  monitor.advance(10, true);
  monitor.advance(20, false);
  expect(ping).toHaveBeenCalledTimes(2);
  monitor.progress();
  monitor.advance(30, true);
  monitor.advance(100, false);
  monitor.advance(110, false);
  expect(ping).toHaveBeenCalledTimes(3);
  expect(failed).not.toHaveBeenCalled();
  monitor.stop();
});

it('requires four missed audio clocks and a full elapsed miss window after the last ping', () => {
  const { monitor, failed, ping } = fixture();
  for (const t of [0,5,10,15,20,31]) monitor.advance(t,true);
  expect(ping).toHaveBeenCalledOnce();
  expect(failed).not.toHaveBeenCalled();
  monitor.advance(32,true);
  expect(failed).toHaveBeenCalledExactlyOnceWith('sink worker unresponsive');
  monitor.stop();
});

it('forgives coalesced audio clocks and starts a fresh miss count after the next progress', () => {
  const { monitor, failed, ping } = fixture();
  for (const t of [0,10,20,30,200,210,220,230,240]) monitor.advance(t,true);
  expect(ping).toHaveBeenCalledTimes(2);
  monitor.progress();
  monitor.advance(250,true);
  expect(failed).not.toHaveBeenCalled();
  monitor.stop();
});

it('gives a suspended wall clock one grace period without duplicating the watchdog', () => {
  const { monitor, failed, ping } = fixture();
  monitor.start();
  monitor.start();
  expect(vi.getTimerCount()).toBe(1);
  vi.setSystemTime(Date.now() + 2000);
  vi.advanceTimersByTime(749);
  expect(failed).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(failed).toHaveBeenCalledExactlyOnceWith('sink worker unresponsive');
  expect(ping).toHaveBeenCalledOnce();
  monitor.stop();
});
