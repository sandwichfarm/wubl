import { StartupWindow } from '@wubl/engine';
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
  private readonly window: StartupWindow;
  private ticket = 0;

  constructor(private readonly block: number, private readonly load: Delivery, private readonly live: LiveDispatch) {
    this.window = new StartupWindow(block);
  }

  reset() {
    this.transport = undefined;
    this.window.reset();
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
        this.window.start(this.first, this.live.returnThroughMaster(), performance.now());
      }
    }
    if (!current || !this.window.active()) return this.live.pump(frame, target, restart);
    this.fill(current, frame, target, restart);
  }

  private fill(song: Transport, frame: number, target: number, restart?: number) {
    this.cancelWakeup();
    // Unfinished stopped audition still occupies the same guest queues after Play.
    // Always dispatch the first note now. Only later waves can wait for that work.
    const active = this.load.inFlightSince(this.first, frame);
    const limit = this.window.limit(song.frontier, frame, target, performance.now(), active);
    const end = song.frontier === this.first ? Math.max(limit, Math.min(target, this.first + this.block)) : limit;
    this.live.pump(frame, end, restart);
    if (song.frontier < target && end < target) this.waitForRoom(song, frame, target, restart);
  }

  private waitForRoom(song: Transport, frame: number, target: number, restart?: number) {
    const ticket = this.ticket;
    const held = song.frontier;
    const wake = () => {
      if (!this.window.has_room(held, this.load.inFlightSince(this.first, frame))) return;
      this.load.afterDelivery = undefined;
      // Finish the current reply, including all its bus and capture readers,
      // before dispatching more work. A newer clock supersedes this target.
      queueMicrotask(() => {
        if (ticket !== this.ticket || this.live.playing() !== song || held !== song.frontier) return;
        const start = performance.now();
        if (this.window.expired(start)) return;
        this.fill(song, frame, target, restart);
        const end = performance.now();
        this.load.mainThreadBusy(end - start, song.frontier - held, end);
      });
    };
    this.load.afterDelivery = wake;
    wake(); // Frozen tracks and empty plans can finish synchronously.
  }
}
