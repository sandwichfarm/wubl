import type { SidechainRouter } from '@wubl/engine';
import type { Render } from '@wubl/protocol';
import type { ChainJob } from './sessions.ts';

export interface SidechainRender extends Pick<Render, 't0' | 'frames' | 'events' | 'bpm' | 'playing'> {
  ready?: boolean;
  sidechain?: Float32Array;
}

/** One FIFO per receiver that has actually waited for a source. Each entry
 * references one existing graph job and its render. Silence takes its turn too. */
export class SidechainOrder {
  private readonly queue: ChainJob[] = [];

  constructor(
    private readonly router: SidechainRouter,
    private readonly post: (job: ChainJob, render: SidechainRender) => void,
    private readonly expire: (earliest: number) => void,
  ) {}

  get pending() { return this.queue.length > 0; }

  schedule(job: ChainJob, render: SidechainRender, source: number | Float32Array | null) {
    job.waitingForSource = true;
    job.sourceRender = render;
    this.queue.push(job);
    if (typeof source === 'number') this.router.wait(source, job.t0, pcm => this.receive(job, pcm));
    else this.receive(job, source);
  }

  /** Dropping a batch must not post its next ready entry midway through cancellation. */
  discard(job: ChainJob) {
    const index = this.queue.indexOf(job);
    if (index >= 0) this.queue.splice(index, 1);
    job.sourceRender = undefined;
  }

  private receive(job: ChainJob, pcm: Float32Array | null) {
    const first = this.queue[0];
    if (job.sourceRender && first && first !== job) this.expire(first.t0);
    const input = job.sourceRender;
    if (input) {
      // The Web mixer can detach a borrowed chain output as soon as we return.
      // Live capture also reuses its scratch block. Only reordered PCM outlives this call.
      if (pcm) input.sidechain = this.queue[0] === job ? pcm : this.router.retain(pcm);
      input.ready = true;
    }
    this.flush();
  }

  flush() {
    while (this.queue[0]?.sourceRender?.ready) {
      const next = this.queue.shift()!;
      const render = next.sourceRender!;
      next.sourceRender = undefined;
      this.post(next, render);
    }
  }
}
