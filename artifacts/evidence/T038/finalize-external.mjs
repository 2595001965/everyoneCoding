import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
const base = new URL('./', import.meta.url);
const json = async p => JSON.parse(await readFile(new URL(p, base), 'utf8'));
const model = (await json('product-attempt-4/actual-model-call.json')).records[0];
const web = await json('product-attempt-4/product-verification.json');
const mobile = await json('mobile-rule-utf8-final/mobile-verification.json');
const rule = await json('rule-regression-utf8-final/rule-regression.json');
const revision = await json('rule-change/revision.json');
const utf8 = await json('mobile-utf8-revision/revision.json');
assert.equal(model.state, 'completed'); assert.equal(web.result, 'passed'); assert.equal(rule.result, 'passed'); assert.equal(revision.unrelatedTargetsPreserved, true);
assert.equal(mobile.nativeAndroid, 'passed'); assert.equal(utf8.unrelatedTargetsPreserved, true);
const result = {
  task: 'T038', recordedAt: new Date().toISOString(), externalResult: 'incomplete', releaseReady: false,
  realGeneration: { result: 'passed', logicalRequestId: model.logicalRequestId, model: model.model, endpoint: model.address, httpStatus: model.attempts[0].httpStatus, originalOutputRejected: true, reviewedCorrections: true, cost: 'unknown-unreconciled', evidence: 'product-attempt-4/actual-model-call.json' },
  actualGeneratedWebAndSQLite: { result: web.result, evidence: 'product-attempt-4/product-verification.json' },
  actualGeneratedAndroid: { result: mobile.nativeAndroid, evidence: 'mobile-rule-utf8-final/mobile-verification.json', initialASCIISubmitEvidence: 'mobile-attempt-8/mobile-verification.json', ChineseSubmitAndNewRuleError: 'passed', physicalARM64USBPluginsProductionSigning: 'inherited-incomplete' },
  actualGeneratedIOS: { result: 'not_run', reason: 'No authenticated macOS/Xcode native environment; Android and widget tests do not substitute.' },
  flutterWidgetHTTP: { result: mobile.checks.find(c => c.name === 'actual-widget-http')?.result ?? 'not_run', native: false, targetPolicies: ['android', 'iOS'] },
  ruleOnlyChangeAndUnrelatedRegression: { result: rule.result, evidence: 'rule-regression-utf8-final/rule-regression.json', initialEvidence: 'rule-regression/rule-regression.json', change: revision.change.ref, newModelRequests: 0, unrelatedTargetsPreserved: true, nativeAndroidNewRule: 'passed' },
  generatedDartUTF8Repair: { result: utf8.result, evidence: 'mobile-utf8-revision/revision.json', change: utf8.change.ref, newModelRequests: 0, unrelatedTargetsPreserved: true, previousFailedEvidence: 'mobile-rule-final/mobile-verification.json' },
  unknownRequests: [
    { id: '51bb6684-2a7d-4a19-a685-c233807547aa', state: 'unknown', cost: 'unknown', replayed: false, evidence: 'real-attempt-5/request-audit.json' },
    { id: '5db14e09-88d2-4dce-8623-cb73c3fe0ebe', state: 'unknown', cost: 'unknown', replayed: false, evidence: 'real-attempt-6/external.json' },
    { id: '25a1bf6d-e812-4fec-8fff-2e656546c6c9', state: 'unknown', cost: 'unknown', replayed: false, evidence: 'real-attempt-7/external.json' }
  ],
  inherited: ['T033/T036 and prerequisite Apple native workflow, selection/annotation, changes/rerun, builds/signing/failures', 'T035 complete real three-stage generation', 'Provider full tools/cache compatibility and old unknown costs', 'physical Android ARM64/USB/plugins/production signing', 'email/OAuth/WeChat callbacks', 'Git external credentials/private remotes/AI suggestions/merge', 'Windows signed install/upgrade and fresh machine/cloud CI', 'five authorized import samples', 'deployment/operations/recovery and payment business inputs'],
  gates: { T045: 'all prerequisites must be done', T066: 'all prerequisites must be done' }
};
await writeFile(new URL('final-external.json', base), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ externalResult: result.externalResult, model: result.realGeneration.result, web: web.result, android: mobile.nativeAndroid, ios: 'not_run', rule: rule.result, releaseReady: false }));
