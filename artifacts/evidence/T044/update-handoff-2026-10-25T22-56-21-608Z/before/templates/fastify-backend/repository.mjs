import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
// Business data belongs to the generated project, never the platform account/ledger database.
export function openRepository(path) {
  if (typeof path !== 'string' || !path) throw new Error('Explicit business database path required');
  const db = new DatabaseSync(path); db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS business_records (collection TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,version INTEGER NOT NULL,PRIMARY KEY(collection,id));');
  function collection(name) { if (typeof name !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(name)) throw new Error('Invalid collection'); return name; }
  function parse(row) { return row ? { id: row.id, version: row.version, value: JSON.parse(row.payload) } : null; }
  return {
    create(name, value) { const payload = JSON.stringify(value); if (typeof payload !== 'string' || payload.length > 65536) throw new Error('Record payload exceeds limit'); const id = randomUUID(); db.prepare('INSERT INTO business_records VALUES(?,?,?,1)').run(collection(name), id, payload); return { id, version: 1, value }; },
    get(name, id) { return parse(db.prepare('SELECT * FROM business_records WHERE collection=? AND id=?').get(collection(name), id)); },
    list(name) { return db.prepare('SELECT * FROM business_records WHERE collection=? ORDER BY rowid LIMIT 1000').all(collection(name)).map(parse); },
    update(name, id, version, value) { const payload = JSON.stringify(value); if (typeof payload !== 'string' || payload.length > 65536) throw new Error('Record payload exceeds limit'); const result = db.prepare('UPDATE business_records SET payload=?,version=version+1 WHERE collection=? AND id=? AND version=?').run(payload, collection(name), id, version); if (result.changes !== 1) throw new Error('Record changed or unavailable'); return this.get(name, id); },
    close() { db.close(); }
  };
}
