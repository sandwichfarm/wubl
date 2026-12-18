// Exercises composition and musical memory through the built studio's agent chat with a stubbed model.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const url = process.env.WUBL_TEST_URL ?? 'http://127.0.0.1:4317';
const server = process.env.WUBL_TEST_URL ? null : spawn('pnpm', ['--filter', '@wubl/studio', 'preview'], { stdio: 'inherit' });
const note = 'Keep percussion dry and leave the bass centered.';
const calls = [];
const clip = { tool: 'write_clip', input: {
  track: 1, slot: 4, bars: 1,
  notes: { $map: { var: 'i', in: { $range: [0, 4] }, value: {
    start: { $var: 'i' }, length: 0.75, pitch: { $calc: ['+', 48, { $var: 'i' }] },
  } } },
} };
const program = [
  clip,
  { each: 'bar', in: [3, 5], do: [{ tool: 'timeline', input: { action: 'place_clip', track: 1, slot: 4, bar: { $var: 'bar' } } }] },
  { tool: 'automation', input: { action: 'set_points', track: 1, chain: 'mix', param: 'pan', points: [{ bar: 3, value: -0.5 }, { bar: 5, value: 0.5 }] } },
];
const toolBlock = (name, input) => ({ type: 'tool_use', id: `tool_${calls.length}`, name, input });
function response(body) {
  const request = body.messages.at(-1)?.content;
  let content = [{ type: 'text', text: 'Ready to keep working.' }];
  const text = typeof request === 'string' ? request : request?.find((item) => item.type === 'text')?.text;
  const prompt = text?.split('\n\n').at(-1);
  if (prompt === 'Program a repeating motif') content = [toolBlock('composition_script', { label: 'Place the motif twice', program })];
  if (prompt === 'Try an invalid arrangement') content = [toolBlock('composition_script', { program: [
    { tool: 'clip', input: { action: 'rename', track: 1, slot: 4, name: 'UNCOMMITTED' } },
    { tool: 'timeline', input: { action: 'place_clip', track: 999, slot: 4, bar: 1 } },
  ] })];
  if (prompt === 'Remember my sound preferences') content = [toolBlock('suggest_musical_memory', { note })];
  const tool = Array.isArray(request) ? request.find((item) => item.type === 'tool_result') : null;
  if (tool?.is_error) content = [{ type: 'text', text: 'The edit was rolled back.' }];
  else if (tool?.content?.includes('awaiting_musician')) content = [{ type: 'text', text: 'Review the note above before saving it across projects.' }];
  else if (tool) content = [{ type: 'text', text: 'The motif is placed on bars 3 and 5, with a pan move between them.' }];
  return { id: `msg_${calls.length}`, type: 'message', role: 'assistant', model: body.model,
    content, stop_reason: content[0].type === 'tool_use' ? 'tool_use' : 'end_turn', stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 10 } };
}

let browser;
try {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url)).ok) break; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1680, height: 900 }, deviceScaleFactor: 2 });
  await page.addInitScript(() => {
    localStorage.setItem('wubl.connections', JSON.stringify({
      def: 'test',
      list: [{ id: 'test', name: 'Studio assistant', provider: 'anthropic', model: 'claude-opus-5-5', baseURL: 'https://stub.wubl.test', effort: 'medium', color: '#FF8A3D', secret: { plain: 'sk-ant-test' } }],
    }));
    localStorage.setItem('wubl.vault.skip', '1');
  });
  await page.route('https://stub.wubl.test/**', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const body = route.request().postDataJSON();
    calls.push(body);
    await route.fulfill({ headers, json: response(body) });
  });
  await page.goto(`${url}/?starter`);
  await page.waitForFunction(() => window.__wubl?.project);
  await page.evaluate(() => {
    const store = window.__wubl;
    store.setLayout((layout) => ({ ...layout, right: { open: true, view: 'agent' } }));
  });
  async function send(prompt, reply) {
    const box = page.getByRole('textbox', { name: 'Message the agent' });
    await box.fill(prompt);
    await box.press('Enter');
    await page.getByText(reply, { exact: true }).waitFor({ timeout: 5000 }).catch(async (err) => {
      throw new Error(JSON.stringify(calls.at(-1)?.messages.at(-1)), { cause: err });
    });
  }
  const project = () => page.evaluate(() => {
    const store = window.__wubl;
    return {
      undo: store.undoCount,
      clip: store.project.tracks[0].slots[3],
      regions: store.arrangement.lanes[0].filter((r) => r.slot === 3),
      automation: store.arrangement.automation?.find((lane) => lane.param === 'pan')?.points,
    };
  });

  const before = await project();
  await send('Program a repeating motif', 'The motif is placed on bars 3 and 5, with a pan move between them.');
  const after = await project();
  assert.equal(after.undo, before.undo + 1, JSON.stringify(calls.at(-1)?.messages.at(-1)));
  assert.deepEqual(after.clip.notes.map((n) => n.pitch), [48, 49, 50, 51]);
  assert.equal(after.regions.length, 2);
  assert.deepEqual(after.automation.map((p) => p.value), [-0.5, 0.5]);

  await send('Try an invalid arrangement', 'The edit was rolled back.');
  assert.deepEqual(await project(), after);

  await page.locator('[data-proposal-accept]').click();
  await page.locator('[data-conv-new]').click();
  await send('Remember my sound preferences', 'Review the note above before saving it across projects.');
  const card = page.locator('[data-chat-action="musical-memory"]');
  assert.equal(await card.getAttribute('data-action-state'), 'open');
  assert.ok(calls.every((call) => !call.system.includes(note)));
  if (process.env.WUBL_MEMORY_SHOT) {
    await page.locator('[data-musical-memory] summary').click();
    await page.locator('[data-agent]').screenshot({ path: process.env.WUBL_MEMORY_SHOT, animations: 'disabled' });
  }
  await card.getByRole('button', { name: 'SAVE & SHARE' }).click();
  assert.equal(await card.getAttribute('data-action-state'), 'settled');
  if (!process.env.WUBL_MEMORY_SHOT) await page.locator('[data-musical-memory] summary').click();
  const memory = page.getByRole('textbox', { name: 'Musical memory notes' });
  assert.equal(await memory.inputValue(), note);
  await page.reload();
  await page.waitForFunction(() => window.__wubl?.project);
  await page.evaluate(() => {
    window.__wubl.setLayout((layout) => ({ ...layout, right: { open: true, view: 'agent' } }));
  });
  await send('Use that preference', 'Ready to keep working.');
  assert.match(calls.at(-1).system, new RegExp(note));
  await page.locator('[data-musical-memory] summary').click();
  assert.equal(await memory.inputValue(), note);
  await page.locator('[data-musical-memory]').getByRole('button', { name: 'CLEAR' }).click();
  await page.reload();
  await page.waitForFunction(() => window.__wubl?.project);
  assert.equal(await page.evaluate(() => localStorage.getItem('wubl.agent.musical-memory')), null);
  console.log('PASS  composition script edits and rollback, musical memory approval, provider context and clear');
} finally {
  await browser?.close();
  server?.kill();
}
