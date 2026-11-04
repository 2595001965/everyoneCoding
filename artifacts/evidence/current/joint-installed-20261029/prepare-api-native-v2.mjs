import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const directory = resolve('artifacts/evidence/current/joint-installed-20261029'); let source = await readFile(resolve(directory, 'resume-api-native.mjs'), 'utf8');
assert.equal(source.split('readIndependentItems(backend.database)').length, 3);
source = source.replace("import { startGeneratedAuthoringBackend, readIndependentItems }", "import { DatabaseSync } from 'node:sqlite';\nimport { startGeneratedAuthoringBackend }");
source = source.replaceAll('readIndependentItems(backend.database)', 'readRows(backend.database)');
source = source.replace('async function flutter(name, args)', "function readRows(database) { const connection = new DatabaseSync(database, { readOnly: true }); try { return connection.prepare('SELECT id,title FROM items ORDER BY id').all(); } finally { connection.close(); } }\nasync function flutter(name, args)");
source = source.replaceAll('resume-api-native.mjs', 'resume-api-native-v2.mjs'); await writeFile(resolve(directory, 'resume-api-native-v2.mjs'), source, { flag: 'wx' }); console.log('Preserved failed helper and prepared corrected read-only SQLite verification.');
