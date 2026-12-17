import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { LRU } from 'applesauce-core/helpers';
import { Catalog } from './catalog.ts';
import { SqliteIndex } from './sqlite.ts';

/** Use a dedicated SQLite file. Kept in a separate entry point so a web bundle never imports node:sqlite. */
export function openNativeCatalog(path = ':memory:'): Catalog {
  const db = new DatabaseSync(path, { timeout: 5000 });
  const prepared = new LRU<StatementSync>(128);
  function statement(sql: string) {
    const old = prepared.get(sql);
    if (old) return old;
    const next = db.prepare(sql);
    // Let verification reject a corrupt 64-bit timestamp without losing the rest of the page.
    next.setReadBigInts(true);
    prepared.set(sql, next);
    return next;
  }
  return new Catalog(new SqliteIndex({
    run(sql, values) {
      if (values) statement(sql).run(...values);
      else db.exec(sql);
    },
    many(sql, rows) {
      const stmt = statement(sql);
      for (const values of rows) stmt.run(...values);
    },
    rows(sql, values = []) {
      const rows = statement(sql).all(...values);
      for (const row of rows) {
        for (const key of Object.keys(row)) if (typeof row[key] === 'bigint') row[key] = Number(row[key]);
      }
      return rows;
    },
    close() {
      prepared.clear();
      db.close();
    },
  }));
}
