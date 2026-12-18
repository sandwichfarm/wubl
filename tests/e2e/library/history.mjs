// History browser (HISTORY / ⌘⇧H) and the agent's UNDO THIS TURN card.
// The agent turn runs through the real tool loop against a stubbed OpenAI-compatible endpoint (as tests/e2e/agent.mjs does).
export async function run({ page, ev, check, shots, join, root }) {
  const snap = () => ev(() => { const p = window.__wubl.project; return JSON.stringify({ bpm: p.bpm, swing: p.swing, t: p.tracks.map((t) => [t.volume, t.pan, t.mute]) }); });

  // ---- A few edits as YOU, then two through the agent's path (one transaction each, actor agent).
  await ev(() => window.__wubl.clearHistory());
  const start = await snap();
  await ev(() => { const st = window.__wubl; st.edit((p) => ({ ...p, bpm: 126 })); });
  await ev(() => { const st = window.__wubl; st.edit((p) => ({ ...p, tracks: p.tracks.map((t, i) => (i === 1 ? { ...t, volume: -9 } : t)) })); });
  await ev(() => { const st = window.__wubl; st.edit((p) => ({ ...p, tracks: p.tracks.map((t, i) => (i === 2 ? { ...t, mute: true } : t)) })); });
  await ev(() => window.__wubl.transact(() => window.__wubl.edit((p) => ({ ...p, swing: 0.12 })), { actor: 'agent' }));
  await ev(() => window.__wubl.transact(() => window.__wubl.edit((p) => ({ ...p, tracks: p.tracks.map((t, i) => (i === 3 ? { ...t, pan: 0.4 } : t)) })), { actor: 'agent' }));
  const hist = await ev(() => window.__wubl.history.map((r) => `${r.actor}:${r.label}:${r.state}`));
  check('history: five labelled steps, last two by the agent', hist.length === 5 && hist.slice(3).every((r) => r.startsWith('agent:')) && hist.slice(0, 3).every((r) => r.startsWith('you:')), hist.join(' | '));

  // ---- Open via the header button; rows and markings.
  await page.locator('[data-history-toggle]').click();
  const pop = page.locator('[data-history]');
  check('history: HISTORY button opens the popover', await pop.isVisible());
  const rows = pop.locator('.row');
  check('history: OPEN row first, then one row per step', (await rows.count()) === 6 && (await rows.first().textContent()).includes('OPEN'));
  check('history: the latest step is NOW', (await pop.locator('.row.now').textContent()).includes('NOW') && (await pop.locator('.row.now').getAttribute('data-row')) === '5');
  check('history: badges say YOU and AGENT', (await rows.nth(1).locator('.who').textContent()) === 'YOU' && (await rows.nth(5).locator('.who').textContent()) === 'AGENT');

  // Jump back to after step 3 (mute): two steps become redo.
  await rows.nth(3).click();
  const pos = await ev(() => ({ u: window.__wubl.undoCount, r: window.__wubl.redoCount, swing: window.__wubl.project.swing, mute: window.__wubl.project.tracks[2].mute }));
  check('history: clicking a row jumps there', pos.u === 3 && pos.r === 2 && pos.swing === 0 && pos.mute === true, JSON.stringify(pos));
  check('history: NOW moves, later rows say redo', (await pop.locator('.row.now').getAttribute('data-row')) === '3' && (await pop.locator('.row.future').count()) === 2 && (await pop.locator('.row.future .age').first().textContent()) === 'redo');
  // Redo one so the screenshot shows past, NOW (an agent step) and a redo row, as in the mockup.
  await rows.nth(4).click();
  check('history: clicking a redo row brings it back', (await ev(() => window.__wubl.undoCount)) === 4 && (await ev(() => window.__wubl.project.swing)) === 0.12);
  if (shots) { await page.waitForTimeout(150); await page.screenshot({ path: join(shots, 'history-browser.png') }); }

  // OPEN row = before everything.
  await rows.first().click();
  check('history: OPEN row goes back to the start', (await ev(() => window.__wubl.undoCount)) === 0 && (await snap()) === start);
  await rows.nth(5).click();

  // ESC and outside click close; ⌘⇧H toggles.
  await page.keyboard.press('Escape');
  check('history: ESC closes', !(await pop.isVisible()));
  await page.keyboard.press('ControlOrMeta+Shift+H');
  check('history: ⌘⇧H opens', await pop.isVisible());
  await page.mouse.click(700, 600);
  check('history: outside click closes', !(await pop.isVisible()));
  await page.keyboard.press('ControlOrMeta+Shift+H');
  await page.keyboard.press('ControlOrMeta+Shift+H');
  check('history: ⌘⇧H closes again', !(await pop.isVisible()));

  // ---- An agent turn through the real loop, against a stub endpoint.
  const base = 'https://openrouter.ai/api/v1';
  let n = 0;
  await page.route((u) => u.href.startsWith(base), async (route) => {
    const req = route.request();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.method() === 'GET' && new URL(req.url()).pathname.endsWith('/models')) {
      return route.fulfill({ headers: cors, json: { data: [] } });
    }
    const body = JSON.parse(req.postData());
    const done = body.messages.at(-1).role === 'tool';
    const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
    n++;
    const message = done ? { role: 'assistant', content: 'Panned the pad, swung it and slowed it down.' }
      : { role: 'assistant', content: null, tool_calls: [call('c1', 'set_track', { track: 5, pan: -0.5 }), call('c2', 'set_studio', { swing: 20 }), call('c3', 'transport', { action: 'tempo', bpm: 96 })] };
    await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'x', choices: [{ index: 0, message, finish_reason: done ? 'stop' : 'tool_calls' }] }) });
  });
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  // Add an OpenRouter connection from the connection picker; it becomes the conversation's.
  await page.locator('[data-conn-chip]').click();
  await page.locator('[data-conn-picker] [data-conn-new]').click();
  await page.locator('[data-provider]').selectOption('openrouter');
  await page.locator('[data-key]').fill('sk-or-test');
  await page.locator('[data-save]').click();
  await page.locator('[data-connections]').click();

  const before = await snap();
  const countBefore = await ev(() => window.__wubl.undoCount);
  await page.locator('[data-agent] textarea').fill('pan the pad left, swing 20, tempo 96');
  await page.locator('[data-agent] textarea').press('Enter');
  const card = page.locator('[data-turn]');
  const shown = await card.waitFor({ timeout: 15000 }).then(() => true, () => false);
  const after = await ev(() => ({ bpm: window.__wubl.project.bpm, swing: window.__wubl.project.swing, u: window.__wubl.undoCount }));
  check('agent turn: ran three tool calls through the loop', n === 2 && after.bpm === 96 && after.swing === 0.2 && after.u === countBefore + 3, JSON.stringify(after));
  check('agent turn: UNDO THIS TURN card with 3 STEPS', shown && (await card.locator('.tc').count()) === 3 && (await card.locator('.th .n').textContent()) === '3 STEPS');
  const agentRows = await ev((c) => window.__wubl.history.slice(c).map((r) => r.actor), countBefore);
  check('agent turn: each tool call is one AGENT step', agentRows.length === 3 && agentRows.every((a) => a === 'agent'), agentRows.join());
  if (shots) { await page.waitForTimeout(150); await page.screenshot({ path: join(shots, 'agent-undo-turn.png') }); }

  // HISTORY on the card opens the same popover.
  await card.locator('[data-history-open]').click();
  check('agent turn: HISTORY opens the history browser', await pop.isVisible() && (await pop.locator('.row.now .who').textContent()) === 'AGENT');
  await page.keyboard.press('Escape');

  await card.locator('[data-undo-turn]').click();
  check('agent turn: UNDO THIS TURN returns the song to before the turn', (await snap()) === before && (await ev(() => window.__wubl.undoCount)) === countBefore);
  check('agent turn: then offers REDO THIS TURN', await card.locator('[data-redo-turn]').isVisible());
  await card.locator('[data-redo-turn]').click();
  check('agent turn: REDO THIS TURN brings it back', (await ev(() => window.__wubl.project.bpm)) === 96);
  // A later edit of yours makes the jump unsafe: the button is disabled rather than taking your edit with it.
  await ev(() => window.__wubl.edit((p) => ({ ...p, bpm: 100 })));
  check('agent turn: disabled once the history moved on', await card.locator('[data-undo-turn]').isDisabled());
}
