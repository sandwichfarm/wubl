import assert from 'node:assert/strict';
import { showAgent, signedOut } from './account.mjs';
import { archive, openArchive } from './song.mjs';

async function list(page) {
  await showAgent(page);
  if (!await page.locator('[data-conv-page]').isVisible()) await page.locator('[data-conv-list]').click();
  await page.locator('[data-conv-page]').waitFor();
}

function transcript(n) {
  const title = 'Mix note ' + n;
  const question = 'Where is take ' + n + '?';
  const reply = 'Listen to scene ' + n + '.';
  const created = 1700000000000 + n * 10000;
  return {
    format: 'wubl-agent-conversation/1', title, created, updated: created + 1000,
    entries: [{ kind: 'user', text: question }, { kind: 'text', text: reply }],
    history: [{ role: 'user', text: question }, { role: 'assistant', text: reply, calls: [] }],
    requests: [{ at: 1, model: 'offline', ms: 56, retries: 0,
      usage: { input: 20, output: 5, cacheRead: 0, cacheWrite: 0, reasoning: 0 } }],
  };
}

export async function addConversation(page, n) {
  await list(page);
  const note = transcript(n);
  await page.locator('[data-conv-file]').setInputFiles({
    name: 'chat.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(note)),
  });
  await page.locator('[data-conv="' + note.title + '"]').waitFor();
}

export async function shareConversations(page, fixture, n, plain) {
  const { file, members, chats } = await archive(page, fixture, true);
  const { 'conversations.json': digest, ...ordinary } = members;
  assert.deepEqual(ordinary, plain);
  assert.equal(chats.format, 'wubl-agent-conversations/1');
  assert.equal(chats.conversations.length, n);
  for (const [i, record] of chats.conversations.entries()) {
    const { projectName, connectionName, ...body } = record;
    assert.ok(projectName && connectionName);
    assert.deepEqual(body, transcript(i + 1));
  }
  return { file, chats, digest };
}

export async function receiveConversations(page, saved, members) {
  await signedOut(page);
  await list(page);
  assert.equal(await page.locator('[data-conv]').count(), 0, 'An ordinary save leaked conversations');
  await openArchive(page, { ...saved, file: saved.shared.file });
  const expected = saved.shared.chats.conversations.map(c => ({ ...c, projectName: saved.profile.title }));
  await page.locator('[data-conv]').nth(expected.length - 1).waitFor();
  const copy = await shareConversations(page, saved.fixture, expected.length, members);
  assert.deepEqual(copy.chats.conversations, expected);
  assert.deepEqual((await archive(page, saved.fixture)).members, members);
  await signedOut(page);
}
