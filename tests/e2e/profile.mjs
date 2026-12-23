// Headless check of PROFILE (⌘⇧Y) against two local relays (fixtures/profile-world.mjs): signed out it asks for an
// npub and opens someone read-only; signed in it shows your own page (profile, latest note not a reply, latest article,
// local projects and published songs), the READ leaving line and its njump link (never followed), a page opened from
// DISCOVER's byline with ← DISCOVER, and FOLLOW / UNFOLLOW that change one `p` tag of your contact list and keep the
// rest. Nothing leaves 127.0.0.1 (signed out, the default public relays are tried and refused, so that page shows a
// key, not a name). Never opens a visible window.
// Screenshots: docs/screenshots/profile/*.png at 1440 × 900 (DPR 2, or DPR 1 when a file would reach 600 KB).
//
//   node scripts/build-devices.mjs     (once: the studio build needs its output)
//   node tests/e2e/profile.mjs
// WUBL_PORT: preview port (4381). WUBL_RELAY_BASE: first of 2 relay ports (24480).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { npubEncode, nsecEncode } from 'nostr-tools/nip19';
import { approve as approveAs, build as buildStudio, checks, driver as studioDriver, fencedPage, preview as previewStudio, signInWithKey, waitFor } from './fixtures/fenced-studio.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const { item } = await import(join(root, 'packages/nostr/src/index.ts'));
const { profileWorld } = await import('./fixtures/profile-world.mjs');

const PORT = process.env.WUBL_PORT ?? '4381';
const E2E_DIST = 'node_modules/.e2e-dist-profile';
const SHOTS = join(root, 'docs/screenshots/profile');
const { check, info, failures } = checks();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The shared helpers, plus opening and closing PROFILE. */
function driver(page) {
  const d = studioDriver(page, SHOTS, check);
  const openProfile = async () => { await page.keyboard.press('Meta+Shift+KeyY'); return page.locator('[data-profile]').waitFor({ timeout: 10000 }).then(() => true, () => false); };
  const closeProfile = async () => { await page.locator('[data-profile]').focus(); await page.keyboard.press('Escape'); return page.locator('[data-profile]').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false); };
  return { ...d, openProfile, closeProfile };
}

/** 1: signed out, PROFILE asks to sign in and still opens someone from their npub, read-only. */
async function signedOut(page, d, world) {
  check('the studio boots', await d.until(() => window.__wubl?.devices.length >= 7 && !!window.__wublE2E, null, 60000));
  check('⌘⇧Y opens PROFILE signed out', await d.openProfile());
  check('signed out, PROFILE shows the signed-out state', await page.locator('[data-profile-signed-out]').isVisible());
  await d.shot('05-signed-out.png');
  await page.locator('[data-profile-ask]').fill(npubEncode(world.mira.pk));
  await page.locator('[data-profile-ask]').press('Enter');
  check('an npub opens mira’s page', await d.until((pk) => document.querySelector('[data-profile]')?.getAttribute('data-profile') === pk, world.mira.pk));
  // Her name would come from the public relays, which are out of reach here: the card shows her key instead.
  check('her page shows her key signed out', (await d.text('[data-profile-name]')).startsWith(world.mira.pk.slice(0, 8)), await d.text('[data-profile-name]'));
  // Its ownerless session reads in a worker: let it finish, so the public relays it tries are counted here.
  await page.locator('[data-profile-progress][data-done="true"]').waitFor({ timeout: 30000 }).catch(() => info('signed out, the page never finished reading'));
  check('signed out there is no FOLLOW', await page.locator('[data-profile-follow]').count() === 0);
  check('Esc closes PROFILE', await d.closeProfile());
}

async function signIn(page, d, world) {
  await signInWithKey(page, nsecEncode(world.owner.sk));
  check('signed in: the profile came from the local relays', await d.until(() => document.querySelector('[data-nostr-account]')?.textContent?.includes('sandwich')));
  check('the signed-in card has a PROFILE button', await page.locator('[data-nostr-profile]').isVisible());
  await d.shot('06-signin-card.png');
  await page.locator('[data-nostr-profile]').click();
  check('the card’s PROFILE button opens your page', await page.locator('[data-profile]').waitFor({ timeout: 10000 }).then(() => true, () => false));
  await d.closeProfile();
  if (await page.locator('[data-nostr-close]').count()) await page.locator('[data-nostr-close]').first().click();
}

/** 2 and 3: your own page, then READ on the note and on the article. */
async function ownPage(page, d, world) {
  check('⌘⇧Y opens your own page', await d.openProfile() && await d.until((pk) => document.querySelector(`[data-profile="${pk}"][data-own="true"]`), world.owner.pk));
  check('your name', await d.until(() => document.querySelector('[data-profile-name]')?.textContent?.includes('sandwich')), await d.text('[data-profile-name]'));
  check('your about', (await d.text('[data-profile-about]')).includes('makes small loud songs.'), await d.text('[data-profile-about]'));
  const note = await d.until((t) => document.querySelector('[data-profile-note]')?.textContent?.includes(t), world.note.content, 30000);
  check('the latest note is the newest one that is not a reply', note && !(await d.text('[data-profile-note]')).includes('a reply'), (await d.text('[data-profile-note]')).slice(0, 80));
  check('the latest article', await d.until(() => document.querySelector('[data-profile-article]')?.textContent?.includes('How I record trams')), (await d.text('[data-profile-article]')).slice(0, 80));
  await page.locator('[data-profile-section="projects"]').click();
  const rows = () => page.locator('[data-profile-project]').evaluateAll((els) => els.map((e) => `${e.textContent?.replace(/\s+/g, ' ').trim().slice(0, 60)} [${e.getAttribute('data-state')}]`));
  await d.until(() => [...document.querySelectorAll('[data-profile-project]')].some((e) => e.textContent?.includes('LATE TRAM HOME')));
  const list = await rows();
  info(`PROJECTS: ${list.join(' | ')}`);
  check('PROJECTS lists a local project with a state', list.some((r) => !r.includes('LATE TRAM HOME') && !r.endsWith('[null]')), list.length ? '' : 'none');
  check('PROJECTS lists your published song', list.some((r) => r.includes('LATE TRAM HOME') && r.includes('[published]')));
  await page.locator('[data-profile-section="overview"]').click();
  await d.shot('01-own.png');
  await readLeaving(page, d);
}

async function readLeaving(page, d) {
  await page.locator('[data-profile-read="note"]').click();
  const href = await page.locator('[data-profile-leaving="note"] [data-profile-leave-go]').getAttribute('href', { timeout: 5000 }).catch(() => '');
  check('READ on the note shows the leaving line', await page.locator('[data-profile-leaving]').isVisible());
  check('its link is an njump nevent', href?.startsWith('https://njump.me/nevent1'), href ?? 'none');
  await d.shot('02-own-leaving.png');
  await page.locator('[data-profile-read="article"]').click();
  const art = await page.locator('[data-profile-leaving="article"] [data-profile-leave-go]').getAttribute('href', { timeout: 5000 }).catch(() => '');
  check('READ on the article links an njump naddr', art?.startsWith('https://njump.me/naddr1'), art ?? 'none');
  check('Esc closes your page', await d.closeProfile());
}

/** 4: DISCOVER's byline opens mira's page with ← DISCOVER. */
async function fromDiscover(page, d, world) {
  await page.keyboard.press('Meta+Shift+KeyD');
  await page.locator('[data-nostr-discover]').waitFor();
  await page.locator('[data-nostr-discover-source="global"]').click();
  const key = `33572:${world.mira.pk}:mira-fog`;
  check('GLOBAL lists mira’s song', await d.until((k) => !!document.querySelector(`[data-nostr-discover-row="${k}"]`), key, 30000));
  await page.locator(`[data-nostr-discover-row="${key}"]`).click();
  await page.locator('[data-nostr-discover-profile]').click({ timeout: 10000 });
  check('the byline opens mira’s page', await d.until((pk) => document.querySelector('[data-profile]')?.getAttribute('data-profile') === pk, world.mira.pk));
  check('with ← DISCOVER', await page.locator('[data-profile-back]').isVisible());
  check('her note shows', await d.until((t) => document.querySelector('[data-profile-note]')?.textContent?.includes(t), world.miraNote.content, 30000));
  check('her article card says none found', await d.until(() => /none/i.test(document.querySelector('[data-profile-article]')?.textContent ?? '')), await d.text('[data-profile-article]'));
  check('her FOLLOWS says none found (she has no list)', await d.until(() => [...document.querySelectorAll('[data-profile-card] div')].some((e) => /^FOLLOWS\s*none found$/.test(e.textContent?.trim() ?? ''))));
  await d.shot('03-other-from-discover.png');
}

/** 5: FOLLOW adds one `p` tag at the end and keeps everything else; UNFOLLOW puts the list back. */
async function follow(page, d, world) {
  const before = world.follows;
  check('signed in, you don’t follow mira yet', await d.until(() => document.querySelector('[data-profile-followed]')?.getAttribute('data-profile-followed') === 'false'));
  await page.locator('[data-profile-follow="follow"]').click();
  await approve(page);
  const followed = await waitFor(() => world.contacts()[0]?.id !== before.id);
  const next = world.contacts()[0];
  check('FOLLOW publishes a new contact list', followed, `${world.contacts().length} lists`);
  check('it keeps every tag in order and adds mira at the end', followed && same(next.tags, [...before.tags, ['p', world.mira.pk]]), followed ? JSON.stringify(next.tags.at(-1)) : '');
  check('it keeps the content', followed && next.content === before.content);
  check('the button flips to UNFOLLOW', await d.until(() => !!document.querySelector('[data-profile-follow="unfollow"]')), await d.text('[data-profile-follow-result]'));
  await d.shot('04-follow-done.png');
  await page.locator('[data-profile-follow="unfollow"]').click();
  await approve(page);
  const back = await waitFor(() => world.contacts()[0]?.id !== next?.id);
  check('UNFOLLOW puts the original tags back', back && same(world.contacts()[0].tags, before.tags) && world.contacts()[0].content === before.content);
  check('the button flips back to FOLLOW', await d.until(() => !!document.querySelector('[data-profile-follow="follow"]')), await d.text('[data-profile-follow-result]'));
}

const approve = (page) => approveAs(page, info);

/** 6: ← DISCOVER goes back to DISCOVER; Esc closes. */
async function back(page, d) {
  await page.locator('[data-profile-back]').click();
  check('← DISCOVER returns to DISCOVER', await page.locator('[data-nostr-discover]').waitFor({ timeout: 5000 }).then(() => true, () => false) && await page.locator('[data-profile]').count() === 0);
  await page.locator('[data-nostr-discover-profile]').click({ timeout: 10000 });
  check('Esc closes a page opened from DISCOVER', await d.closeProfile());
}

buildStudio(E2E_DIST, SHOTS, check);
const world = await profileWorld({ item, base: Number(process.env.WUBL_RELAY_BASE ?? 24480) });
const { server, url } = await previewStudio(PORT, E2E_DIST);
if (!url) { check(`the preview server runs on port ${PORT}`, false, 'is the port in use? set WUBL_PORT'); world.close(); process.exit(1); }
const offsite = [];
const { browser, page } = await fencedPage({ owner: world.owner.pk, relays: [world.boot.url], offsite, info });
const d = driver(page);
try {
  await page.goto(`${url}?starter`);
  await d.step('signed out', () => signedOut(page, d, world));
  // Signed out there are no settings: an ownerless session reads the public default relays, which the fence refuses.
  info(`signed out, the page tried (refused): ${[...new Set(offsite.splice(0))].join(', ') || 'nothing'}`);
  await d.step('sign in', () => signIn(page, d, world));
  await d.step('own page', () => ownPage(page, d, world));
  await d.step('from DISCOVER', () => fromDiscover(page, d, world));
  await d.step('FOLLOW', () => follow(page, d, world));
  await d.step('back', () => back(page, d));
  check('signed in, nothing reached for a relay or server off 127.0.0.1', offsite.length === 0, offsite.slice(0, 3).join(', '));
} finally {
  await browser.close();
  await server.close();
  world.close();
}
console.log(failures() ? `\n${failures()} check(s) failed` : '\nall checks passed');
process.exit(failures() ? 1 : 0);
