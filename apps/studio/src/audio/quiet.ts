// Loads and export can overlap. Only the final owner may shorten an indefinite window.
export class QuietPeriods {
  private depth = 0;
  private until = 0;

  constructor(private readonly send: (until: number, reset: boolean) => void) {}

  begin() {
    if (++this.depth === 1) this.send(Number.MAX_SAFE_INTEGER, false);
  }

  end(until: number) {
    this.until = Math.max(this.until, until);
    if (--this.depth === 0) this.send(this.until, true);
  }
}
