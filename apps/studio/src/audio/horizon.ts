import { AdaptiveHorizon } from '@wubl/engine';

export interface HorizonSample {
  now: number;
  horizon: number;
  locked: boolean;
  liveSidechain?: boolean;
  playing: boolean;
  missed: boolean;
  near: boolean;
  load: number;
  age: number;
  marginP5: number;
  replyP99: number;
  samples: number;
}

export class HorizonPolicy {
  private readonly policy = new AdaptiveHorizon();

  get retryAfter() { return this.policy.retry_after(); }

  reset() {
    this.policy.reset();
  }

  update(sample: HorizonSample, blockMs: number): number | null {
    const { now, horizon, age, load, marginP5, replyP99, samples } = sample;
    return this.policy.update(
      [now, horizon, age, load, marginP5, replyP99, samples, blockMs],
      sample.locked, sample.liveSidechain ?? false, sample.playing, sample.missed, sample.near,
    ) ?? null;
  }
}
