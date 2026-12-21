// Keep the transport stopped. Measure the Svelte update cost of moving the
// timeline playhead without advancing the audio scheduler or rendering DSP.
export async function measureTimeline() {
  const s = window.__wubl, frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  if (s.playing) s.togglePlay();
  s.usePreset('ARRANGE');
  s.timelineZoom.follow = false;
  const bar = 3840;
  const lanes = s.project.tracks.map((t, i) => {
    const slot = t.slots.findIndex(Boolean);
    return slot < 0 ? [] : Array.from({ length:128 }, (_, j) => ({
      id:'test-'+i+'-'+j, slot, startTick:j*bar*4, lengthTicks:bar*4, offsetTicks:0,
    }));
  });
  const regions = lanes.reduce((sum, lane) => sum + lane.length, 0);
  s.edit(p => ({ ...p, arrangement:{ ...s.arrangement, lanes } }));
  await frame();
  await frame();
  const area = document.querySelector('.tl .area');
  if (!area?.offsetWidth || regions < 512 || area.querySelectorAll('.rg').length !== regions) {
    throw Error('Dense timeline did not mount');
  }
  const pixels = Number(area.dataset.barPx), scale = devicePixelRatio;
  const times = [], counts = [];
  for (let burst=0;burst<36;burst++) {
    await frame();
    // Exclude the initial creation of both playheads from the measurement.
    s.songTick = 0;
    await Promise.resolve();
    await Promise.resolve();
    let tick = 0;
    const start = performance.now();
    for (let i=0;i<32;i++) {
      tick += 33;
      s.songTick = tick;
      await Promise.resolve();
      await Promise.resolve();
    }
    const elapsed = performance.now() - start;
    const line = area.querySelector('.playhead');
    const x = line.getBoundingClientRect().left - area.getBoundingClientRect().left;
    if (s.songTick !== tick || Math.abs(x - tick / bar * pixels)*scale > .51) {
      throw Error('Playhead did not reach the expected tick');
    }
    if (burst>=4) {
      times.push(elapsed);
      counts.push(tick);
    }
  }
  return { regions, updates:32, times, counts };
}
