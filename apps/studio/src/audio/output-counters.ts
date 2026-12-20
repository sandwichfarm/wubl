/** The mixer can submit every block on time and still miss an output callback.
 * Browser counters can lag or pause in a background tab. Never fold these into
 * per-track missing quanta or treat an unavailable device counter as zero. */
export interface BrowserOutput {
  readonly underruns: number;
  readonly underrunMs: number;
  readonly durationMs: number;
}

interface MeasuredContext {
  readonly playbackStats?: { underrunEvents: number; underrunDuration: number; totalDuration: number };
}

export function browserOutput(ctx: AudioContext | MeasuredContext | null): BrowserOutput | undefined {
  try {
    if (!ctx || !('playbackStats' in ctx)) return;
    const stats = ctx.playbackStats;
    if (!stats) return;
    const { underrunEvents, underrunDuration, totalDuration } = stats;
    if (!Number.isSafeInteger(underrunEvents) || underrunEvents < 0 ||
        !Number.isFinite(underrunDuration) || underrunDuration < 0 ||
        !Number.isFinite(totalDuration) || totalDuration <= 0) return;
    return { underruns: underrunEvents, underrunMs: underrunDuration * 1000, durationMs: totalDuration * 1000 };
  } catch {
    // Embedded contexts can restrict access to playback statistics.
    return undefined;
  }
}

export function newUnderrun(previous?: BrowserOutput, current?: BrowserOutput): boolean {
  return !!previous && !!current && current.durationMs >= previous.durationMs && current.underruns > previous.underruns;
}
