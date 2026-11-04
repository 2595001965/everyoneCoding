import Fastify from 'fastify';
import { DatabaseSync } from 'node:sqlite';

// Only a compatibility probe. Product storage and contracts belong to T002/T003.
export function probeSqlite(path = ':memory:') {
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(body, tokenize='unicode61');
      CREATE VIRTUAL TABLE IF NOT EXISTS fragments USING fts5(body, tokenize='trigram');`);
    db.exec('BEGIN IMMEDIATE');
    db.prepare('INSERT OR IGNORE INTO records VALUES (?, ?)').run('probe', '账户登录失败需要验证');
    db.exec('DELETE FROM words; DELETE FROM fragments;');
    db.prepare('INSERT INTO words(body) VALUES (?)').run('账户登录失败需要验证');
    db.prepare('INSERT INTO fragments(body) VALUES (?)').run('账户登录失败需要验证');
    db.exec('COMMIT');
    const count = (table: 'words' | 'fragments', query: string) =>
      (db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${table} MATCH ?`).get(query) as { n: number }).n;
    db.exec('BEGIN');
    db.prepare('INSERT INTO records VALUES (?, ?)').run('rolled-back', 'must not persist');
    db.exec('ROLLBACK');
    return {
      version: (db.prepare('SELECT sqlite_version() AS version').get() as { version: string }).version,
      unicode61Substring: count('words', '登录失败'),
      trigramSubstring: count('fragments', '登录失败'),
      trigramShortQuery: count('fragments', '登录'),
      shortQueryFallback: (db.prepare('SELECT count(*) AS n FROM records WHERE instr(body, ?) > 0').get('登录') as { n: number }).n,
      rollbackCount: (db.prepare('SELECT count(*) AS n FROM records WHERE id = ?').get('rolled-back') as { n: number }).n,
      persistedBody: (db.prepare('SELECT body FROM records WHERE id = ?').get('probe') as { body: string }).body
    };
  } finally {
    db.close();
  }
}

export function createApi() {
  const api = Fastify({ logger: false });
  api.get('/health', async () => ({ schemaVersion: 1, scope: 't000-probe', status: 'ok' }));
  api.post<{ Body: { text: string } }>('/echo', {
    schema: {
      body: { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string', minLength: 1, maxLength: 128 } } }
    }
  }, async request => ({ text: request.body.text }));
  return api;
}
