import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import type { Catalog } from '../src/catalog.ts';
import { openNativeCatalog } from '../src/native.ts';
import { openWebCatalog } from '../src/web.ts';
import { coordinate, kinds, nowSeconds } from '../src/wire.ts';

const sk = generateSecretKey();
const signed = (kind: number, tags: string[][], created_at = 100, content = '') =>
  finalizeEvent({ kind, tags, created_at, content }, sk);
const crate = (d: string, createdAt = 100, title = 'Crate') =>
  signed(kinds.crate, [['d', d], ['title', title], ['t', 'wubl']], createdAt, '🎹');
const ids = (catalog: Catalog) => catalog.query([{ kinds: [kinds.crate] }]).map(p => p.event.id);

describe('portable SQLite catalogue', () => {
  let directory: string, file: string;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'wubl-catalog-'));
    file = join(directory, 'events.db');
  });
  afterEach(() => {
    vi.useRealTimers();
    rmSync(directory, { recursive: true, force: true });
  });

  it('creates a new schema, shares files in both directions and keeps signed tombstones across restarts', async () => {
    const first = crate('first');
    const second = crate('two:with:colons', 105, 'crème');
    const native = openNativeCatalog(file);
    native.ingest(first);
    native.ingest(second);
    native.ingest(signed(kinds.deletion, [['a', coordinate(first)]], 110));
    native.ingest(signed(kinds.deletion, [['a', coordinate(first)]], 104));
    native.close();

    const browser = await openWebCatalog({ bytes: readFileSync(file) });
    expect(ids(browser)).toEqual([second.id]);
    expect(browser.query([{ '#d': ['two:with:colons'], search: 'crème' }])[0]?.event.content).toBe('🎹');
    expect(browser.ingest(crate('first', 109))).toBeUndefined();
    expect(browser.ingest(crate('two:with:colons', 104))).toBeUndefined();
    const newer = crate('first', 111);
    browser.ingest(newer);
    browser.ingest(signed(kinds.deletion, [['e', second.id]], 120));
    writeFileSync(file, browser.export());
    browser.close();

    const reopened = openNativeCatalog(file);
    expect(ids(reopened)).toEqual([newer.id]);
    expect(reopened.ingest(second)).toBeUndefined();
    expect(reopened.ingest(newer)?.event.id).toBe(newer.id);
    expect(reopened.query([{ kinds: [kinds.deletion], '#a': [coordinate(first)] }])).toHaveLength(2);
    reopened.close();
    const disk = new DatabaseSync(file);
    expect(disk.prepare('PRAGMA user_version').get()?.user_version).toBeGreaterThan(0);
    expect(disk.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    disk.close();
  });

  it('skips malformed, forged, expired and misindexed candidates before applying a filter limit', () => {
    vi.useFakeTimers();
    const now = nowSeconds();
    const native = openNativeCatalog(file);
    const good = crate('good', 99);
    const damaged = crate('damaged', 101);
    const forged = crate('forged', 102);
    const overflow = crate('overflow', 103);
    for (const e of [good, damaged, forged, overflow]) native.ingest(e);
    native.ingest(signed(kinds.crate,
      [['d', 'short-lived'], ['title', 'expires'], ['expiration', String(now + 3)]], now));
    native.close();
    vi.advanceTimersByTime(4000);
    const disk = new DatabaseSync(file);
    disk.prepare('UPDATE events SET tags = ? WHERE id = ?').run('{', damaged.id);
    disk.prepare('UPDATE events SET created_at = 9223372036854775807 WHERE id = ?').run(overflow.id);
    disk.prepare('UPDATE events SET content = ? WHERE id = ?').run('tampered', forged.id);
    disk.prepare('INSERT INTO event_tags (event_id, tag_name, tag_value) VALUES (?, ?, ?)').run(good.id, 't', 'bait');
    disk.close();

    const reopened = openNativeCatalog(file);
    expect(reopened.query([{ kinds: [kinds.crate], limit: 1 }]).map(p => p.event.id)).toEqual([good.id]);
    expect(reopened.query([{ '#t': ['bait'] }])).toEqual([]);
    expect(reopened.ingest(damaged)?.event.id).toBe(damaged.id);
    expect(reopened.ingest(forged)?.event.id).toBe(forged.id);
    expect(ids(reopened)).toEqual([forged.id, damaged.id, good.id]);
    reopened.close();
  });

  it('reverifies a stored deletion before trusting it to suppress network data', () => {
    const e = crate('live');
    const initial = openNativeCatalog(file);
    initial.ingest(signed(kinds.deletion, [['e', e.id]], 101));
    initial.close();
    const disk = new DatabaseSync(file);
    disk.prepare('UPDATE events SET sig = ?').run('a'.repeat(128));
    disk.close();
    const reopened = openNativeCatalog(file);
    expect(reopened.ingest(e)?.event.id).toBe(e.id);
    expect(ids(reopened)).toEqual([e.id]);
    reopened.close();
  });

  it('rolls back replacement, tags and change notifications together on a database error', () => {
    const e = crate('saved');
    const first = openNativeCatalog(file);
    first.ingest(e);
    first.close();
    const disk = new DatabaseSync(file);
    disk.exec("CREATE TRIGGER broken AFTER INSERT ON event_tags BEGIN SELECT RAISE(ABORT, 'no room'); END;");
    disk.close();
    const reopened = openNativeCatalog(file);
    const update = vi.fn();
    reopened.changes$.subscribe(update);
    expect(() => reopened.ingest(crate('saved', 120))).toThrow(/no room/);
    expect(update).not.toHaveBeenCalled();
    expect(reopened.query([{ '#d': ['saved'] }]).map(p => p.event.id)).toEqual([e.id]);
    reopened.close();
  });

  it('retracts expired results even if the physical cache cannot be pruned', () => {
    vi.useFakeTimers();
    const now = nowSeconds();
    const native = openNativeCatalog(file);
    const expiring = signed(kinds.interests, [['expiration', String(now + 2)]], now);
    native.ingest(expiring);
    const disk = new DatabaseSync(file);
    disk.exec("CREATE TRIGGER broken BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'locked'); END;");
    const changes = vi.fn();
    native.changes$.subscribe(changes);
    vi.advanceTimersByTime(3000);
    expect(changes).toHaveBeenCalledWith({ type: 'remove', key: coordinate(expiring), id: expiring.id });
    expect(native.query([{}])).toEqual([]);
    expect(disk.prepare('SELECT id FROM events').get()?.id).toBe(expiring.id);
    disk.close();
    native.close();
  });

  it('reports an unavailable index through the stream and closes failed opens', async () => {
    const native = openNativeCatalog(file);
    const disk = new DatabaseSync(file);
    disk.exec('DROP TABLE event_tags');
    disk.close();
    const error = vi.fn();
    native.stream([{ '#d': ['missing'] }]).subscribe({ error });
    expect(error).toHaveBeenCalledOnce();
    native.close();

    const invalid = new Uint8Array(2048).fill(127);
    writeFileSync(file, invalid);
    expect(() => openNativeCatalog(file)).toThrow();
    await expect(openWebCatalog({ bytes: invalid })).rejects.toThrow();
    expect(readFileSync(file)).toEqual(Buffer.from(invalid));
  });

  it('leaves other databases and future schemas untouched on both platforms', async () => {
    const other = new DatabaseSync(file);
    other.exec('CREATE TABLE recordings (name TEXT)');
    other.close();
    const original = readFileSync(file);
    expect(() => openNativeCatalog(file)).toThrow(/wubl catalogue/);
    await expect(openWebCatalog({ bytes: original })).rejects.toThrow(/wubl catalogue/);
    expect(readFileSync(file)).toEqual(original);

    const future = new DatabaseSync(file);
    future.exec('PRAGMA user_version = 9999');
    future.close();
    const before = readFileSync(file);
    expect(() => openNativeCatalog(file)).toThrow(/version/);
    await expect(openWebCatalog({ bytes: before })).rejects.toThrow(/version/);
    expect(readFileSync(file)).toEqual(before);
  });

  it('checkpoints on demand, serializes writes, retries after errors and retains foreign keys after export', async () => {
    let saved: Uint8Array | undefined;
    let active = 0;
    const persistence = {
      async load() { return saved; },
      async save(bytes: Uint8Array) {
        expect(active++).toBe(0);
        await Promise.resolve();
        saved = bytes;
        active--;
      },
    };
    const catalog = await openWebCatalog({ persistence });
    const first = crate('made-in-wasm');
    const next = crate('made-in-wasm', 101);
    catalog.ingest(first);
    const write = catalog.flush();
    catalog.ingest(next);
    await Promise.all([write, catalog.flush()]);
    catalog.close();
    const loaded = await openWebCatalog({ persistence });
    expect(ids(loaded)).toEqual([next.id]);
    const save = vi.spyOn(persistence, 'save').mockRejectedValueOnce(new Error('quota'));
    await expect(loaded.flush()).rejects.toThrow(/quota/);
    await loaded.flush();
    expect(save).toHaveBeenCalledTimes(2);
    loaded.close();

    writeFileSync(file, saved!);
    const disk = new DatabaseSync(file);
    expect(disk.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    disk.close();
    const manual = await openWebCatalog();
    await expect(manual.flush()).rejects.toThrow(/storage/);
    manual.close();
  });
});
