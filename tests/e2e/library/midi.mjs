// MIDI learn: the header chip opens the panel, a click arms a control, a CC (injected through the
// same entry point Web MIDI uses, store.midiIn) maps it, and later CCs move it as one undo step.
export async function run({ page, ev, check, shots, join }) {
  const chip = page.locator('[data-midi-chip]');
  check('midi: header chip is there without any MIDI input', await chip.isVisible());
  await chip.click();
  const panel = page.locator('.midilearn');
  check('midi: chip opens MIDI LEARN', await panel.isVisible() && (await panel.textContent()).includes('MIDI · LEARN'));

  const row = page.locator('.params [data-midi-target^="param:"]').nth(1);
  await row.waitFor({ timeout: 10000 });
  const attr = await row.getAttribute('data-midi-target');
  const [, T, C, id] = attr.split(':');
  const read = () => ev(([t, c, p]) => {
    const s = window.__wubl; const tr = s.project.tracks[t]; const ref = c === 0 ? tr.instrument : tr.effects[c - 1];
    const spec = s.info(ref).hello.params.find((x) => x.id === p);
    return { v: s.paramValue(ref, spec), min: spec.min, max: spec.max, undo: s.undoCount };
  }, [Number(T), Number(C), id]);
  const before = await read();

  await row.click();
  check('midi: clicking a param arms it (not moved)', await page.locator('[data-midi-armed]').count() === 1 && (await read()).v === before.v);
  check('midi: panel says waiting for the armed control', (await panel.textContent()).includes('waiting…'));

  const used = await ev(() => window.__wubl.midiIn([0xb0, 21, 64]));
  check('midi: a CC while armed is consumed', used === true);
  const text = await panel.textContent();
  check('midi: mapping is listed', text.includes('CC 21 · ch 1'), text);
  check('midi: learning does not move the control', (await read()).v === before.v);

  // A scene pad and a fader-less transport button, as in the mockup: note 36 on channel 10 launches scene 1.
  await page.locator('[data-drop-scene="0"]').click();
  await ev(() => window.__wubl.midiIn([0x99, 36, 100]));
  check('midi: scene launch mapped by a note', (await panel.textContent()).includes('launch scene 1'));
  await page.locator('[data-midi-target="transport:record"]').click();
  await ev(() => window.__wubl.midiIn([0x90, 40, 100]));
  check('midi: record mapped by a note', (await panel.textContent()).includes('NOTE 40'));
  check('midi: arming a transport button did not press it', !(await ev(() => window.__wubl.rec)));

  // Arm one more (shown as waiting) for the screenshot.
  await page.locator('.params [data-midi-target^="param:"]').nth(2).click();
  await ev(() => window.__wubl.midiIn([0xb0, 22, 0]));
  await page.locator('.params [data-midi-target^="param:"]').nth(3).click();
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(shots, 'midi-learn.png') });

  const stored = await ev(() => JSON.parse(localStorage.getItem('wubl.midi') ?? '[]').length);
  check('midi: mappings stored for the person', stored === 4, String(stored));

  await panel.getByRole('button', { name: 'DONE' }).click();
  check('midi: DONE closes the panel', await panel.count() === 0);

  await ev(() => window.__wubl.midiIn([0xb0, 21, 0]));
  const lo = await read();
  for (let v = 0; v <= 127; v += 16) await ev((x) => window.__wubl.midiIn([0xb0, 21, x]), v);
  await ev(() => window.__wubl.midiIn([0xb0, 21, 127]));
  const hi = await read();
  const near = (a, b) => Math.abs(a - b) <= Math.abs(b - lo.min) * 1e-6 + 1e-6 * Math.max(1, Math.abs(b));
  check('midi: CC 0 sets the param to its minimum', near(lo.v, lo.min), `${lo.v} vs ${lo.min}`);
  check('midi: CC 127 sets the param to its maximum', near(hi.v, hi.max), `${hi.v} vs ${hi.max}`);
  check('midi: one CC gesture is one undo step', hi.undo - before.undo === 1, `${before.undo} → ${hi.undo}`);

  check('midi: a note on a mapped pad presses record', await ev(() => window.__wubl.midiIn([0x90, 40, 100])) && await ev(() => window.__wubl.rec));
  await ev(() => { window.__wubl.rec = false; });
  check('midi: an unmapped note still plays', (await ev(() => window.__wubl.midiIn([0x90, 60, 100]))) === false);

  // CLEAR per row and all.
  await chip.click();
  await page.locator('.midilearn .x[aria-label^="Clear"]').first().click();
  check('midi: CLEAR on a row removes it', (await ev(() => JSON.parse(localStorage.getItem('wubl.midi')).length)) === 3);
  await page.locator('.midilearn .ft button', { hasText: 'CLEAR' }).click();
  check('midi: CLEAR removes every mapping', (await ev(() => JSON.parse(localStorage.getItem('wubl.midi')).length)) === 0);
  await page.keyboard.press('Escape');
  check('midi: Escape closes the panel', await page.locator('.midilearn').count() === 0);
}
