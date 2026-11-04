import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { debugFixture } from './debug.mjs';
export const issue = { description: '有效输入被前端长度校验拒绝', errorSignature: 'minimum validation assertion' };
export async function problemFixture() {
  const f = await debugFixture();
  await writeFile(resolve(f.source, 'verify.mjs'), `import assert from 'node:assert/strict';import {minimum} from './web.mjs';import {register} from './register.ts';if(process.argv[2]==='regression'){assert.ok(Number.isInteger(minimum));assert.equal(register(),'真实注册源文件');console.log('independent existing register operation and export contract passed');}else{console.log('Observed minimum='+minimum+'; valid title must be accepted');assert.equal(minimum,2,'valid title rejected by minimum');}`);
  const attempt = async (minimum, extra = {}) => {
    const r = (await f.prepareDebug('web', { issue, ...extra })).current;
    await f.debugAction(r.id, { action: 'reproduce' }); const before = await f.settle(r.id);
    await f.complete(r.id, f.output(before.current, `export const minimum = ${minimum};\n`));
    await f.debugAction(r.id, { action: 'draft', checks: [] }); await f.debugAction(r.id, { action: 'apply' });
    await f.debugAction(r.id, { action: 'verify' }); return f.settle(r.id);
  };
  const problem = async (operation, key, extra = {}) => {
    const v = await f.call({ action: 'read' }); return f.call({ action: 'problem', operation, expectedVersion: v.problems.version, ...(key ? { key } : {}), ...extra });
  };
  return { ...f, attempt, problem };
}
