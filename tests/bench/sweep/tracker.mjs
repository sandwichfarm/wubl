// Advance only the display state. The transport remains stopped throughout.
export async function measureTracker() {
  const s = window.__wubl;
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const settle = async () => { await Promise.resolve(); await Promise.resolve(); };
  if (s.studio.scheduler.playing) throw Error('Tracker measurement requires a stopped transport');
  s.usePreset('TRACK');
  s.select({track:0, scene:0});

  const trackCount = 64, lanes = 3, stepTicks = 240, updates = 32;
  const rows = [384, 512];
  const notes = Array.from({length:rows[0] / 8 * lanes}, (_, i) => ({
    tick:Math.floor(i / lanes) * 8 * stepTicks, dur:2 * stepTicks, pitch:60 + i % lanes * 4, vel:0.75,
  }));
  s.edit(p => ({ ...p, tracks:Array.from({length:trackCount}, (_, track) => {
    const base = p.tracks[track] ?? { ...p.tracks[0], id:`test-track-${track}`, instrument:null, effects:[], sends:[] };
    return { ...base, slots:base.slots.map((_, scene) => scene < rows.length ? {
      id:`test-tracker-${track}-${scene}`, name:`Scene ${scene + 1}`, lengthTicks:rows[scene] * stepTicks, notes,
    } : null) };
  }) }));
  await frame();
  await frame();

  const grid = document.querySelector('.tk .grid');
  // The chosen track gets one spare lane. The fixture keeps the same column
  // layout in both scenes so the timed work is updates to mounted cells.
  const columns = [0, ...Array.from({length:trackCount * lanes}, (_, i) => Math.floor(i / lanes))];
  const cells = grid?.querySelectorAll('[data-cell]').length ?? 0;
  if (!grid?.offsetWidth || grid.querySelectorAll('.th').length !== columns.length || cells < 128 || cells >= columns.length * rows[0]) {
    throw Error('Virtualized tracker did not mount');
  }

  function checkHighlights(area, columnTracks, scene, views) {
    let count = 0;
    for (const cell of area.querySelectorAll('[data-cell]')) {
      const [column, row] = cell.dataset.cell.split(':').map(Number);
      const view = views[columnTracks[column]];
      const expected = view?.slot === scene && Math.floor(view.progress * rows[scene]) === row;
      if (cell.classList.contains('now') !== expected) throw Error(`Incorrect tracker highlight at ${cell.dataset.cell}`);
      if (expected) count++;
    }
    return count;
  }

  const states = Array.from({length:updates + 1}, (_, update) => Array.from({length:trackCount}, (_, track) => {
    const slot = (track + Math.floor(update / 8)) % 2;
    const row = 2 + Math.floor(update / 4) + track % 3 + (update % 4) / 8;
    return { slot, queued:undefined, progress:row / rows[slot], source:'session', startTick:0, back:false };
  }));
  const times = [], counts = [];
  for (let burst = 0; burst < 36; burst++) {
    await frame();
    const scene = burst % 2;
    s.select({scene});
    s.playing = true;
    s.tracks = states[0];
    await settle();
    if (checkHighlights(grid, columns, scene, states[0]) < lanes) throw Error('Tracker lanes did not highlight');

    const start = performance.now();
    for (let update = 1; update <= updates; update++) {
      s.tracks = states[update];
      await settle();
    }
    const elapsed = performance.now() - start;
    const highlighted = checkHighlights(grid, columns, scene, states[updates]);
    if (highlighted < lanes) throw Error('Tracker play rows did not move');
    s.playing = false;
    s.tracks = [];
    await settle();
    if (grid.querySelector('.cell.now')) throw Error('Tracker left a stopped highlight');
    if (burst >= 4) { times.push(elapsed); counts.push(highlighted); }
  }

  async function checkScroll() {
    // A highlight must appear on cells mounted by scrolling. The row-zero
    // cursor stays mounted even when the viewport has moved well past it.
    grid.scrollTop = 72 * 19;
    grid.dispatchEvent(new Event('scroll'));
    await frame();
    await frame();
    const scrolled = states[0].map(view => ({ ...view, progress:75.125 / rows[view.slot] }));
    s.playing = true;
    s.tracks = scrolled;
    await settle();
    if (checkHighlights(grid, columns, s.scene, scrolled) < lanes || !grid.querySelector('[data-cell="0:0"] .cur')) {
      throw Error('Tracker virtualization lost a play row or the cursor');
    }
    s.playing = false;
    s.tracks = [];
  }

  async function checkBottomTracker() {
    // Bottom tracker follows the selected track. A unique timeline clip uses
    // its own notes and suppresses the scene slot's playback highlight.
    const regionId = 'test-tracker-region';
    s.select({track:0, scene:0});
    s.edit(p => ({ ...p, arrangement:{ ...s.arrangement, lanes:p.tracks.map((_, track) => track === 0 ? [{
      id:regionId, slot:0, startTick:0, lengthTicks:rows[0] * stepTicks, offsetTicks:0,
      clip:{ ...p.tracks[0].slots[0], id:'test-tracker-own-clip', notes:[{tick:0, dur:stepTicks, pitch:74, vel:0.75}] },
    }] : s.arrangement.lanes[track] ?? []) } }));
    s.selectRegion(0, regionId);
    s.setLayout(l => ({ ...l, bottom:{ ...l.bottom, open:true, view:'tracker' } }));
    await frame();
    await frame();
    const editors = document.querySelectorAll('.tk .grid');
    const bottom = editors[1];
    if (editors.length !== 2 || bottom.querySelector('[data-cell="0:0"] .n')?.textContent !== 'D-5') throw Error('Tracker did not show the unique region clip');
    s.playing = true;
    s.tracks = states[0];
    await settle();
    if (bottom.querySelector('.cell.now')) throw Error('Tracker highlighted a unique region as a scene clip');
    s.select({track:1, scene:1});
    await settle();
    if (checkHighlights(bottom, [1, 1, 1, 1], 1, states[0]) < lanes) throw Error('Bottom tracker did not follow the newly selected track');
    s.playing = false;
    s.tracks = [];
    await settle();
    if (s.studio.scheduler.playing || bottom.querySelector('.cell.now')) throw Error('Tracker measurement left an active play row');
  }

  await checkScroll();
  await checkBottomTracker();
  return {tracks:trackCount, cells, updates, times, counts};
}
