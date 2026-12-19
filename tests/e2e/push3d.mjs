// The 3D surface: every control of the flat one, sending the same MIDI through the same decoder.
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';

export async function push3d({ page, click, wait, shot }) {
  const toggle = () => click('[data-push-3d]');
  const at = (kind, id) => page.evaluate(([k, i]) => window.__push3d.locate(k, i), [kind, id]);
  const press = async (kind, id, options) => { const p = await at(kind, id); await page.mouse.click(p.x, p.y, options); };
  const ready = model => wait(m => window.__wubl.pushView.model === m && window.__push3d?.stats.draws > 0 && document.querySelector('[data-push-scene] canvas')?.width > 600, model);
  const notes = () => page.evaluate(() => window.rig.noteEvents.map(e => [e.kind, e.note ?? e.data?.note]));
  const flat = () => page.evaluate(() => {
    const ids = name => [...document.querySelectorAll(`.surface [${name}]`)].map(e => Number(e.getAttribute(name)));
    return { pads: ids('data-pad'), knobs: ids('data-encoder'), buttons: ids('data-cc') };
  });
  const sorted = list => [...new Set(list)].sort((a, b) => a - b);

  // Nothing on the flat surface is missing in 3D, and each control can be reached from the starting view.
  const sustain = 64; // a pedal, kept in the footer of both
  await click('[data-push-virtual="push1"]');
  for (const n of [1, 2, 3]) {
    const model = 'push' + n;
    await click(`[aria-label="Virtual Push ${n}"]`);
    await wait(m => window.__wubl.pushView.model === m, model);
    const { pads, knobs, buttons } = await flat();
    await page.evaluate(() => { delete window.__push3d; });
    await toggle();
    await ready(model);
    const missed = await page.evaluate(({ pads, knobs, buttons }) => {
      const s = window.__push3d, bad = [];
      const hit = (id, ...kinds) => kinds.some(kind => {
        const p = s.locate(kind, id), c = p && s.pick(p.x, p.y);
        return c && c.kind === kind && c.id === id;
      });
      const presses = new Set(knobs.map(id => { const p = s.locate('knob', id); return p && s.pick(p.x, p.y)?.press; }));
      for (const id of pads) if (!hit(id, 'pad')) bad.push('pad ' + id);
      for (const id of knobs) if (!hit(id, 'knob')) bad.push('knob ' + id);
      for (const id of buttons) if (!hit(id, 'button', 'light') && !presses.has(id)) bad.push('button ' + id);
      return bad;
    }, { pads: sorted(pads), knobs: sorted(knobs), buttons: sorted(buttons).filter(id => id !== sustain) });
    assert.deepEqual(missed, [], model + ' controls hidden or missing in 3D');
    if (n < 3) await toggle();
  }

  // Launch a scene. The picture must show the green pads, and then rest.
  await press('light', 42);
  await wait(() => window.__wubl.playing && window.__wubl.tracks.slice(0, 4).every(t => t.slot === 1));
  await wait(() => window.__wubl.pushView.frame.padStates.filter(s => s === 'playing').length >= 4);
  await shot('push3-3d-session');
  const png = PNG.sync.read(await page.screenshot());
  for (const note of [84, 85, 86, 87]) {
    const p = await at('pad', note), i = (Math.round(p.y + 14) * png.width + Math.round(p.x)) * 4;
    const [r, g, b] = png.data.subarray(i, i + 3);
    assert.ok(g > 130 && g > r * 1.3 && g > b * 1.1, `pad ${note} glows green, not ${[r, g, b]}`);
  }
  const draws = () => page.evaluate(() => window.__push3d.stats.draws);
  await press('button', 85);
  await wait(() => !window.__wubl.playing);
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const still = await draws();
  await page.evaluate(() => new Promise(r => setTimeout(r, 500)));
  assert.equal(await draws(), still, 'a still surface draws nothing');

  // Encoders: a drag turns, a click presses, the wheel turns. A right-click holds a modifier.
  const before = await page.evaluate(() => JSON.stringify(window.__wubl.project));
  const volume = () => page.evaluate(() => window.__wubl.project.tracks[0].volume);
  const loud = await volume();
  const knob = await at('knob', 71);
  await page.mouse.move(knob.x, knob.y);
  await page.mouse.down();
  await page.mouse.move(knob.x, knob.y + 24, { steps: 4 });
  await page.mouse.up();
  const turned = await volume();
  assert.ok(turned < loud);
  await page.mouse.wheel(0, 100);
  await wait(v => window.__wubl.project.tracks[0].volume < v, turned);
  await press('knob', 14);
  await wait(() => window.__wubl.pushView.frame.buttons[15] === 'white');
  await press('knob', 14);
  await wait(() => window.__wubl.pushView.frame.buttons[15] !== 'white');
  await press('button', 60, { button: 'right' });
  await press('light', 21);
  assert.deepEqual(await page.evaluate(() => window.__wubl.project.tracks.slice(0, 2).map(t => !!t.mute)), [false, true]);
  for (let i = 0; i < 4 && await page.evaluate(() => JSON.stringify(window.__wubl.project)) !== before; i++) await press('button', 119);
  assert.equal(await page.evaluate(() => JSON.stringify(window.__wubl.project)), before, 'undo restores the project');

  // Turn the model with a drag on its body, zoom in, and play it from there.
  const home = await at('pad', 36);
  const stage = await page.locator('[data-push-scene]').boundingBox();
  const edge = { x: stage.x + 12, y: stage.y + 12 };
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await page.mouse.move(edge.x + 90, edge.y - 70, { steps: 5 });
  await page.mouse.up();
  const tilted = await at('pad', 36);
  assert.ok(Math.hypot(tilted.x - home.x, tilted.y - home.y) > 20);
  await press('light', 22);
  await press('button', 50);
  await wait(() => window.__wubl.track === 2 && window.__wubl.pushView.frame.buttons[50] === 'white');
  await press('button', 110);

  // Three touches on a chord. Bend and slide follow the surface, however the model is turned.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 3 });
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const finger = async (note, id, force) => ({ id, force, ...await at('pad', note) });
  const [a, b, c] = [await finger(53, 1, .4), await finger(55, 2, .75), await finger(57, 3, .6)];
  const [left, above] = [await at('pad', 52), await at('pad', 65)];
  await page.evaluate(() => { window.rig.noteEvents = []; });
  await touch('touchStart', [a]);
  await touch('touchStart', [a, b]);
  await touch('touchStart', [a, b, c]);
  await touch('touchMove', [{ ...a, ...left }, b, { ...c, ...above }]);
  await wait(() => {
    const f = window.__wubl.pushView.frame.fingers;
    return f?.[53]?.bend < -0.9 && f[53].bend > -1.1 && Math.abs(f[53].slide) < 0.1 && f[55]?.bend === 0 && f[55].pressure > 0.7
      && Math.abs(f[57]?.bend) < 0.1 && f[57].slide > 0.9;
  });
  await wait(() => Math.max(...window.__wubl.meters.master) > 0.001);
  await shot('push3-3d-mpe', true);
  await touch('touchEnd', []);
  await wait(() => !window.__wubl.pushView.frame.fingers);
  await cdp.detach();
  assert.deepEqual((await notes()).filter(([kind]) => kind !== 'data').map(([kind, note]) => kind + note).sort(), ['off72', 'off76', 'off79', 'on72', 'on76', 'on79']);
  assert.equal(await page.evaluate(() => JSON.stringify(window.__wubl.project)), before, 'playing leaves the project alone');

  // Double-click resets the view. Leaving 3D with a pad held releases its note.
  await page.mouse.dblclick(edge.x, edge.y);
  const reset = await at('pad', 36);
  assert.ok(Math.hypot(reset.x - home.x, reset.y - home.y) < 1);
  await page.evaluate(() => { window.rig.noteEvents = []; });
  await page.mouse.move(reset.x, reset.y);
  await page.mouse.down();
  await wait(() => window.rig.noteEvents.some(e => e.kind === 'on'));
  await page.locator('[data-push-3d]').press('Enter');
  await wait(() => window.rig.noteEvents.at(-1).kind === 'off');
  await page.mouse.up();
  assert.equal(await page.locator('[data-pad]').count(), 64);
  const asleep = await draws();
  await click('[data-cc="51"]');
  await wait(() => window.__wubl.pushView.frame.buttons[51] === 'white');
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.equal(await draws(), asleep, 'nothing draws behind the flat view');
  await click('[data-cc="50"]');

  // Fits the smallest window, and survives being switched on and off.
  await page.setViewportSize({ width: 1180, height: 600 });
  for (let i = 0; i < 9; i++) await toggle();
  await ready('push3');
  assert.ok(await page.locator('[data-push-panel]').evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
  await shot('push3-3d-small');
  for (const n of [2, 1]) {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.evaluate(() => { delete window.__push3d; });
    await click(`[aria-label="Virtual Push ${n}"]`);
    await ready('push' + n);
    await shot(`push${n}-3d`, true);
  }
}
