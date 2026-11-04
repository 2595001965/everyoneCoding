import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

// Records the result already observed through the authenticated browser UI.
// This script does not access the browser, submit a ticket or call a model.
const dir = dirname(fileURLToPath(import.meta.url));
const hash = value => createHash('sha256').update(value).digest('hex');
const draft = await readFile(resolve(dir, 'provider-usage-request.md'), 'utf8');
const start = draft.indexOf('请核对下面');
assert.ok(start > 0);
const body = draft.slice(start).trim();
assert.ok(body.includes('202610200016521575885968268d9d67URiKBit'));
const screenshot = await readFile(resolve(dir, 'support-ticket-submitted.jpg'));
assert.equal(screenshot.subarray(0, 3).toString('hex'), 'ffd8ff');
await writeFile(resolve(dir, 'support-ticket-body.md'), body, { flag: 'wx' });
const support = {
  recordedAt: new Date().toISOString(),
  submitted: true,
  authorization: {
    source: 'Direct human reply to the specific request for authorization',
    reply: '授权提交脱敏工单',
    scope: 'Submit the linked sanitized provider-usage-request.md technical content to Heju support through its authenticated console'
  },
  recipient: 'Heju support via authenticated my-tickets console',
  draft: 'provider-usage-request.md',
  draftSha256: hash(await readFile(resolve(dir, 'provider-usage-request.md'))),
  bodyFile: 'support-ticket-body.md',
  bodySha256: hash(Buffer.from(body)),
  bodyDerivation: 'Exact draft content beginning with 请核对下面, trimmed; local draft heading and bookkeeping note omitted',
  title: 'Chat 流式 usage 缺少缓存读写分项（gpt-6-luna）',
  ticketId: 'bb46c053-8a28-4032-93b9-06457093cfb6',
  ticketNumber: '#bb46c053',
  url: 'https://www.hejuapi.com/console/my-tickets/bb46c053-8a28-4032-93b9-06457093cfb6',
  priority: '普通',
  status: '待处理',
  observedCreatedAt: '2026/10/20 08:31',
  timezone: 'Asia/Shanghai',
  attachmentCount: 0,
  uiVerification: ['Submission toast 工单已提交', 'Navigated to unique ticket detail URL', 'List and detail show same ticket number, title, status and creation time', 'Detail contains the complete approved technical body; no support reply visible'],
  screenshot: 'support-ticket-submitted.jpg',
  screenshotSha256: hash(screenshot),
  screenshotScope: 'User-owned authenticated ticket page; no screenshot or other file attached to supplier ticket',
  dataScope: 'Only supplier request ID, endpoint/model, actual token totals and missing fields in authored body; no key, account identity, project or message/tool content',
  extraSupportMessages: 0,
  supplierModelCalls: 0,
  accountTokenRouteOrPriceChanges: false,
  actualUsageRewritten: false,
  settlementOrTaskCompletionClaimed: false,
  followup: 'Await supplier actual cache usage or trusted per-request usage contract; no automatic follow-up messages or repeated model requests'
};
await writeFile(resolve(dir, 'support-submission.json'), JSON.stringify(support, null, 2) + '\n', { flag: 'wx' });
await writeFile(resolve(dir, 'handoff.before-support-submission.json'), await readFile(resolve(dir, 'handoff.json')), { flag: 'wx' });
const finalizePath = resolve(dir, 'finalize.mjs');
let source = await readFile(finalizePath, 'utf8');
await writeFile(resolve(dir, 'finalize.before-support-submission.mjs'), source, { flag: 'wx' });
const replaceOnce = (old, replacement) => {
  assert.equal(source.split(old).length, 2, `Expected exactly one occurrence: ${old}`);
  source = source.replace(old, replacement);
};
replaceOnce("await writeFile(resolve(dir,'handoff.json')", "const support=await read(resolve(dir,'support-submission.json'));assert.equal(support.submitted,true);assert.equal(support.ticketId,'bb46c053-8a28-4032-93b9-06457093cfb6');assert.equal(await sha(resolve(dir,support.draft)),support.draftSha256);assert.equal(await sha(resolve(dir,support.bodyFile)),support.bodySha256);assert.equal(await sha(resolve(dir,support.screenshot)),support.screenshotSha256);assert.equal((await readFile(resolve(dir,support.draft),'utf8')).slice((await readFile(resolve(dir,support.draft),'utf8')).indexOf('请核对下面')).trim(),await readFile(resolve(dir,support.bodyFile),'utf8'));\nawait writeFile(resolve(dir,'handoff.json')");
replaceOnce('Prepared sanitized supplier request locally; no support message submitted', 'Submitted the specifically authorized sanitized Heju support ticket #bb46c053; pending provider response');
const supportStart = source.indexOf(",support:{draft:");
const supportEnd = source.indexOf('},remaining:[', supportStart);
assert.ok(supportStart > 0 && supportEnd > supportStart);
source = source.slice(0, supportStart) + ',support,remaining:[' + source.slice(supportEnd + '},remaining:['.length);
replaceOnce('No repeat credential entry/model rerun requested; optional authorization to send the prepared sanitized support ticket is pending', 'No repeat credential entry/model rerun requested; authorized support ticket submitted and pending provider response');
replaceOnce('supportSubmitted:false', 'supportSubmitted:support.submitted');
await writeFile(finalizePath, source);
console.log(JSON.stringify({supportSubmitted: true, ticketNumber: support.ticketNumber, status: support.status, attachments: 0, supplierModelCalls: 0, record: 'support-submission.json'}));
