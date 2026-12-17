import initSqlJs from 'sql.js';
import { Catalog } from './catalog.ts';
import { SqliteIndex } from './sqlite.ts';

export interface SnapshotStorage {
  load(): Promise<Uint8Array | undefined>;
  save(snapshot: Uint8Array): Promise<void>;
}
export interface WebCatalogOptions {
  /** Optional initial portable SQLite file. Overrides persistence.load when supplied. */
  bytes?: Uint8Array;
  /** Resolve sql.js's WASM asset (sql-wasm-browser.wasm in a browser build) in the host bundler. */
  locateFile?: (path: string, prefix: string) => string;
  /** The host chooses the storage location, such as IndexedDB or OPFS. */
  persistence?: SnapshotStorage;
}

export type WebCatalog = Catalog & {
  export(): Uint8Array;
  /** Explicit checkpoint. Await before close when using persistence. */
  flush(): Promise<void>;
};

export async function openWebCatalog(options: WebCatalogOptions = {}): Promise<WebCatalog> {
  const { bytes, persistence, locateFile } = options;
  const [SQL, initial] = await Promise.all([initSqlJs(locateFile ? { locateFile } : {}), bytes ?? persistence?.load()]);
  const db = new SQL.Database(initial);
  const index = new SqliteIndex({
    run(sql, values) { db.run(sql, values); },
    many(sql, rows) {
      const stmt = db.prepare(sql);
      try { for (const values of rows) stmt.run(values); }
      finally { stmt.free(); }
    },
    rows(sql, values) {
      const result = db.exec(sql, values)[0];
      if (!result) return [];
      return result.values.map(row => Object.fromEntries(result.columns.map((key, i) => [key, row[i]])));
    },
    close() { db.close(); },
  });
  let pending = Promise.resolve();
  function snapshot() {
    const data = db.export();
    // sql.js reopens the connection on export and resets foreign_keys, needed for tag cleanup.
    index.configure();
    return data;
  }
  return Object.assign(new Catalog(index), {
    export: snapshot,
    async flush() {
      if (!persistence) throw new Error('No snapshot storage configured');
      const data = snapshot();
      // One in-flight write at a time prevents an older snapshot from overwriting a newer one.
      pending = pending.catch(() => {}).then(() => persistence.save(data));
      return pending;
    },
  });
}
