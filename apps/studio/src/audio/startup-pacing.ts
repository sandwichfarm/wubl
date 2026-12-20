import type { LoadGovernor } from './load.ts';

interface Transport { readonly frontier: number }
interface LiveDispatch {
  playing(): Transport | undefined;
  returnThroughMaster(): boolean;
  pump(frame: number, target: number, restart?: number): void;
}
type Delivery = Pick<LoadGovernor, 'inFlightSince' | 'afterDelivery' | 'mainThreadBusy'>;

/**
 * The first note can be considerably more expensive than the next hundred.
 * When several instrument waves overtake the inserts of the first one, even
 * an otherwise sustainable song can miss its very first mixer deadline.
 *
 * Give the earliest chains a chance to finish. Keep the same target, allow
 * at most three blocks of deferral, and always dispatch the next two blocks.
 * A missing reply must never prevent the next clock from advancing playback.
 */
export class StartupPacing {
  private transport?: Transport;
  private first = 0;
  private expires = 0;
  private serializeUntil = 0;
  private ticket = 0;

  constructor(private readonly block: number, private readonly load: Delivery, private readonly live: LiveDispatch) {}

  reset() {
    this.transport = undefined;
    this.expires = 0;
    this.cancelWakeup();
  }

  private cancelWakeup() {
    this.ticket++;
    this.load.afterDelivery = undefined;
  }

  clock(frame: number, target: number, restart?: number) {
    const current = this.live.playing();
    if (current !== this.transport) {
      this.reset();
      if (current) {
        this.transport = current;
        this.first = current.frontier;
        // A return feeding the master has two serial stages after the last
        // instrument. Keep the second wave behind the first one if time allows.
        this.serializeUntil = this.first + (this.live.returnThroughMaster() ? 2 * this.block : 0);
        this.expires = performance.now() + 250;
      }
    }
    if (!current || !this.expires) return this.live.pump(frame, target, restart);
    this.fill(current, frame, target, restart);
  }

  private capacity(frontier: number) {
    return frontier < this.serializeUntil ? 1 : 2;
  }

  private fill(song: Transport, frame: number, target: number, restart?: number) {
    this.cancelWakeup();
    const from = song.frontier;
    if (from < frame || from < this.first || from >= this.first + 12 * this.block || performance.now() >= this.expires) {
      this.expires = 0;
      return this.live.pump(frame, target, restart);
    }
    const available = Math.max(0, this.capacity(from) - this.load.inFlightSince(this.first));
    const floor = Math.max(frame + 2 * this.block, target - 3 * this.block);
    const end = Math.min(target, Math.max(floor, from + available * this.block));
    this.live.pump(frame, end, restart);
    if (song.frontier < target && end < target) this.waitForRoom(song, frame, target, restart);
  }

  private waitForRoom(song: Transport, frame: number, target: number, restart?: number) {
    const ticket = this.ticket;
    const held = song.frontier;
    const wake = () => {
      if (this.load.inFlightSince(this.first) >= this.capacity(held)) return;
      this.load.afterDelivery = undefined;
      // Finish the current reply, including all its bus and capture readers,
      // before dispatching more work. A newer clock supersedes this target.
      queueMicrotask(() => {
        if (ticket !== this.ticket || this.live.playing() !== song || held !== song.frontier) return;
        const start = performance.now();
        if (start >= this.expires) return;
        this.fill(song, frame, target, restart);
        const end = performance.now();
        this.load.mainThreadBusy(end - start, song.frontier - held, end);
      });
    };
    this.load.afterDelivery = wake;
    wake(); // Frozen tracks and empty plans can finish synchronously.
  }
}
