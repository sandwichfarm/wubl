// QUANT popover in the editor's side column: grid (1/4 1/8 1/16 1/32 + T), strength 50/75/100, ends KEEP/SNAP, APPLY = one undo step.
export async function run({ page, ev, check, shots, join }) {
  const PPQ = 960, S = PPQ / 4, G8 = PPQ / 2;
  // Put loose notes in the first clip of track 2 (a pitched track) so the result is easy to predict.
  const loose = [S * 0 + 37, G8 + 70, 2 * G8 - 50, 3 * G8 + 100];
  const sel = await ev((ticks) => {
    const st = window.__wubl;
    const t = st.project.tracks.findIndex((x, i) => i > 0 && x.slots.some((c) => c));
    st.track = t; st.scene = st.project.tracks[t].slots.findIndex((c) => c);
    st.setNotes(() => ticks.map((tick, i) => ({ tick, dur: 200, pitch: 60 + i, vel: 0.8 })));
    st.clearHistory();
    return { t, s: st.scene, n: st.selectedClip.notes.length };
  }, loose);
  await page.waitForTimeout(200);
  const quant = page.locator('.side .tools button', { hasText: 'QUANT' });
  check('quantise: QUANT button in the editor side column', await quant.isVisible(), JSON.stringify(sel));
  await quant.click();
  const pop = page.locator('.quant[role=dialog]');
  check('quantise: QUANT opens the popover', await pop.isVisible());
  const rowBtns = async (label) => (await pop.locator('.qrow', { hasText: label }).locator('button').allTextContents()).join(' ');
  check('quantise: GRID 1/4 1/8 1/16 1/32 T', (await rowBtns('GRID')) === '1/4 1/8 1/16 1/32 T', await rowBtns('GRID'));
  check('quantise: STRENGTH 50 75 100', (await rowBtns('STRENGTH')) === '50 75 100');
  check('quantise: ENDS KEEP SNAP', (await rowBtns('ENDS')) === 'KEEP SNAP');
  check('quantise: defaults 1/16, 100, KEEP', (await pop.locator('button.on').allTextContents()).join(' ') === '1/16 100 KEEP');
  await pop.locator('button', { hasText: '1/8' }).click();
  await pop.locator('button', { hasText: /^75$/ }).click();
  await pop.locator('button', { hasText: 'SNAP' }).click();
  await page.screenshot({ path: join(shots, 'quantise.png') });
  await pop.locator('button.apply').click();
  const after = await ev(() => ({ notes: window.__wubl.selectedClip.notes.map((n) => [n.tick, n.dur]), undo: window.__wubl.undoCount, open: !!document.querySelector('.quant') }));
  const want = loose.map((t) => Math.round(t + (Math.round(t / G8) * G8 - t) * 0.75));
  check('quantise: starts move 75 % toward 1/8', JSON.stringify(after.notes.map((n) => n[0])) === JSON.stringify(want), `${JSON.stringify(after.notes)} want ${want}`);
  const wantEnds = loose.map((t, i) => Math.round(t + 200 + (Math.round((t + 200) / G8) * G8 - t - 200) * 0.75) - want[i]);
  check('quantise: SNAP moves ends too', JSON.stringify(after.notes.map((n) => n[1])) === JSON.stringify(wantEnds.map((d) => Math.max(1, d))), JSON.stringify(wantEnds));
  check('quantise: APPLY is one undo step and closes', after.undo === 1 && !after.open, JSON.stringify(after));
  await ev(() => window.__wubl.undo());
  const back = await ev(() => window.__wubl.selectedClip.notes.map((n) => n.tick));
  check('quantise: one undo restores the loose notes', JSON.stringify(back) === JSON.stringify(loose), JSON.stringify(back));
  // The old call still works: store.quantise() = 1/16, full strength.
  await ev(() => window.__wubl.quantise());
  const q16 = await ev(() => window.__wubl.selectedClip.notes.map((n) => n.tick));
  check('quantise: store.quantise() still snaps to 1/16', q16.every((t) => t % S === 0), JSON.stringify(q16));
}
