import { getIndexableTags, isAddressableKind, isReplaceable } from 'applesauce-core/helpers';
import {
  buildFiltersQuery, CREATE_EVENTS_TABLE_STATEMENT, CREATE_EVENT_TAGS_TABLE_STATEMENT, CREATE_INDEXES_STATEMENTS,
  DELETE_EVENT_STATEMENT, GET_EVENT_STATEMENT, GET_REPLACEABLE_STATEMENT, INSERT_EVENT_STATEMENT,
  INSERT_EVENT_TAG_STATEMENT, rowToEvent, type EventRow,
} from 'applesauce-sqlite/helpers';
import type { CatalogIndex } from './catalog.ts';
import type { ParsedEvent } from './parse.ts';
import { address, check, isHash, kinds, tag, type Filter, type NostrEvent } from './wire.ts';

export type SqlValue = string | number;
export interface Connection {
  run(sql: string, values?: SqlValue[]): void;
  many(sql: string, rows: SqlValue[][]): void;
  rows(sql: string, values?: SqlValue[]): Record<string, unknown>[];
  close(): void;
}

const applicationId = 0x5755424c; // WUBL
// Append-only migrations of the local index. Signed events are never edited to upgrade a schema.
const migrations = [
  [CREATE_EVENTS_TABLE_STATEMENT, CREATE_EVENT_TAGS_TABLE_STATEMENT, ...CREATE_INDEXES_STATEMENTS],
];

function decode(row?: Record<string, unknown>): NostrEvent | undefined {
  if (!row) return;
  try { return rowToEvent(row as EventRow); }
  catch { return; }
}

/** Same SQL, binding rules, and file format for node:sqlite and sql.js. */
export class SqliteIndex implements CatalogIndex {
  private readonly db: Connection;

  constructor(db: Connection) {
    this.db = db;
    try {
      this.configure();
      this.transaction(() => {
        const version = Number(db.rows('PRAGMA user_version')[0]!.user_version);
        check(version >= 0 && version <= migrations.length, 'Unsupported catalogue schema version');
        const app = db.rows('PRAGMA application_id')[0]!.application_id;
        const fresh = version === 0 && app === 0 && !db.rows("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1").length;
        check(fresh || app === applicationId, 'Not a wubl catalogue');
        if (fresh) db.run('PRAGMA application_id = ' + applicationId);
        for (let i = version; i < migrations.length; ++i) {
          for (const statement of migrations[i]!) db.run(statement.sql);
          db.run('PRAGMA user_version = ' + (i + 1));
        }
      });
    } catch (error) {
      db.close();
      throw error;
    }
  }

  configure() {
    this.db.run('PRAGMA trusted_schema = OFF');
    this.db.run('PRAGMA foreign_keys = ON');
  }

  transaction<T>(change: () => T) {
    this.db.run('BEGIN IMMEDIATE');
    try {
      const result = change();
      this.db.run('COMMIT');
      return result;
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
  }

  current(key: string) {
    if (isHash(key)) return decode(this.db.rows(GET_EVENT_STATEMENT.sql, [key])[0]);
    const p = address(key);
    return decode(this.db.rows(GET_REPLACEABLE_STATEMENT.sql, [p.kind, p.pubkey, p.identifier])[0]);
  }

  candidates(filter: Filter, idsOnly: boolean) {
    const { sql, params } = buildFiltersQuery(filter, idsOnly ? 'sync-pairs' : 'events')!;
    const rows = this.db.rows(sql, params);
    return idsOnly ? rows.map(r => isHash(r.id) ? r.id : undefined) : rows.map(decode);
  }

  tombstones({ event, key }: Pick<ParsedEvent, 'event' | 'key'>) {
    const base = { kinds: [kinds.deletion], authors: [event.pubkey] };
    const queries: Filter[] = [{ ...base, '#e': [event.id] }];
    if (isReplaceable(event.kind)) queries.push({ ...base, '#a': [key], since: event.created_at });
    const { sql, params } = buildFiltersQuery(queries)!;
    return this.db.rows(sql, params).map(decode);
  }

  put({ event, key }: ParsedEvent) {
    const { id, kind, pubkey, created_at, content, tags, sig } = event;
    // The d tag only participates in an addressable coordinate. A stray d on a follow list changes nothing.
    const identifier = isAddressableKind(kind) ? tag(event, 'd') ?? '' : '';
    if (isReplaceable(kind))
      this.db.run('DELETE FROM events WHERE kind = ? AND pubkey = ? AND identifier = ?', [kind, pubkey, identifier]);
    // Replace a row even if a damaged local copy had the incoming id.
    this.remove(key, id);
    this.db.run(INSERT_EVENT_STATEMENT.sql, [id, kind, pubkey, created_at, content, JSON.stringify(tags), sig, identifier]);
    this.db.many(INSERT_EVENT_TAG_STATEMENT.sql, Array.from(getIndexableTags(event), t => [id, t[0]!, t.slice(2)]));
  }

  remove(_key: string, id: string) {
    this.db.run(DELETE_EVENT_STATEMENT.sql, [id]);
  }

  close() { this.db.close(); }
}
