// Performance panel and playback_performance agent integration, using the built studio (no build performed).
// Run after a studio build: node tests/e2e/performance.mjs
import { startPreview } from '../../apps/studio/test/preview.mjs';
import { chromium } from 'playwright';

const port = process.env.WUBL_PORT ?? '4332';
const base = `http://127.0.0.1:${port}`;
const server = await startPreview({ port });
let browser;
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`); if (!ok) failures++; };
async function waitReady(page) {
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming') && window.__wubl.audioRunning, null, { timeout: 30000 });
}
async function call(page, name, args) {
  return page.evaluate(async ([name, args]) => {
    const tool = window.__mc?.tools.get(`wubl_${name}`);
    if (!tool) throw new Error(`missing agent tool ${name}`);
    const raw = await tool.execute(args);
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  }, [name, args]);
}
async function visibleMeters(page) {
  const readings = await page.evaluate(async () => {
    const s = window.__wubl, frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    if (s.playing) s.togglePlay();
    s.usePreset('COMPOSE');
    await frame();
    const bars = [...document.querySelectorAll('.gv .mixrow .meter')];
    const prior = s.meters;
    try {
      // Only drive the view. Include zero, a partial bar, overload and both master channels.
      const peaks = prior.peaks.slice();
      peaks[0] = 0;
      peaks[1] = .1;
      peaks[2] = 1.2;
      s.meters = { ...prior, peaks, master:[10**(-30/20),1] };
      await Promise.resolve();
      return [bars[0],bars[1],bars[2],bars.at(-2),bars.at(-1)].map(bar => {
        const fill = bar.querySelector('.fill');
        for (const animation of fill.getAnimations()) animation.finish();
        const outer = bar.getBoundingClientRect(), inner = fill.getBoundingClientRect();
        const height = Math.min(outer.bottom,inner.bottom) - Math.max(outer.top,inner.top);
        return { pct:100*Math.max(0,height)/outer.height, value:Number(bar.getAttribute('aria-valuenow')),
          clipped:getComputedStyle(fill).backgroundColor === 'rgb(255, 61, 168)', overflow:getComputedStyle(bar).overflowY };
      });
    } finally { s.meters = prior; }
  });
  const targets = [0,200/3,100,50,100];
  check('visible track and master meters match their dB levels, colors and accessible values',
    readings.every((r,i) => r.overflow==='hidden' && Math.abs(r.pct-targets[i])<.1 &&
      r.value===Math.round(targets[i]) && r.clipped===(targets[i]===100)), JSON.stringify(readings));
}

async function rollAfterEdits(page) {
  await page.evaluate(() => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    s.createClip(0, 1, 32);
    s.setClipNotes(0, 1, () => [{ tick:0, dur:240, pitch:60, vel:.75 }]);
    s.select({track:0, scene:1});
    s.setLayout(l => ({ ...l, bottom:{ ...l.bottom, open:true, view:'roll' } }));
  });
  const start = page.locator('.roll [aria-label="C4 step 1 note"]');
  await start.waitFor();
  const old = await start.elementHandle();
  await page.getByLabel('Next clip page').click();
  const next = page.locator('.roll [aria-label="C4 step 129"]');
  await next.waitFor();
  check('turning a roll page reuses the visible buttons',await next.evaluate((el,previous)=>el===previous,old));
  await next.click();
  const edited = await page.evaluate(() => {
    const s = window.__wubl;
    const ticks = s.selectedClip.notes.map(n => n.tick);
    for (let i=0; i<10; i++) s.edit(p => ({ ...p, name:'Edit '+i }), { coalesce:'gesture:test' });
    return { ticks, name:s.project.name, last:s.history.at(-1)?.state, size:s.history.length, undo:s.undoCount };
  });
  check('the recycled cell edits the new page and history includes the latest change',
    edited.ticks.includes(128*240) && edited.name==='Edit 9' && edited.last==='current' && edited.size===edited.undo, JSON.stringify(edited));
  check('unrelated edits preserve the selected page and visible note',
    await page.locator('.roll [aria-label="C4 step 129 note"]').isVisible());
  await page.evaluate(() => {
    const s = window.__wubl;
    s.setSelectedClip({ ...s.selectedClip, meter:{beats:7, unit:8, groups:[2,2,3]}, lengthTicks:3360,
      notes:[{tick:480, dur:240, pitch:60, vel:1}] });
  });
  await page.locator('.roll [aria-label="C4 step 3 note"]').waitFor();
  const size = await page.locator('.roll .lane:has(.rc.head)').first().evaluate(lane => [
    lane.querySelectorAll('.rc').length, lane.querySelectorAll('.rc.beat').length,
  ]);
  check('a meter and length edit rebuilds the roll grid and its pulses',size[0]===14 && size[1]===3,String(size));
  await old.dispose();
}

async function agentOn(page) {
  await page.evaluate(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  await page.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
  await page.locator('[data-webmcp-on]').click();
  await page.waitForFunction(() => window.__mc.tools.has('wubl_playback_performance'), null, { timeout: 10000 });
}

// The previous sidebar must still be in the DOM when the outgoing editor
// reads a pending scroll. A read after its removal forces intermediate layout.
async function switchEditor(page, preset) {
  const snapshot = await page.evaluate(async name => {
    const sidebar = document.querySelector('.work').firstElementChild;
    const scroller = document.querySelector(name === 'MIX' ? '.tlwrap:not([hidden]) .tl' : '.centrehost .mix:not([hidden])');
    const native = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollLeft');
    let captured = false;
    Object.defineProperty(scroller, 'scrollLeft', {
      ...native,
      get() {
        captured = sidebar.isConnected && !this.closest('[hidden]');
        return native.get.call(this);
      },
    });
    try {
      window.__wubl.usePreset(name);
      await Promise.resolve();
      return { captured, replaced:!sidebar.isConnected };
    } finally { delete scroller.scrollLeft; }
  }, preset);
  check(`switch to ${preset} captures scroll before replacing the sidebar`,
    snapshot.captured && snapshot.replaced, JSON.stringify(snapshot));
}

async function retainedScroll(page, scroller, view) {
  // Fit a scrollable viewport even on a short project. Hide the editor
  // before a pending scroll event or frame can fire.
  await scroller.evaluate((node, name) => {
    node.style.maxWidth = '350px';
    node.style.maxHeight = '200px';
    node.scrollLeft = 53;
    node.scrollTop = 39;
    window.__wubl.usePreset(name === 'MIX' ? 'ARRANGE' : 'MIX');
  }, view);
  await switchEditor(page, view);
  const position = await scroller.evaluate(node => {
    const visible = node.isConnected && !node.closest('[inert]') && node.offsetWidth > 0;
    const result = { left:node.scrollLeft, top:node.scrollTop, visible };
    node.style.removeProperty('max-width');
    node.style.removeProperty('max-height');
    return result;
  });
  check(`the retained ${view} editor restores both scroll axes after a pending scroll`,
    position.visible && position.left === 53 && position.top === 39, JSON.stringify(position));
}

async function editorRoundTrip(page, mixer) {
  await retainedScroll(page, mixer, 'MIX');
  await switchEditor(page, 'ARRANGE');
  const timeline = await page.locator('.tlwrap:visible .tl').first().elementHandle();
  // Keep the selected lane visible so reveal-on-selection and playhead
  // follow do not intentionally move the restored viewport.
  const before = await page.evaluate(() => {
    const s = window.__wubl;
    const previous = { track:s.track, bus:s.bus, zoom:{ ...s.timelineZoom } };
    s.track = 2;
    Object.assign(s.timelineZoom, { follow:false, trackH:40 });
    return previous;
  });
  await retainedScroll(page, timeline, 'ARRANGE');
  await page.evaluate(({ track, bus, zoom }) => {
    const s = window.__wubl;
    s.track = track;
    s.bus = bus;
    Object.assign(s.timelineZoom, zoom);
  }, before);
  await switchEditor(page, 'MIX');
}

try {
  browser = await chromium.launch({ headless: true, args: ['--mute-audio', '--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => {
    const tools = new Map();
    window.__mc = { tools };
    document.modelContext = { registerTool(tool) { tools.set(tool.name, tool); return Promise.resolve(); } };
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await waitReady(page);
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // Geometry changes must not remount a module or orphan a frame. Exercise equal priorities,
  // movement, priority changes and a blocked surface with a real, streaming NIP-5D device.
  const surfaces = await ev(async () => {
    const s = window.__wubl;
    const ids = s.devices.filter(d => d.hello?.surface).map(d => d.instanceId);
    if (!ids.length) return { error: 'no starter surfaces' };
    const id = ids[0], frame = s.studio.frameOf(id);
    const el = (left) => {
      const node = document.createElement('div');
      node.style.cssText = `position:fixed;top:80px;width:160px;height:120px;left:${left}px;pointer-events:none`;
      document.body.append(node);
      return node;
    };
    const a = el(20), b = el(210);
    const first = s.registerSurface(a, 2000, id, 23), second = s.registerSurface(b, 2000, id, 24);
    const paint = () => new Promise(resolve => {
      const since = performance.now();
      const poll = () => performance.now() - since > 100 ? resolve() : requestAnimationFrame(poll);
      requestAnimationFrame(poll);
    });
    try {
      await paint();
      const original = s.slotFor(id)?.el === a && frame.style.zIndex === '23' && frame.getBoundingClientRect().left < 180;
      first();
      await paint();
      const moved = frame.getBoundingClientRect().left >= 210 && frame.style.zIndex === '24';
      b.style.left = '400px';
      await paint();
      const dragged = frame.getBoundingClientRect().left >= 400;
      s.overlay++;
      await paint();
      const hidden = frame.getBoundingClientRect().right < 0;
      s.overlay--;
      await paint();
      const restored = frame.getBoundingClientRect().left >= 400 && s.studio.frameOf(id) === frame;
      return { original, moved, dragged, hidden, restored };
    } finally { first(); second(); a.remove(); b.remove(); }
  });
  check('only the highest priority slot displays the original sandbox across moves and overlays', Object.values(surfaces).every(v=>v === true), JSON.stringify(surfaces));

  // The actual header control opens a measured diagnostic panel and Escape restores focus.
  await ev(() => { window.__wubl.placeScene(0, 0, 4); if (!window.__wubl.playing) window.__wubl.togglePlay(); });
  await page.waitForFunction(() => window.__wubl.studio.performanceReport.replyP99 > 0 && window.__wubl.studio.performanceReport.calibration === 'ready', null, { timeout: 15000 });
  const report = await ev(() => window.__wubl.studio.performanceReport);
  const trigger = page.locator('button.load');
  await trigger.click();
  const panel = page.locator('#performance-panel');
  await panel.waitFor({ state: 'visible' });
  check('LOAD shows measured diagnostics while playing', report.replyP99 > 0 && report.calibration === 'ready' && await panel.getByText('Reply p99').isVisible(), JSON.stringify({ replyP99: report.replyP99, calibration: report.calibration }));
  await page.keyboard.press('Escape');
  check('Escape closes performance panel and restores trigger focus', await panel.isHidden() && await trigger.evaluate((e) => e === document.activeElement));

  // A retained mixer cannot keep a fader drag, keyboard focus or stale data.
  const layout = await ev(() => window.__wubl.layout);
  await ev(() => window.__wubl.usePreset('ARRANGE'));
  await page.locator('.tlwrap:visible').first().waitFor();
  await switchEditor(page, 'MIX');
  const mixer = page.locator('.mix').first();
  const fader = mixer.locator('[data-midi-target="volume:0"]').first();
  await fader.scrollIntoViewIfNeeded();
  const box = await fader.boundingBox();
  if (!box) throw Error('Missing volume fader');
  const volume = await ev(() => window.__wubl.project.tracks[0].volume);
  const originalMixer = await mixer.elementHandle();
  await page.mouse.move(box.x + box.width/2, box.y + box.height/2);
  await page.mouse.down();
  await switchEditor(page, 'ARRANGE');
  await page.locator('.tlwrap:visible').first().waitFor();
  const moved = await ev(() => window.__wubl.project.tracks[0].volume);
  await page.mouse.move(box.x + box.width/2, box.y + 2);
  await page.mouse.up();
  const inactive = await originalMixer.evaluate(node => ({hidden:node.hidden, inert:node.inert, width:node.offsetWidth}));
  check('hidden mixer is inert and releases its fader',inactive.hidden && inactive.inert && !inactive.width &&
    await ev(() => window.__wubl.project.tracks[0].volume)===moved,JSON.stringify(inactive));
  const editHidden = db => ev(async value => {
    window.__wubl.editTrack(0, track=>({...track,volume:value}));
    await new Promise(resolve=>requestAnimationFrame(resolve));
  },db);
  await editHidden(-10);
  const detached = await fader.getAttribute('aria-valuenow');
  await editHidden(-14);
  check('a hidden fader detaches after its first edit',detached!==null &&
    await fader.getAttribute('aria-valuenow') === detached &&
    await ev(() => window.__wubl.project.tracks[0].volume)===-14);
  await switchEditor(page, 'MIX');
  await fader.waitFor({state:'visible'});
  check('returning to MIX reuses the panel with current data',await originalMixer.evaluate(node=>node.isConnected && !node.inert) &&
    Number(await fader.getAttribute('aria-valuenow'))===-14);
  await editorRoundTrip(page, originalMixer);
  await ev(({volume,layout})=>{
    const s=window.__wubl;
    s.editTrack(0, track=>({...track,volume}));
    s.togglePlay();
    s.setLayout(()=>layout);
  },{volume,layout});
  await page.waitForFunction(()=>!document.querySelector('.mix[hidden],.tlwrap[hidden]'));
  await ev(() => { if (!window.__wubl.playing) window.__wubl.togglePlay(); });
  await page.waitForFunction(() => window.__wubl.studio.performanceReport.replyP99 > 0);

  // Register and exercise the real agent tool, keeping it read-only until explicit quality/recalibrate actions.
  await agentOn(page);
  const projectionA = await call(page, 'playback_performance', { action: 'project', kind: 'poly' });
  const projectionB = await call(page, 'playback_performance', { action: 'project', kind: 'poly' });
  check('pre-add projection is positive, advisory, and stable', Number.isFinite(projectionA.projected_load) && projectionA.projected_load > 0 && Math.abs(projectionA.projected_load - projectionB.projected_load) < 0.03 && projectionA.note?.includes('Estimate of total load'), `${projectionA.projected_load} vs ${projectionB.projected_load}`);
  const copy = await call(page, 'playback_performance', { action: 'project', track: 1 });
  check('track duplication includes live module cost before the edit', copy.track === 1 && copy.modules > 0 &&
    copy.available && Number.isFinite(copy.projected_load) && !!copy.projection_basis, JSON.stringify(copy));
  await page.click('.head[data-drop-track="0"]', { button: 'right' });
  const duplicate = page.locator('[data-context-menu] [role=menuitem]', { hasText: 'Duplicate track' });
  check('track menu keeps the copy gesture and estimates total load', /≈\d+% LOAD.*⌥-drag/.test(await duplicate.innerText()));
  await page.keyboard.press('Escape');
  const emptyTrack = page.getByRole('button', { name: '+ TRACK', exact: true }).first();
  check('adding an empty track discloses current load and track capacity', /Current load is about \d+%.*of 64 tracks/.test(await emptyTrack.getAttribute('title')));
  const fallbackProjection = await call(page, 'playback_performance', { action: 'project', kind: 'op1-vocoder' });
  const fallbackRow = page.locator('[aria-label="Browser"] button.row[title*="vocoder"]');
  const browserFallback = (await fallbackRow.count()) ? await fallbackRow.first().getAttribute('title') : null;
  check('unmeasured module projections disclose the poly reference in the agent and Browser', fallbackProjection.projection_basis === 'poly-reference' && browserFallback?.includes('(poly reference)'), `${fallbackProjection.projection_basis}; ${browserFallback}`);

  const before = await ev(() => ({ params: window.__wubl.project.tracks.map((t) => t.instrument?.params ?? null) }));
  await ev(() => window.__wubl.setHorizonLock(80));
  await page.waitForFunction(() => window.__wubl.studio.performanceReport.locked && window.__wubl.studio.performanceReport.horizonMs === 80);
  const arbitrary = await ev(() => window.__wubl.studio.performanceReport.horizonMs);
  check('runtime manual lock honors arbitrary 80 ms during playback', arbitrary === 80, `${arbitrary} ms`);
  // Match the displayed adaptive target first: locking at the current horizon must still persist the lock.
  await ev(() => { window.__wubl.horizon = 150; window.__wubl.setHorizonLock(150); });
  await page.waitForFunction(() => window.__wubl.studio.performanceReport.locked && window.__wubl.studio.performanceReport.horizonMs === 150);
  const enabled = await call(page, 'playback_performance', { action: 'quality', enabled: true });
  const afterEnable = await ev(() => ({ enabled: window.__wubl.studio.performanceReport.adaptiveQuality, params: window.__wubl.project.tracks.map((t) => t.instrument?.params ?? null), lock: window.__wubl.studio.horizonLock }));
  check('agent opts into adaptive quality without editing project params or manual lock', enabled.ok && afterEnable.enabled && JSON.stringify(afterEnable.params) === JSON.stringify(before.params) && afterEnable.lock === 150, JSON.stringify(afterEnable));
  await call(page, 'playback_performance', { action: 'quality', enabled: false });
  const afterDisable = await ev(() => ({ enabled: window.__wubl.studio.performanceReport.adaptiveQuality, lock: window.__wubl.studio.horizonLock }));
  check('quality remains opt-in and disabling it retains manual lock', !afterDisable.enabled && afterDisable.lock === 150, JSON.stringify(afterDisable));

  // Recalibrate through the agent and verify the cached reference survives a page reload.
  const recal = await call(page, 'playback_performance', { action: 'recalibrate' });
  await page.waitForFunction(() => window.__wubl.studio.performanceReport.calibration === 'ready', null, { timeout: 15000 });
  const cached = await ev(() => JSON.parse(localStorage.getItem('wubl:audio-calibration') ?? 'null'));
  check('agent recalibration persists a valid measured reference', recal.ok && cached?.fingerprint && cached?.measurement?.poly > 0 && cached?.measurement?.transport > 0, JSON.stringify(cached));
  await page.reload();
  await waitReady(page);
  await page.waitForFunction(() => window.__wubl.studio.performanceReport.calibration === 'ready', null, { timeout: 10000 });
  const reloaded = await ev(() => ({ cached: JSON.parse(localStorage.getItem('wubl:audio-calibration') ?? 'null'), lock: window.__wubl.studio.horizonLock }));
  check('calibration cache reloads and manual lock survives the reload', reloaded.cached?.fingerprint === cached.fingerprint && reloaded.cached.measurement.poly === cached.measurement.poly && reloaded.lock === 150, JSON.stringify({ calibration: reloaded.cached?.fingerprint, lock: reloaded.lock }));

  // A real eligible timeline track can be frozen through the agent tool, then returned to live rendering.
  await agentOn(page);
  await ev(() => { if (!window.__wubl.playing) window.__wubl.togglePlay(); });
  await page.waitForFunction(() => window.__wubl.studio.performanceReport.tracks.length > 0, null, { timeout: 10000 });
  const candidate = await ev(() => window.__wubl.studio.performanceReport.tracks.find(({ track }) => window.__wubl.freezeBlocker(track) === null)?.track ?? null);
  if (candidate !== null) {
    const frozen = await call(page, 'playback_performance', { action: 'freeze' });
    const frozenTrack = Number.isInteger(frozen.track) ? frozen.track - 1 : -1;
    const state = await ev((track) => track >= 0 ? ({ frozen: !!window.__wubl.project.tracks[track]?.frozen, blockers: window.__wubl.freezeBlocker(track) }) : null, frozenTrack);
    check('eligible freeze action reports and freezes a timeline track', frozen.ok && frozenTrack >= 0 && state?.frozen, JSON.stringify({ frozen, state }));
    if (frozenTrack >= 0) {
      await ev((track) => window.__wubl.unfreeze(track), frozenTrack);
      check('unfreeze restores the track after the performance action', await ev((track) => !window.__wubl.project.tracks[track]?.frozen, frozenTrack));
    }
  } else check('eligible freeze action has a timeline candidate', false, 'no measured eligible track');

  await visibleMeters(page);
  await rollAfterEdits(page);
  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
} finally {
  await browser?.close().catch(() => { /* Preserve the test failure if the browser already closed. */ });
  await server.close();
}
if (failures) process.exitCode = 1;
