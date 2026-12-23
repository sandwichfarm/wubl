// A local signer can finish an entire batch in the same turn. During
// playback, give the clock and the devices time for a complete round trip.
// The measured budget and recovery interval are in docs/performance/rust/publishing.md.
export function signingBudget(busy?: () => boolean) {
  let began = performance.now();
  return async () => {
    if (!busy?.() || performance.now() - began < 4) return;
    await new Promise(resolve => setTimeout(resolve, 8));
    began = performance.now();
  };
}
