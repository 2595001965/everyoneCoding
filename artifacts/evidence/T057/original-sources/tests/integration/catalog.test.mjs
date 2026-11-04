import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer as httpServer } from 'node:http';
import { startTestDatabase } from '../fixtures/platform-database.mjs';
import { seedCatalog, settings, rules } from '../fixtures/catalog.mjs';
import { migrateCatalog } from '../../apps/platform-api/dist/modules/catalog/migration.js';
import { createServer } from '../../apps/platform-api/dist/server.js';
import { RemoteCatalogClient } from '../../packages/remote-catalog/dist/index.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { catalogSnapshotSchema, priceRulesSchema, effectivePrice, platformErrorSchema, defaultModelSettings } from '../../packages/contracts/dist/index.js';
import { providerCommand } from '../../packages/providers/dist/protocol.js';

test('T052 actual PostgreSQL catalog, immutable prices, HTTP authorization and identity cache', { timeout: 180000 }, async t => {
  const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR || 'artifacts/evidence/current/catalog'); await mkdir(evidence, { recursive: true });
  const db = await startTestDatabase(), checks = []; let api, store, faults; let f, address, scope, client;
  const request = async (body, token = f.operator.accessToken) => { const r = await fetch(address + '/v1/admin/catalog', { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + token, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, body: await r.json() }; };
  const check = async (name, run) => t.test(name, async () => { try { await run(); checks.push({ name, result: 'passed' }); } catch (error) { checks.push({ name, result: 'failed' }); throw error; } });
  try {
    await check('real migrations are idempotent and catalog version corruption blocks reads', async () => {
      f = await seedCatalog(db); await Promise.all([migrateCatalog(db.pool), migrateCatalog(db.pool)]);
      await db.pool.query("INSERT INTO platform_catalog_migrations VALUES(2,'future')"); await assert.rejects(migrateCatalog(db.pool)); await assert.rejects(f.catalog.read()); await db.pool.query('DELETE FROM platform_catalog_migrations WHERE version=2');
      const isolated = db.createPool({ options: '-c search_path=catalog_failure,public' });
      try { await db.pool.query('CREATE SCHEMA catalog_failure'); await isolated.query('CREATE TABLE platform_catalog_prices(preserved text)'); await isolated.query("INSERT INTO platform_catalog_prices VALUES('keep')"); await assert.rejects(migrateCatalog(isolated)); assert.equal((await isolated.query('SELECT preserved FROM platform_catalog_prices')).rows[0].preserved, 'keep'); }
      finally { await isolated.end(); }
      api = createServer(db.url); address = await api.listen({ host: '127.0.0.1', port: 0 });
    });
    await check('same model IDs in two channels have exact independent prices and public payload has no upstream secrets', async () => {
      const response = await fetch(address + '/catalog/v1'); assert.equal(response.status, 200); f.snapshot = catalogSnapshotSchema.parse(await response.json());
      assert.equal(effectivePrice(f.snapshot, f.models[0].model).rules.input.tiers[0].amount, '1.000001'); assert.equal(effectivePrice(f.snapshot, f.models[1].model).rules.input.tiers[0].amount, '2.000002');
      assert.equal(effectivePrice(f.snapshot, f.models[0].model).rules.cacheRead.status, 'unknown');
      const invalid = { schemaVersion: 1, action: 'save-provider', expectedVersion: f.snapshot.version, provider: { ...f.providers[0], configVersion: 2, upstreamKey: 'fixture-upstream-secret' } };
      const denied = await request(invalid); assert.equal(denied.status, 400); assert.ok(!JSON.stringify(denied.body).includes('fixture-upstream-secret')); assert.ok(!JSON.stringify(f.snapshot).includes(f.operator.accessToken));
      for (const amount of ['-1', 'NaN', '1e-7', '0.0000000000001', '01']) assert.throws(() => priceRulesSchema.parse(rules(amount)));
      assert.equal(priceRulesSchema.parse(rules('999999999999999999.123456789012')).input.tiers[0].amount, '999999999999999999.123456789012');
      const badTiers = rules(); badTiers.input.tiers[1].fromTokens = 0; assert.throws(() => priceRulesSchema.parse(badTiers));
    });
    await check('roles are server derived and concurrent writes use PostgreSQL CAS without losing updates', async () => {
      const user = await f.accounts.acceptVerifiedLogin({ provider: 'github', subject: 'catalog-user', displayName: '目录普通用户' });
      assert.equal((await request(undefined, user.accessToken)).status, 403);
      const before = await f.catalog.read(), payload = { schemaVersion: 1, action: 'set-default', expectedVersion: before.version, model: f.models[1].model };
      const outcomes = await Promise.all([request(payload), request(payload)]); assert.deepEqual(outcomes.map(r => r.status).sort(), [200,409]); platformErrorSchema.parse(outcomes.find(r => r.status === 409).body);
      f.snapshot = await f.catalog.read(); assert.equal(f.snapshot.version, before.version + 1);
    });
    await check('published and scheduled price rules cannot be rewritten; disabling is explicit and preserves history', async () => {
      const original = (await db.pool.query('SELECT payload FROM platform_catalog_prices WHERE id=$1', [f.priceA])).rows[0].payload;
      await assert.rejects(db.pool.query("UPDATE platform_catalog_prices SET payload='{}' WHERE id=$1", [f.priceA])); await assert.rejects(db.pool.query('DELETE FROM platform_catalog_prices WHERE id=$1', [f.priceA]));
      const scheduled = { schemaVersion: 1, action: 'publish-price', expectedVersion: f.snapshot.version, id: randomUUID(), model: f.models[0].model, effectiveFrom: new Date(Math.ceil(Date.now()/1000)*1000+60000).toISOString(), source: '未来价格验收', rules: rules('8.888888') };
      assert.equal((await request(scheduled)).status, 200); f.snapshot = await f.catalog.read(); assert.equal(effectivePrice(f.snapshot, f.models[0].model).id, f.priceA); assert.equal(effectivePrice(f.snapshot, f.models[0].model, Date.now()+120000).rules.input.tiers[0].amount, '8.888888');
      assert.deepEqual((await db.pool.query('SELECT payload FROM platform_catalog_prices WHERE id=$1', [f.priceA])).rows[0].payload, original);
      assert.equal((await request({ ...scheduled, id: randomUUID(), expectedVersion: f.snapshot.version, effectiveFrom: scheduled.effectiveFrom.replace('.000Z','Z') })).status,409);
      assert.equal((await request({ ...scheduled, id: randomUUID(), expectedVersion: f.snapshot.version, effectiveFrom: '2026-01-01T00:00:00.000Z' })).status, 409);
      const disabled = await request({ schemaVersion: 1, action: 'save-provider', expectedVersion: f.snapshot.version, provider: { ...f.providers[1], configVersion: 2, enabled: false } }); assert.equal(disabled.status, 200); assert.equal(disabled.body.directory.defaultModel, null); assert.equal(disabled.body.prices.length, 3);
      const restored = await request({ schemaVersion: 1, action: 'save-provider', expectedVersion: disabled.body.version, provider: { ...f.providers[1], configVersion: 3 } }); assert.equal(restored.status, 200);
      f.snapshot = (await request({ schemaVersion: 1, action: 'set-default', expectedVersion: restored.body.version, model: f.models[0].model })).body;
    });
    await check('real HTTP refresh persists a scoped cache, preserves defaults and pins configuration and price version', async () => {
      const directory = await mkdtemp(resolve('artifacts/runtime/T052-cache-')); store = new LocalStore(resolve(directory,'models.sqlite')); scope = { identityId: store.createIdentity('目录本地身份').ref.stableId, projectId: null }; client = new RemoteCatalogClient(resolve(directory,'catalog'));
      await client.configure(scope.identityId, address + '/catalog/v1'); const initialRefresh = await client.refresh(scope.identityId); assert.equal(initialRefresh.state, 'ready', JSON.stringify(initialRefresh)); let repo = await client.repository(store, scope); const pinned = repo.resolve(scope), serialized = JSON.stringify(pinned);
      assert.equal(pinned.layer, 'remote'); assert.equal(pinned.catalog.price.id, f.priceA); assert.equal(pinned.remoteStale, false);
      const local = repo.execute(scope, { action:'save-provider', expectedVersion:0, name:'本地直连', source:'direct', endpointTypes:['openai-chat'],settings:settings() }).providers.find(p=>p.name==='本地直连');
      repo.execute(scope,{action:'save-model',expectedVersion:0,providerId:local.ref.stableId,modelId:'custom',name:'自定义',endpointType:'openai-chat',contextLimit:{status:'unknown',reason:'未声明'},settings:defaultModelSettings()});
      const localModel=repo.view(scope).models.find(m=>m.model.modelId==='custom'); repo.execute(scope,{action:'set-default',layer:'user',model:localModel.model,expectedVersion:repo.view(scope).userVersion});
      let latest=await f.catalog.read(); await request({schemaVersion:1,action:'set-default',expectedVersion:latest.version,model:{...f.models[1].model,configVersion:3}});
      await client.refresh(scope.identityId); repo=await client.repository(store,scope); assert.equal(repo.resolve(scope).layer,'user'); assert.equal(repo.resolve(scope).provider.ref.stableId,local.ref.stableId); assert.equal(JSON.stringify(pinned),serialized);
      assert.throws(()=>repo.execute(scope,{action:'save-provider',id:f.providers[0].id,expectedVersion:repo.view(scope).providers.find(p=>p.ref.stableId===f.providers[0].id).ref.version,name:'不能修改',source:'official',endpointTypes:['openai-chat'],settings:settings()}),/只读/);
      const second={identityId:store.createIdentity('其他目录身份').ref.stableId,projectId:null}; assert.equal((await client.repository(store,second)).view(second).catalog,undefined);
      const wrong=await client.execute(store,scope,providerCommand(second,{action:'read'})); assert.equal(wrong.ok,false);
      const before=await client.read(scope.identityId); const replacement=new RemoteCatalogClient(client.directory); const offline=await replacement.repository(store,scope); assert.equal(offline.view(scope).catalog.stale,true); assert.equal(offline.pin(scope,f.models[0].model,'session').catalog.price.id,f.priceA); assert.deepEqual((await replacement.read(scope.identityId)).snapshot,before.snapshot);
    });
    await check('malformed, future, downgraded, oversized, redirected and cancelled refreshes preserve the last valid bytes', async () => {
      let mode='valid'; let entered,release; const gate=new Promise(r=>release=r); const observed=new Promise(r=>entered=r);
      const valid=await f.catalog.read(); faults=httpServer(async (_req,res)=>{ if(mode==='wait'){entered();await gate;} if(mode==='redirect'){res.writeHead(302,{location:address+'/catalog/v1'});return res.end();} res.setHeader('content-type','application/json'); res.end(mode==='bad'?'{':mode==='future'?JSON.stringify({...valid,schemaVersion:2}):mode==='rollback'?JSON.stringify({...valid,version:1}):mode==='large'?' '.repeat(1000001):JSON.stringify(valid)); }); await new Promise(r=>faults.listen(0,'127.0.0.1',r));
      const faultURL='http://127.0.0.1:'+faults.address().port+'/catalog/v1'; await client.configure(scope.identityId,faultURL); await client.refresh(scope.identityId); const before=await readFile(client.file(scope.identityId));
      for(const name of ['bad','future','rollback','large','redirect']) {mode=name;await client.refresh(scope.identityId);assert.deepEqual(await readFile(client.file(scope.identityId)),before);assert.equal((await client.view(scope.identityId)).stale,true);}
      mode='wait';const pending=client.refresh(scope.identityId);await observed;await assert.rejects(client.configure(scope.identityId,address+'/catalog/v1'),/正在更新/);await assert.rejects(client.refresh(scope.identityId),/正在更新/);client.cancel(scope.identityId);await pending;release();assert.deepEqual(await readFile(client.file(scope.identityId)),before);
      faults.closeAllConnections();await new Promise(r=>faults.close(r));await client.refresh(scope.identityId);assert.deepEqual(await readFile(client.file(scope.identityId)),before);
      assert.throws(()=>client.file('../escape')); await assert.rejects(client.configure(scope.identityId,'https://user:secret@example.com/catalog/v1'));
      const badCache=JSON.parse(before);badCache.identityId=randomUUID();await writeFile(client.file(scope.identityId),JSON.stringify(badCache));await assert.rejects(client.read(scope.identityId));const degraded=await client.repository(store,scope);assert.equal(degraded.view(scope).remote.state,'unavailable');assert.equal(degraded.resolve(scope).provider.name,'本地直连');await writeFile(client.file(scope.identityId),before);
      const collision=JSON.parse(before),local=degraded.view(scope).providers.find(p=>p.name==='本地直连');collision.snapshot.directory.providers[0].id=local.ref.stableId;for(const m of collision.snapshot.directory.models)if(m.model.providerId===valid.directory.providers[0].id)m.model.providerId=local.ref.stableId;for(const p of collision.snapshot.prices)if(p.model.providerId===valid.directory.providers[0].id)p.model.providerId=local.ref.stableId;if(collision.snapshot.directory.defaultModel?.providerId===valid.directory.providers[0].id)collision.snapshot.directory.defaultModel.providerId=local.ref.stableId;await writeFile(client.file(scope.identityId),JSON.stringify(collision));const isolated=await client.repository(store,scope);assert.equal(isolated.view(scope).catalog.state,'unavailable');assert.equal(isolated.resolve(scope).provider.name,'本地直连');await writeFile(client.file(scope.identityId),before);
    });
  } finally {
    store?.close(); faults?.closeAllConnections(); if(faults?.listening) await new Promise(r=>faults.close(r)); await api?.close();await db.close(); await writeFile(resolve(evidence,'catalog-tests.json'),JSON.stringify({recordedAt:new Date().toISOString(),database:db.version,checks,nativeProcesses:db.log,releaseReady:false},null,2)+'\n');
  }
});
