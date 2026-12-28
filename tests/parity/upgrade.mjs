// Run from the port's root with a built pre-port tree, including generated devices.
// node tests/parity/upgrade.mjs --reference=../wubl-before [--platform=web|desktop|both]
// --control runs all legs with the old build, establishing how those archives round-trip.
import assert from 'node:assert/strict';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { revision, verifyReference } from './reference.mjs';
import { legacyGuest } from './upgrade/legacy.mjs';
import { visit } from './upgrade/session.mjs';
import { inspect } from './upgrade/profile.mjs';
import { createAccount, reopenAccount } from './upgrade/account.mjs';
import { addConversation, receiveConversations } from './upgrade/conversations.mjs';
import { archive, makeFixture, openArchive, restore, revise, seed } from './upgrade/song.mjs';

const { values } = parseArgs({ options: {
  reference: { type: 'string' }, platform: { type: 'string', default: 'both' }, control: { type: 'boolean' },
  browser: { type: 'string', default: 'chromium' },
} });
assert.ok(values.reference, 'Supply --reference=<built reference worktree>');
assert.ok(['web', 'desktop', 'both'].includes(values.platform));
assert.ok(['chromium', 'firefox'].includes(values.browser));
const reference = resolve(values.reference);
verifyReference(reference);
const candidate = values.control ? reference : resolve('.');
const inputs = await makeFixture(reference);
const platforms = values.platform === 'both' ? ['web', 'desktop'] : [values.platform];

function compare(actual, previous) {
  assert.deepEqual(actual.profile, previous.profile, 'Profile changed during restart');
  assert.deepEqual(actual.members, previous.members, 'Saved files changed during restart');
  assert.equal(actual.shared.digest, previous.shared.digest, 'Conversation file changed during restart');
  assert.deepEqual(actual.stems, previous.stems, 'Reopened project sounds different');
}

async function fromFile(build, snapshot, version) {
  const reopened = await visit(build, async page => {
    await openArchive(page, snapshot);
    const ordinary = await inspect(page, snapshot.fixture, version, true);
    await receiveConversations(page, snapshot, ordinary.members);
    return { ...ordinary, guest: await legacyGuest(page, snapshot.fixture, build.ported) };
  });
  assert.notEqual(reopened.profile.id, snapshot.profile.id);
  const repacked = { ...snapshot.members, 'modules.json': snapshot.imported };
  assert.deepEqual(reopened.members, repacked, 'Repacked archive differs on a clean profile');
  assert.deepEqual(reopened.stems, snapshot.stems, 'Imported song sounds different');
  return reopened.guest;
}

// Each receiver proves its own binding in legacyGuest. The device contract and audio must agree.
function playback({ protocol, frames, sha256 }) {
  return { protocol, frames, sha256 };
}

async function roundTrip(platform, scratch) {
  const legacy = { platform, root: reference, profile: join(scratch, 'legacy'), engine: values.browser };
  const updated = { ...legacy, root: candidate, profile: join(scratch, 'updated'), ported: !values.control };
  const reverted = { ...legacy, profile: join(scratch, 'reverted') };
  const first = await visit(legacy, async page => {
    const fixture = await seed(page, inputs);
    await revise(page, 1);
    const account = await createAccount(page, platform === 'desktop');
    await addConversation(page, 1);
    return { fixture, account, ...await inspect(page, fixture, 1) };
  });
  // Each leg starts from a copy of the previous profile after a full process exit.
  await cp(legacy.profile, updated.profile, { recursive: true });
  const next = await visit(updated, async page => {
    await reopenAccount(page, first.account);
    compare(await inspect(page, first.fixture, 1), first);
    await revise(page, 2);
    await addConversation(page, 2);
    return { fixture: first.fixture, ...await inspect(page, first.fixture, 2) };
  });
  assert.equal(first.origin, next.origin);
  assert.equal(first.profile.id, next.profile.id);
  assert.equal(first.profile.music, next.profile.music, 'Editing name and BPM changed other fields');
  assert.deepEqual(next.profile.others, first.profile.others);
  assert.equal(next.profile.chats['Mix note 1'], first.profile.chats['Mix note 1']);
  assert.deepEqual(next.profile.versions[1], first.profile.versions[0]);
  assert.notEqual(next.profile.project, first.profile.project);
  assert.deepEqual(next.members, { ...first.members, 'project.json': next.members['project.json'] });
  await cp(updated.profile, reverted.profile, { recursive: true });
  const rollback = await visit(reverted, async page => {
    await reopenAccount(page, first.account);
    compare(await inspect(page, next.fixture, 2), next);
    await restore(page, 1);
    assert.deepEqual((await archive(page, next.fixture)).members, first.members);
    await restore(page, 2);
    return inspect(page, next.fixture, 2);
  });
  assert.equal(rollback.origin, first.origin);
  compare(rollback, next);

  // The receiving application must be able to recover from the file alone in both directions.
  const guests = {};
  for (const to of platforms) {
    guests[to] = await fromFile({ ...updated, platform: to, profile: join(scratch, 'import-old-' + to) }, first, 1);
    const old = await fromFile({ ...legacy, platform: to, profile: join(scratch, 'import-new-' + to) }, next, 2);
    assert.deepEqual(playback(guests[to]), playback(old), 'Protocol 0.1 playback changed on ' + to);
  }
  return {
    revision, platform, control: !!values.control, wasm: next.wasm, versions: next.profile.versions.length, guests,
    vault: 'passphrase', conversations: Object.keys(next.profile.chats).length,
    importedBy: platforms, browser: platforms.includes('web') ? values.browser : undefined,
    before: { members: first.members, conversations: first.shared.digest, stems: first.stems },
    after: { members: next.members, conversations: next.shared.digest, stems: next.stems },
  };
}

for (const platform of platforms) {
  const scratch = await mkdtemp(join(tmpdir(), 'wubl upgrade '));
  try {
    console.log(JSON.stringify(await roundTrip(platform, scratch)));
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
