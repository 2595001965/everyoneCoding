import { analyze } from './packages/project-adapters/dist/flutter/index.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const root = process.argv[2];
if (!root) throw new Error('usage: node .tmp-verify.mjs <abs dir> [out.json]');
const report = await analyze(root);
const a = report.apps[0];
console.log('apps=', report.apps.length);
console.log('name=', a?.name, 'framework=', a?.framework, 'targets=', JSON.stringify(a?.targets));
console.log('widgets=', a?.widgets.length, 'subset=', report.subset.length, 'caps=', a?.capabilities.length);
console.log('diagnostics=', JSON.stringify(report.diagnostics.map(d => d.code + '|' + d.path)));
const out = process.argv[3];
if (out) { mkdirSync(resolve(out, '..'), { recursive: true }); writeFileSync(out, JSON.stringify(report, null, 2)); console.log('written', out); }
