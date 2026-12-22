import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { deletion, parseEvent, reaction, relaySet } from '../src/index.ts';
import { SqliteIndex } from '../src/sqlite.ts';
import { openWebCatalog } from '../src/web.ts';
import { coordinate, kinds, unsigned } from '../src/wire.ts';
import { alice, bob, hub } from './fixtures.ts';

it('reopens a browser catalogue using the host asset resolver and supplied bytes before persistence', async () => {
  const require = createRequire(import.meta.url);
  const locateFile = (name: string) => require.resolve('sql.js/dist/' + name);
  const initial = await openWebCatalog({ locateFile });
  const event = alice.sample('portable');
  initial.ingest(event);
  const bytes = initial.export();
  initial.close();
  const persistence = {
    async load(): Promise<never> { throw Error('The caller already supplied a snapshot'); },
    async save(): Promise<never> { throw Error('Reads must not flush the snapshot'); },
  };
  const reopened = await openWebCatalog({ bytes, locateFile, persistence });
  expect(reopened.query([{ ids: [event.id] }])).toMatchObject([{ event: { id: event.id } }]);
  reopened.close();
});

it('rejects invalid SQLite ids, isolates regular event deletions and indexes legacy empty coordinates', () => {
  const db = new DatabaseSync(':memory:');
  const index = new SqliteIndex({
    run(sql, params = []) { db.prepare(sql).run(...params); },
    many(sql, rows) { for (const row of rows) db.prepare(sql).run(...row); },
    rows(sql, params = []) { return db.prepare(sql).all(...params); },
    close() { db.close(); },
  });
  try {
    const regular = parseEvent(alice.sign(reaction(alice.pk, bob.sample('clap'))));
    index.put(regular);
    expect(index.tombstones(regular)).toEqual([]);
    // Older addressable data without a d tag can exist in the index. The
    // catalogue must revalidate that data when it reads the stored event.
    const parsed = parseEvent(alice.sign(relaySet(alice.pk, [hub])));
    const event = alice.sign(unsigned(alice.pk, kinds.relaySet, [['relay', hub]]));
    const key = coordinate(event);
    index.put({ ...parsed, event, key });
    expect(index.current(key)?.id).toBe(event.id);
    expect(() => parseEvent(index.current(key))).toThrow('Expected one d');
    db.exec("INSERT INTO events(id,kind,pubkey,created_at,content,tags,sig,identifier) SELECT 'bad', kind, pubkey, created_at, content, tags, sig, identifier FROM events LIMIT 1");
    const ids = index.candidates({}, true);
    expect(ids).toHaveLength(3);
    expect(ids).toEqual(expect.arrayContaining([regular.event.id, event.id, undefined]));
    const request = parseEvent(alice.sign(deletion(alice.pk, regular.event)));
    index.put(request);
    index.put(parseEvent(alice.sign(deletion(alice.pk, alice.sample('unrelated')))));
    expect(index.tombstones(regular).map(e => e?.id)).toEqual([request.event.id]);
  } finally { index.close(); }
});
