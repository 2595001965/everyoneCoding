import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { root } from './process.mjs';
const files = [];
async function walk(folder, prefix = '') { for (const item of await readdir(folder, { withFileTypes: true })) { if (['.dart_tool', 'build', '.gradle', '.idea', 'dev-bridge'].includes(item.name)) continue; const path = prefix + item.name; if (item.isDirectory()) await walk(resolve(folder, item.name), path + '/'); else if (!['.DS_Store', 'local.properties', 'Generated.xcconfig', 'flutter_export_environment.sh'].includes(item.name) && !item.name.endsWith('.iml')) files.push({ path, sha256: createHash('sha256').update(await readFile(resolve(folder, item.name))).digest('hex'), encoding: /\.(png|jar)$/.test(path) ? 'base64' : 'utf8' }); } }
await walk(resolve(root, 'templates/flutter-app'));
await writeFile(resolve(root, 'templates/flutter-files.json'), JSON.stringify({ format: 'everyonecode.flutter-template', schemaVersion: 1, flutter: '3.47.7', dart: '3.13.5', source: 'https://github.com/flutter/flutter/tree/abaf9c523780a608bd46686fd5e53740a07077f8/packages/flutter_tools/templates', files }, null, 2) + '\n');
console.log(JSON.stringify({ files: files.length }));
