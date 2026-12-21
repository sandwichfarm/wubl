const BLOCK_MS = 512 * 1000 / 48000;
const COALESCED_MS = BLOCK_MS * 3;
const ACTIVE_PING_CLOCKS = 1;
const ACTIVE_PING_INTERVAL = 8;
const MISSED_CLOCKS = 4;
const IDLE_PING_CLOCKS = 96;

type Endpoint = Worker | MessagePort;
interface MonitorOptions {
  worker: () => Endpoint | null;
  ping: (id: number) => void;
  failed: (reason: string) => void;
  wallCheck: () => void;
  idle: () => boolean;
}

/** Owns worker heartbeats, close watching, and the audio-clock miss window. */
export class SinkMonitor {
  private timer?: ReturnType<typeof setInterval>;
  private closeWatch?: { port: MessagePort; listener: EventListener; owned: boolean };
  private monitorAt = 0;
  private clockAt = 0;
  private pingSequence = 0;
  private pendingPing?: { id: number; at: number };
  private graceUntil = 0;
  private lastNow?: number;
  private clock = 0;
  private lastProgress = 0;
  private lastPing = -ACTIVE_PING_INTERVAL;
  private lastIdlePing = -IDLE_PING_CLOCKS;
  private pending?: { clock: number; at: number };
  private sequence = 0;
  private wasActive = false;

  constructor(private readonly options: MonitorOptions) {}

  watchWorker(endpoint: Endpoint, combined: boolean): void {
    if (this.closeWatch) return;
    let port: MessagePort | undefined, workerPort: MessagePort | undefined;
    let owned = false;
    try {
      if (combined) port = endpoint as MessagePort;
      else {
        const channel = new MessageChannel();
        port = channel.port1;
        workerPort = channel.port2;
        owned = true;
      }
      const currentPort = port;
      const listener: EventListener = () => {
        if (this.options.worker() === endpoint) this.options.failed('sink worker closed');
      };
      currentPort.addEventListener('close', listener);
      currentPort.start();
      this.closeWatch = { port: currentPort, listener, owned };
      if (workerPort) endpoint.postMessage({t:'watch',port:workerPort}, [workerPort]);
    } catch {
      if (port) {
        if (this.closeWatch?.port === port) this.stopCloseWatch();
        else if (owned) port.close();
      }
      workerPort?.close();
      // Some runtimes lack close-event support; the bounded heartbeat remains active.
    }
  }

  start(): void {
    if (this.timer !== undefined || !this.options.worker()) return;
    this.monitorAt = performance.now();
    this.timer = setInterval(() => this.checkWall(), 250);
    this.checkWall();
  }

  advance(now: number, active: boolean): void {
    if (!this.options.worker() || !Number.isFinite(now)) return;
    this.clockAt = performance.now();
    this.pendingPing = undefined;
    this.advanceClock(now, active);
  }

  progress(): void {
    this.pendingPing = undefined;
    this.pending = undefined;
    this.lastProgress = this.clock;
  }

  stopWhenIdle(): void {
    if (this.options.idle()) this.stopTimer();
  }

  stop(): void {
    this.stopTimer();
    this.stopCloseWatch();
    this.pending = undefined;
    this.lastNow = undefined;
    this.clock = 0;
    this.lastProgress = 0;
    this.lastPing = -ACTIVE_PING_INTERVAL;
    this.lastIdlePing = -IDLE_PING_CLOCKS;
    this.wasActive = false;
  }

  private checkWall(): void {
    const worker = this.options.worker();
    if (!worker) { this.stopTimer(); return; }
    const now = performance.now();
    if (this.monitorAt && now - this.monitorAt > 500) this.graceUntil = now + 500;
    this.monitorAt = now;
    if (!this.clockIsRecent(now)) this.checkWallHeartbeat(now);
    this.options.wallCheck();
    this.stopWhenIdle();
  }

  private clockIsRecent(now: number): boolean {
    return this.clockAt > 0 && now - this.clockAt < 500;
  }

  private checkWallHeartbeat(now: number): void {
    if (this.pendingPing) {
      if (now - this.pendingPing.at >= 900 && now >= this.graceUntil) this.options.failed('sink worker unresponsive');
      return;
    }
    this.pendingPing = { id: ++this.pingSequence, at: now };
    try { this.options.ping(this.pendingPing.id); }
    catch { this.options.failed('sink worker unavailable'); }
  }

  private advanceClock(now: number, active: boolean): void {
    if (this.lastNow !== undefined) {
      const gap = now - this.lastNow;
      if (gap <= 0 || gap > COALESCED_MS) {
        this.resetAfterCoalescedClock(now, active);
        return;
      }
    }
    this.lastNow = now;
    this.clock++;
    if (this.wasActive && !active) this.pending = undefined;
    this.wasActive = active;
    if (this.pending) {
      this.checkClockHeartbeat(now);
      return;
    }
    if (this.pingDue(active)) this.sendClockPing(active, now);
  }

  private resetAfterCoalescedClock(now: number, active: boolean): void {
    this.lastNow = now;
    this.clock++;
    this.pending = undefined;
    this.lastProgress = this.clock;
    this.lastPing = this.clock - ACTIVE_PING_INTERVAL;
    this.lastIdlePing = this.wasActive && !active ? this.clock - IDLE_PING_CLOCKS : this.clock;
    this.wasActive = active;
  }

  private checkClockHeartbeat(now: number): void {
    const pending = this.pending;
    if (!pending || this.clock - pending.clock < MISSED_CLOCKS || now - pending.at < (MISSED_CLOCKS - 1) * BLOCK_MS) return;
    this.pending = undefined;
    this.options.failed('sink worker unresponsive');
  }

  private pingDue(active: boolean): boolean {
    return active
      ? this.clock - this.lastProgress >= ACTIVE_PING_CLOCKS && this.clock - this.lastPing >= ACTIVE_PING_INTERVAL
      : this.clock - this.lastIdlePing >= IDLE_PING_CLOCKS;
  }

  private sendClockPing(active: boolean, now: number): void {
    const id = ++this.sequence;
    this.pending = { clock: this.clock, at: now };
    this.lastPing = this.clock;
    if (!active) this.lastIdlePing = this.clock;
    try { this.options.ping(id); }
    catch { this.pending = undefined; this.options.failed('sink worker unavailable'); }
  }

  private stopTimer(): void {
    if (this.timer === undefined) return;
    clearInterval(this.timer);
    this.timer = undefined;
    this.pendingPing = undefined;
  }

  private stopCloseWatch(): void {
    const watch = this.closeWatch;
    if (!watch) return;
    watch.port.removeEventListener('close', watch.listener);
    if (watch.owned) watch.port.close();
    this.closeWatch = undefined;
  }
}
