import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseGatewayVerificationConfig, readGatewayCredential } from './gateway-verification-input.mjs';
import { parseProviderUsageOptions, hejuUsageLookupTarget, queryHejuProviderUsage } from './gateway-provider-usage.mjs';

let phase = 'configuration', credentialPrompts = 0, supplierLogRequests = 0, secret, result, expected;
try {
  const options = parseProviderUsageOptions(process.argv.slice(2));
  const config = parseGatewayVerificationConfig(JSON.parse(await readFile(resolve(options.config), 'utf8')));
  const target = hejuUsageLookupTarget(config);
  expected = { requestId: options.requestId, modelId: target.modelId };
  phase = 'credential-input';
  secret = process.env[target.keyEnvironment];
  if (!secret && options.stdinKey) { credentialPrompts++; secret = await readGatewayCredential(target.keyEnvironment); }
  if (!secret) result = { result: 'not_run', code: 'CREDENTIAL_NOT_CONFIGURED' };
  else {
    phase = 'supplier-log-query';
    supplierLogRequests++;
    result = await queryHejuProviderUsage(secret, expected);
  }
} catch {
  result = { result: 'rejected', code: phase === 'configuration' ? 'INVALID_CONFIGURATION' : phase === 'credential-input' ? 'HIDDEN_INPUT_UNAVAILABLE_OR_CANCELLED' : 'SUPPLIER_LOG_QUERY_FAILED' };
} finally { secret = undefined; }
const directory = resolve('artifacts/evidence/T055/provider-usage', new Date().toISOString().replaceAll(':', '-'));
await mkdir(directory, { recursive: true });
const evidence = { recordedAt: new Date().toISOString(), task: 'T055', purpose: 'Read-only exact request log lookup; not a model call or settlement acceptance',
  ...expected, ...result, settlementEligible: false, inferredCounters: false,
  preflight: { phase, credentialPrompts, supplierLogRequests, modelInvocations: 0, ledgerWrites: 0 } };
await writeFile(resolve(directory, 'provider-usage.json'), JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify({ ...evidence, directory }));
process.exitCode = result.result === 'found' ? 0 : result.result === 'not_run' || result.result === 'not_found' ? 2 : 1;
