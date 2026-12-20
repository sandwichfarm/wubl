// Read authored targets after delivery has drained. A CSS transition may
// still be between two readings, so compare target values with the store.
export function checkGrooveMeters() {
  const { project, meters } = window.__wubl;
  const levels = [...project.tracks.map((_, i) => meters.peaks[i] ?? 0), ...meters.master];
  const bars = [...document.querySelectorAll('.gv .mixrow .meter')];
  let lit = 0, mismatches = 0;
  for (const [i, bar] of bars.entries()) {
    const level = levels[i];
    const pct = level > 0 ? Math.max(0, Math.min(100, (20 * Math.log10(level) + 60) / 60 * 100)) : 0;
    const style = bar.querySelector('.fill')?.style;
    const translate = style?.transform.match(/^translateY\(([-.0-9e+]+)%\)$/i);
    const target = translate ? 100 - Number(translate[1]) : parseFloat(style?.height);
    if (!bar.clientHeight || !bar.clientWidth || !Number.isFinite(level) || !Number.isFinite(target) ||
        Math.abs(target - pct) > 0.001 || bar.getAttribute('aria-valuenow') !== String(Math.round(pct))) mismatches++;
    if (pct > 0) lit++;
  }
  return { bars: bars.length, expected: levels.length, lit, mismatches };
}

export function validGrooveMeters(g, tracks) {
  return Number.isInteger(tracks) && tracks > 0 && g?.expected === tracks+2 && g.bars === g.expected &&
    Number.isInteger(g.lit) && g.lit > 0 && g.lit <= g.bars && g.mismatches === 0;
}

// Advance visible clip progress in isolation, as in the timeline test.
// Exercise slot changes and stop between bursts without starting the transport.
export async function measureGroove() {
  const s = window.__wubl, frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  if (s.playing) s.togglePlay();
  s.setLayout(l => ({ ...l, centre:{ view:'groove' } }));
  const clip = s.project.tracks[0].slots.find(Boolean);
  if (!clip) throw Error('A populated clip is required');
  s.edit(p => ({ ...p, tracks:Array.from({ length:64 }, (_, i) => {
    const track = p.tracks[i] ?? { ...p.tracks[0], id:'test-track-'+i, instrument:null, effects:[], sends:[] };
    return { ...track, slots:track.slots.map((_, slot) => slot < 2 ? { ...clip, id:'test-clip-'+i+'-'+slot } : null) };
  }) }));
  await frame();
  await frame();
  const tracks = s.project.tracks.length, cells = document.querySelectorAll('.gv [data-drop-cell]').length;
  if (tracks !== 64 || cells !== tracks * s.project.scenes.length) throw Error('Groove did not mount');
  const times = [], counts = [], updates = 32;
  const states = [0,1].map(turn => Array.from({ length:updates + 1 }, (_, step) =>
    Array.from({ length:tracks }, (_, i) => ({
      slot:(i+turn)%2, queued:1-(i+turn)%2, progress:((step+i)%64)/64, source:'groove', startTick:0, back:false,
    }))));
  for (let burst=0;burst<36;burst++) {
    await frame();
    const sequence = states[burst%2];
    s.playing = true;
    s.tracks = sequence[0];
    await Promise.resolve();
    await Promise.resolve();
    const start = performance.now();
    for (let i=1;i<=updates;i++) {
      s.tracks = sequence[i];
      await Promise.resolve();
      await Promise.resolve();
    }
    const elapsed = performance.now()-start;
    const bars = document.querySelectorAll('.gv .cell.playing .prog');
    if (bars.length !== tracks || document.querySelectorAll('.gv .cell.queued').length !== tracks) {
      throw Error('Playing or queued cells were lost');
    }
    for (const [i,v] of sequence[updates].entries()) {
      const fill = document.querySelector(`.gv [data-drop-cell="${i}:${v.slot}"].playing .prog`);
      const queued = document.querySelector(`.gv [data-drop-cell="${i}:${v.queued}"].queued`);
      if (!queued || !fill || Math.abs(parseFloat(fill.style.transform.slice(7)) - v.progress) > 0.00001 ||
          !fill.style.transform.startsWith('scaleX(')) throw Error('Incorrect slot or progress');
    }
    s.playing = false;
    s.tracks = [];
    await Promise.resolve();
    await Promise.resolve();
    if (document.querySelector('.gv .playing, .gv .queued, .gv .prog')) throw Error('Stale stopped indicator');
    if (burst>=4) { times.push(elapsed); counts.push(bars.length); }
  }
  return { tracks, cells, updates, times, counts };
}
