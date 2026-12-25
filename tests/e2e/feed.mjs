// Headless check of FEED (⌘⇧F) against two local relays, a loopback audio server and a fake lightning address
// (fixtures/feed-world.mjs). Signed out it reads GLOBAL, read-only. Signed in: FOLLOWS shows nadia's song and mix as
// one card that plays (playhead moves, pause keeps the place, the waveform seeks), with a dot per timed comment and a
// chip as the playhead passes one; ♥ stores a reaction, a comment typed while it plays stores a NIP-22 comment on the
// MIX at the playhead; ⚡ asks the lightning address for nothing until its dialog does, shows the invoice as a QR code
// and a lightning: link, and turns PAID when the provider's receipt arrives. PROFILE › ACTIVITY shows joe's comments
// and his song's player. Signed in, nothing leaves 127.0.0.1. Never opens a visible window.
// Screenshots: docs/screenshots/feed/*.png at 1440 × 900 (DPR 2, or DPR 1 when a file would reach 600 KB).
//
//   node scripts/build-devices.mjs     (once: the studio build needs its output)
//   node tests/e2e/feed.mjs
// WUBL_PORT: preview port (4383). WUBL_RELAY_BASE: first of 2 relay ports (24490).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nsecEncode } from 'nostr-tools/nip19';
import { approve as approveAs, build, checks, driver as studioDriver, fencedPage, preview, signInWithKey, sleep, waitFor } from './fixtures/fenced-studio.mjs';
import { feedWorld, TIMED } from './fixtures/feed-world.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4383';
const E2E_DIST = 'node_modules/.e2e-dist-feed';
const SHOTS = join(root, 'docs/screenshots/feed');
const { check, info, failures } = checks();
const approve = (page) => approveAs(page, info);
const tag = (e, name) => e?.tags.find((t) => t[0] === name)?.[1];
// A hung step must not hold the preview port: give up after 8 minutes.
setTimeout(() => { console.log('FAIL  the run finished within 8 minutes'); process.exit(1); }, 8 * 60_000).unref();

function driver(page) {
  const d = studioDriver(page, SHOTS, check);
  const openFeed = async () => { await page.keyboard.press('Meta+Shift+KeyF'); return page.locator('[data-feed]').waitFor({ timeout: 10000 }).then(() => true, () => false); };
  const closeFeed = async () => { await page.locator('[data-feed]').focus(); await page.keyboard.press('Escape'); return page.locator('[data-feed]').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false); };
  const attr = (sel, name) => page.locator(sel).first().getAttribute(name, { timeout: 5000 }).catch(() => null);
  return { ...d, openFeed, closeFeed, attr };
}

/** 1: signed out, FEED reads GLOBAL in a session of its own and offers SIGN IN instead of ♥ and comments. */
async function signedOut(page, d) {
  check('the studio boots', await d.until(() => window.__wubl?.devices.length >= 7 && !!window.__wublE2E, null, 60000));
  check('⌘⇧F opens FEED signed out', await d.openFeed());
  check('signed out, FEED reads GLOBAL', await d.until(() => document.querySelector('[data-feed]')?.getAttribute('data-feed') === 'global'));
  check('signed out, FEED says READ-ONLY with SIGN IN', await d.until(() => !!document.querySelector('[data-feed-read-only]') && !!document.querySelector('[data-feed] [data-feed-signin]')));
  check('signed out, FOLLOWS cannot be picked', await page.locator('[data-feed-scope="following"]').isDisabled());
  await page.locator('[data-feed-progress][data-done="true"]').waitFor({ timeout: 30000 }).catch(() => info('signed out, FEED never finished reading'));
  await d.shot('08-signed-out.png');
  check('Esc closes FEED', await d.closeFeed());
}

async function signIn(page, d, world) {
  await signInWithKey(page, nsecEncode(world.owner.sk));
  check('signed in: the profile came from the local relays', await d.until(() => document.querySelector('[data-nostr-account]')?.textContent?.includes('sandwich')));
  if (await page.locator('[data-nostr-close]').count()) await page.locator('[data-nostr-close]').first().click();
}

/** 2: FOLLOWS, the merged song card, the type toggles and the comment dots. */
async function cards(page, d, world, keys) {
  check('⌘⇧F opens FEED on FOLLOWS', await d.openFeed() && await d.until(() => document.querySelector('[data-feed]')?.getAttribute('data-feed') === 'following'));
  check('nadia’s song is a SONG card', await d.until((k) => document.querySelector(`[data-feed-item="${k}"]`)?.getAttribute('data-feed-type') === 'songs', keys.song, 30000));
  check('her mix is not a card of its own', await page.locator(`[data-feed-item="${keys.mix}"]`).count() === 0);
  check('her single, all of whose tracks are shown, is not a card', await page.locator(`[data-feed-item="${keys.single}"]`).count() === 0);
  check('the song card has a player with the published waveform', await d.until((k) => document.querySelector(`[data-feed-player="${k}"] [data-feed-wave]`)?.getAttribute('data-feed-wave') === 'publisher', keys.song), await d.attr(`[data-feed-player="${keys.song}"] [data-feed-wave]`, 'data-feed-wave') ?? 'none');
  check('the song card says made in wubl with OPEN PROJECT', await page.locator(`[data-feed-open="${keys.song}"]`).isVisible());
  check('joe’s comments elsewhere are comment cards', await page.locator('[data-feed-type="comments"]').count() >= 2);
  for (const t of ['songs', 'comments']) {
    await page.locator(`[data-feed-toggle="${t}"]`).click();
    const off = await d.until((x) => !document.querySelector(`[data-feed-type="${x}"]`), t, 5000) && await d.attr(`[data-feed-toggle="${t}"]`, 'data-on') === 'false';
    await page.locator(`[data-feed-toggle="${t}"]`).click();
    const on = await d.until((x) => !!document.querySelector(`[data-feed-type="${x}"]`), t, 5000);
    check(`${t.toUpperCase()} switches off and back on`, off && on);
  }
  check('⚡ on nadia’s card can be used (she has a lightning address)', await page.locator(`[data-feed-zap="${keys.song}"]`).isEnabled());
  check('no lightning address was asked anything while FEED listed her', world.lnurl.hits.length === 0, world.lnurl.hits.join(' '));
  await markers(page, d, keys);
  await page.locator(`[data-feed-item="${keys.song}"]`).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  check('the song card counts its 3 reactions', await d.until((k) => document.querySelector(`[data-feed-react="${k}"]`)?.textContent?.trim() === '♥ 3', keys.song), await d.text(`[data-feed-react="${keys.song}"]`));
  check('and its claimed 2.1K sats', await d.until((k) => document.querySelector(`[data-feed-zap="${k}"]`)?.textContent?.includes('2.1K'), keys.song), await d.text(`[data-feed-zap="${keys.song}"]`));
  await d.shot('01-feed.png');
}

/** One dot per timed comment, each at its time along the waveform. */
async function markers(page, d, keys) {
  const sel = `[data-feed-player="${keys.song}"] [data-feed-marker]`;
  check('a dot for each timed comment', await d.until((s) => document.querySelectorAll(s).length === 4, sel, 20000), `${await page.locator(sel).count()} dots`);
  const placed = await page.evaluate(([s, k]) => {
    const wave = document.querySelector(`[data-feed-player="${k}"] [data-feed-wave]`).getBoundingClientRect();
    return [...document.querySelectorAll(s)].map((m) => { const r = m.getBoundingClientRect(); return { at: Number(m.getAttribute('data-position')), x: (r.left + r.width / 2 - wave.left) / wave.width }; });
  }, [sel, keys.song]);
  const off = placed.map((m) => Math.abs(m.x - m.at / 30));
  check('each dot sits at its comment’s time', placed.length === 4 && off.every((o) => o < 0.01) && same(placed.map((m) => m.at), TIMED.map((c) => c.at)),
    placed.map((m) => `${m.at}s@${(m.x * 100).toFixed(1)}%`).join(' '));
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** 3: play, pause, resume, seek; a dot plays from its comment and its chip shows. */
async function play(page, d, world, keys) {
  const player = `[data-feed-player="${keys.song}"]`, head = async () => Number(await d.attr(`${player} [data-feed-playhead]`, 'data-feed-playhead') ?? NaN);
  await page.locator(`${player} [data-feed-play]`).click();
  check('▶ plays the mix', await d.until((s) => document.querySelector(s)?.getAttribute('data-playing') === 'true', player, 30000), await d.text(`[data-feed-note="${keys.song}"]`));
  const a = await head(); await sleep(1500); const b = await head();
  check('the playhead moves while it plays', b > a, `${a} → ${b}`);
  await page.locator(`${player} [data-feed-play]`).click();
  check('❚❚ pauses', await d.until((s) => document.querySelector(s)?.getAttribute('data-paused') === 'true', player));
  const c = await head(); await sleep(1200); const e = await head();
  check('paused, the playhead stays where it was', c > 0 && Math.abs(e - c) < 0.002, `${c} → ${e}`);
  await page.locator(`${player} [data-feed-play]`).click();
  check('▶ resumes from there', await d.until((s) => document.querySelector(s)?.getAttribute('data-playing') === 'true', player) && await head() >= c - 0.002, `${await head()}`);
  await seekTo(page, player, 0.5);
  check('a click on the waveform seeks there', await near(d, player, 0.5), `${await head()}`);
  check('no chip where no comment was just passed (15 s)', await page.locator('[data-feed-chip]').count() === 0);
  await chips(page, d, world, player, head);
}

/** Click the waveform at a fraction of its width, then move the pointer off the player (hovering a dot shows its chip). */
async function seekTo(page, player, fraction) {
  const box = await page.locator(`${player} [data-feed-wave]`).boundingBox();
  await page.mouse.click(box.x + box.width * fraction, box.y + box.height / 2);
  await page.mouse.move(5, 5);
}
const near = (d, player, at, slack = 0.03) => d.until(([s, x, e]) => {
  const v = Number(document.querySelector(`${s} [data-feed-playhead]`)?.getAttribute('data-feed-playhead'));
  return v >= x - 0.005 && v < x + e;
}, [player, at, slack], 10000);

/** Chips come from the playhead, not the pointer; one near the end stays inside the list; a dot plays from its comment. */
async function chips(page, d, world, player, head) {
  const [, joe, kai, last] = world.timed;
  check('as the playhead passes a comment (17 s), its chip shows', await d.until((id) => !!document.querySelector(`[data-feed-chip="${id}"]`), kai.id, 8000), `${(await head() * 30).toFixed(1)} s`);
  const at = await head() * 30;
  check('while the playhead is just past it', at >= 17 && at < 20.5, `${at.toFixed(1)} s`);
  await d.shot('02-playing-chip.png', 100);
  await seekTo(page, player, 0.795);
  check('the chip of a comment near the end shows', await d.until((id) => !!document.querySelector(`[data-feed-chip="${id}"]`), last.id, 8000));
  check('and stays inside the list (no sideways scroll)', await page.locator('[data-feed-list]').evaluate((el) => el.scrollWidth === el.clientWidth));
  await page.locator(`${player} [data-feed-marker="${joe.id}"]`).click();
  await page.mouse.move(5, 5);
  check('a dot plays from its comment (9.5 s)', await near(d, player, 9.5 / 30, 0.05), `${(await head() * 30).toFixed(1)} s`);
  check('the comments panel marks the comment at the playhead', await d.until((id) => document.querySelector(`[data-feed-comment="${id}"]`)?.getAttribute('data-current') === 'true', joe.id));
}

/** 4: ♥ and a comment typed while it plays, both on the MIX. */
async function post(page, d, world, keys) {
  await page.locator(`[data-feed-react="${keys.song}"]`).click();
  await approve(page);
  check('♥ publishes a reaction', await waitFor(() => world.published(7).length > 0));
  const r = world.published(7)[0];
  check('to the mix', tag(r, 'a') === keys.mix && tag(r, 'e') === world.harbour.mix.id && tag(r, 'p') === world.nadia.pk, JSON.stringify(r?.tags ?? []));
  check('♥ turns pink and counts it', await d.until((k) => document.querySelector(`[data-feed-react="${k}"]`)?.getAttribute('data-reacted') === 'true', keys.song), await d.text(`[data-feed-react="${keys.song}"]`));

  const player = `[data-feed-player="${keys.song}"]`;
  if (await d.attr(player, 'data-playing') !== 'true') await page.locator(`${player} [data-feed-play]`).click();
  await d.until((s) => document.querySelector(s)?.getAttribute('data-playing') === 'true', player);
  await page.locator('[data-feed-draft]').click();
  const playhead = Number(await d.attr(`${player} [data-feed-playhead]`, 'data-feed-playhead')) * 30;
  await page.keyboard.type('the horns at the end of this bar');
  const at = await d.attr('[data-feed-composer] [data-position]', 'data-position');
  check('the composer took the playhead’s time', !!at && Math.abs(Number(at) - playhead) < 1.5, `AT ${at} · playhead ${playhead.toFixed(1)} s`);
  await d.shot('03-comment-composer.png');
  await page.locator('[data-feed-post]').click();
  await approve(page);
  check('POST publishes a comment', await waitFor(() => world.published(1111).length > 0));
  const c = world.published(1111)[0];
  check('its position is the time AT showed, a plain decimal', tag(c, 'position') === at && /^\d+(\.\d+)?$/.test(tag(c, 'position') ?? ''), tag(c, 'position'));
  check('it is about the mix (A, K, P)', tag(c, 'A') === keys.mix && tag(c, 'K') === '36787' && tag(c, 'P') === world.nadia.pk, JSON.stringify(c?.tags.filter((t) => /^[AKP]$/.test(t[0])) ?? []));
  check('the comment shows in the panel', await d.until((id) => !!document.querySelector(`[data-feed-comment="${id}"]`), c?.id ?? ''));
}

/** 5: ⚡ amount, invoice (QR + lightning: link), then PAID once the provider's receipt arrives. */
async function zap(page, d, world, keys) {
  check('nothing asked the lightning address before ⚡', world.lnurl.hits.length === 0, world.lnurl.hits.join(' '));
  await page.locator(`[data-feed-zap="${keys.song}"]`).click();
  const dialog = '[data-feed-zap-dialog]';
  check('⚡ opens the zap dialog on its amounts, 500 chosen', await d.until((s) => document.querySelector(s)?.getAttribute('data-step') === 'amount', dialog)
    && await d.attr('[data-feed-zap-amount="500"]', 'aria-pressed') === 'true');
  check('opening it asked the lightning address nothing', world.lnurl.hits.length === 0, world.lnurl.hits.join(' '));
  await d.shot('04-zap-amount.png');
  await page.locator('[data-feed-zap-request]').click();
  await approve(page);
  check('GET INVOICE shows the invoice', await d.until((s) => document.querySelector(s)?.getAttribute('data-step') === 'invoice', dialog, 20000), await d.text('[data-feed-zap-error]'));
  const asked = world.lnurl.callbacks.at(-1);
  check('it asked the pay endpoint, then its callback for 500 sats', world.lnurl.hits.length === 2 && asked?.amount === 500_000, world.lnurl.hits.join(' '));
  const request = asked ? JSON.parse(asked.request) : null;
  check('with a zap request the account signed for the mix', request?.kind === 9734 && request.pubkey === world.owner.pk && tag(request, 'a') === keys.mix);
  check('the zap request never went to a relay', ![...world.boot.events, ...world.home.events].some((e) => e.kind === 9734));
  check('a QR code', await page.locator('[data-feed-zap-qr]').isVisible());
  check('a lightning: link to the invoice', await d.attr('[data-feed-zap-link]', 'href') === `lightning:${asked?.pr}`);
  await d.shot('05-zap-invoice.png');
  world.pay();
  check('the provider’s receipt turns it PAID', await d.until(() => document.querySelector('[data-feed-zap-paid]')?.getAttribute('data-feed-zap-paid') === '500', null, 20000));
  await d.shot('06-zap-paid.png');
  await page.locator(dialog).press('Escape');
  check('Esc closes the zap dialog, then FEED', await page.locator(dialog).waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false) && await d.closeFeed());
}

/** 6: PROFILE › ACTIVITY for joe, reached from DISCOVER's byline: his comments and his song's player. */
async function activity(page, d, world) {
  await page.keyboard.press('Meta+Shift+KeyD');
  await page.locator('[data-nostr-discover]').waitFor();
  await page.locator('[data-nostr-discover-source="global"]').click();
  const key = `33572:${world.joe.pk}:night-tram`;
  check('DISCOVER lists joe’s song', await d.until((k) => !!document.querySelector(`[data-nostr-discover-row="${k}"]`), key, 30000));
  await page.locator(`[data-nostr-discover-row="${key}"]`).click();
  await page.locator('[data-nostr-discover-profile]').click({ timeout: 10000 });
  check('the byline opens joe’s page', await d.until((pk) => document.querySelector('[data-profile]')?.getAttribute('data-profile') === pk, world.joe.pk));
  await page.locator('[data-profile-section="activity"]').click();
  const box = `[data-profile-activity="${world.joe.pk}"]`;
  check('ACTIVITY shows joe’s comments', await d.until((s) => document.querySelectorAll(`${s} [data-feed-type="comments"]`).length === 3, box, 30000), `${await page.locator(`${box} [data-feed-type="comments"]`).count()}`);
  check('one names what it is about', await d.until((s) => [...document.querySelectorAll(`${s} [data-feed-type="comments"]`)].some((e) => e.textContent.includes('HARBOUR LIGHTS') && e.textContent.includes('by nadia')), box));
  check('and his song with its player', await d.until(([s, k]) => !!document.querySelector(`${s} [data-feed-player="${k}"]`), [box, key]));
  check('nobody else’s items', await page.locator(`${box} [data-feed-item]`).evaluateAll((els, k) => els.every((e) => !e.matches('[data-feed-type="songs"]') || e.getAttribute('data-feed-item') === k), key));
  await d.shot('07-profile-activity.png');
}

build(E2E_DIST, SHOTS, check);
const world = await feedWorld({ base: Number(process.env.WUBL_RELAY_BASE ?? 24490) });
const keys = { song: `33572:${world.nadia.pk}:harbour`, mix: `36787:${world.nadia.pk}:harbour`, single: `34139:${world.nadia.pk}:harbour-single` };
const { server, url } = await preview(PORT, E2E_DIST);
if (!url) { check(`the preview server runs on port ${PORT}`, false, 'is the port in use? set WUBL_PORT'); world.close(); process.exit(1); }
const offsite = [];
const { browser, page } = await fencedPage({ owner: world.owner.pk, relays: [world.boot.url], offsite, info });
const d = driver(page);
try {
  await page.goto(`${url}?starter`);
  await d.step('signed out', () => signedOut(page, d));
  // Signed out there are no settings: the ownerless session reads the public default relays, which the fence refuses.
  info(`signed out, the page tried (refused): ${[...new Set(offsite.splice(0))].join(', ') || 'nothing'}`);
  await d.step('sign in', () => signIn(page, d, world));
  await d.step('cards', () => cards(page, d, world, keys));
  await d.step('play', () => play(page, d, world, keys));
  await d.step('post', () => post(page, d, world, keys));
  await d.step('zap', () => zap(page, d, world, keys));
  await d.step('activity', () => activity(page, d, world));
  check('signed in, nothing reached for a relay or server off 127.0.0.1', offsite.length === 0, offsite.slice(0, 3).join(', '));
} finally {
  await browser.close();
  await server.close();
  world.close();
}
console.log(failures() ? `\n${failures()} check(s) failed` : '\nall checks passed');
process.exit(failures() ? 1 : 0);
