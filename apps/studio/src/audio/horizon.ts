// The audio clock handles immediate starvation and recovery above 40 ms.
// Only ease below 40 after sustained live playback with room to spare.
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
  private lastChange = -Infinity;
  private warnedSince: number | null = null;
  private clearSince: number | null = null;
  private retryAfter = -Infinity;
  private previous = -Infinity;
  private horizon = 0;

  reset() {
    this.clearSince = this.warnedSince = null;
    this.previous = -Infinity;
  }

  update(sample: HorizonSample, blockMs: number): number | null {
    const {now,horizon,locked,missed,near,age,load,marginP5,samples} = sample;
    if (now - this.previous > 750 || horizon !== this.horizon) this.reset();
    this.previous = now;
    this.horizon = horizon;
    if (missed) this.retryAfter = now + 30000;
    if (locked || missed || age > 2 * horizon) { this.reset(); return null; }

    // Below 40 ms leave room for a sudden workload change. Only sustained
    // pressure can request more buffering, with a cooldown between steps.
    if (near || horizon < 40 && (load >= .72 || samples >= 24 && marginP5 < blockMs * 1.75)) {
      this.clearSince = null;
      // Steady capture and playback have equal rates. A larger lead would
      // permanently spend input queued for jitter. Do not start a cooldown
      // for an increase we cannot apply.
      if (sample.liveSidechain) { this.warnedSince = null; return null; }
      this.warnedSince ??= now;
      if (horizon >= 150 || now - this.warnedSince < 250 || now - this.lastChange < 1500) return null;
      this.retryAfter = now + 30000;
      this.lastChange = now;
      this.warnedSince = null;
      return Math.min(150, horizon + Math.min(20, Math.floor(blockMs)));
    }
    this.warnedSince = null;
    return this.considerRecovery(sample, blockMs);
  }

  private considerRecovery(sample: HorizonSample, blockMs: number): number | null {
    const {now,horizon,playing,age,load,replyP99,marginP5,samples} = sample;
    const safe = playing && (horizon === 40 || horizon === 30) && now >= this.retryAfter &&
      samples >= 100 && load < .5 && age < blockMs && replyP99 < (horizon - 10) * .3 && marginP5 >= blockMs * 2.8;
    if (!safe) { this.clearSince = null; return null; }
    this.clearSince ??= now;
    if (now - this.clearSince < 5000) return null;
    this.clearSince = null;
    this.lastChange = now;
    return horizon - 10;
  }
}
