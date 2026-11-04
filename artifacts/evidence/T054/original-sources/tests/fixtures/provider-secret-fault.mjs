import { app, safeStorage } from 'electron';
import { mkdirSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { ProviderRepository, executeProviders } from '../../packages/providers/dist/index.js';
import { providerCommand } from '../../packages/providers/dist/protocol.js';
import { SecretVault } from '../../packages/secrets/dist/index.js';
import { ProviderHost } from '../../apps/desktop/dist/node/provider-host.js';
const directory = resolve(process.argv[2]); mkdirSync(resolve(directory, 'electron'), { recursive: true }); app.setPath('userData', resolve(directory, 'electron'));
// Electron emits ready after the ESM entry finishes evaluating. Awaiting ready
// at module top level deadlocks startup; register the asynchronous continuation.
app.whenReady().then(async () => {
try {
  const store = new LocalStore(resolve(directory, 'fault.sqlite')); const scope = { identityId: store.createIdentity('凭据失败验证').ref.stableId, projectId: null }; const repo = new ProviderRepository(store);
  const provider = repo.execute(scope, { action: 'save-provider', expectedVersion: 0, name: '真实失败恢复', source: 'direct', endpointTypes: ['openai-chat'], settings: { schemaVersion: 1, baseUrl: 'http://127.0.0.1:1/v1', authentication: 'bearer', timeoutMs: 1000, retries: 0, parameters: {} } }).providers[0];
  const owner = { identityId: scope.identityId, providerId: provider.ref.stableId }; const expected = 'synthetic-' + randomUUID(); const vault = new SecretVault(resolve(directory, 'vault'), safeStorage); const host = new ProviderHost(vault, resolve(directory, 'diagnostics'));
  // Commit the actual SQLite write, then lose its response. This models the IPC
  // ambiguity, not a successful model endpoint or a substitute encryption system.
  let commitLost = true;
  const exchange = async command => { const result = executeProviders(repo, scope, command); if (command.payload.action === 'attach-credential' && commitLost) { commitLost = false; throw new Error('Response lost after actual commit'); } return result; };
  const failed = await host.execute(1, providerCommand(scope, { action: 'write-credential', providerId: provider.ref.stableId, expectedVersion: provider.ref.version, secret: expected }), exchange);
  const committed = repo.provider(scope, provider.ref.stableId); const bytes = await readFile(resolve(directory, 'vault', committed.credentialRef + '.bin')); const restored = await vault.read(owner, committed.credentialRef);
  let otherOwnerRejected = false; try { await vault.read({ ...owner, providerId: randomUUID() }, committed.credentialRef); } catch { otherOwnerRejected = true; }
  const before = await readdir(resolve(directory, 'vault')); await host.execute(1, providerCommand(scope, { action: 'write-credential', providerId: provider.ref.stableId, expectedVersion: provider.ref.version, secret: 'stale-not-written' }), exchange); const after = await readdir(resolve(directory, 'vault'));
  const corruptRef = randomUUID(); await writeFile(resolve(directory, 'vault', corruptRef + '.bin'), 'corrupt'); let corruptRejected = false; try { await vault.read(owner, corruptRef); } catch { corruptRejected = true; }
  const blocked = resolve(directory, 'blocked'); await writeFile(blocked, 'original'); let blockedRejected = false; try { await new SecretVault(blocked, safeStorage).put(owner, expected); } catch { blockedRejected = true; }
  // Cancel during the asynchronous read before any HTTP request can start.
  let release; const blockedRead = new Promise(r => { release = r; }); let reads = 0;
  const slow = new ProviderHost(vault, resolve(directory, 'early-cancel'));
  const pending = slow.execute(2, providerCommand(scope, { action: 'diagnose', providerId: provider.ref.stableId }), async command => { if (++reads === 1) await blockedRead; return exchange(command); });
  slow.close(2); release(); const cancellation = await pending;
  const result = { result: 'passed', realWindowsEncryption: safeStorage.isEncryptionAvailable(), failedResponse: !failed.ok, committedReferenceRetained: Boolean(committed.credentialRef), restoredMatches: restored === expected,
    ciphertextNoPlaintext: !bytes.includes(Buffer.from(expected)), otherOwnerRejected, staleWritesNothing: JSON.stringify(before) === JSON.stringify(after), corruptRejected, blockedRejected,
    blockedOriginalPreserved: await readFile(blocked, 'utf8') === 'original', earlyCancel: cancellation.ok && cancellation.value.diagnostic.result === 'cancelled' };
  if (Object.entries(result).some(([key, value]) => key !== 'result' && value !== true)) throw new Error('Native credential fault invariant failed');
  store.close(); await mkdir(directory, { recursive: true }); await writeFile(resolve(directory, 'result.json'), JSON.stringify(result, null, 2)); app.exit(0);
} catch { await writeFile(resolve(directory, 'result.json'), JSON.stringify({ result: 'failed' })); app.exit(1); }
});
