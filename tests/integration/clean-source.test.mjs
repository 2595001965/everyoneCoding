import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, symlink, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createCleanDirectory, copyCleanSources, cleanEnvironment, checkCleanNpmConfig } from '../../tooling/clean-source.mjs';
const base = resolve('artifacts/evidence/current/clean-source-boundaries'); await mkdir(base, { recursive: true });
const hash = value => createHash('sha256').update(value).digest('hex');
async function fixture() { const directory = await mkdtemp(resolve(base,'case-')), source = resolve(directory,'source'), destination = resolve(directory,'copy'); await mkdir(source); await mkdir(destination); return {directory,source,destination}; }

test('source-only copy excludes native caches/local configuration while retaining actual secrets package and example data unchanged', async () => {
  const f=await fixture(),files=['apps/client/src/main.ts','packages/secrets/src/index.ts','templates/flutter-app/android/app.gradle','templates/flutter-app/ios/Runner.swift','.env.example','tooling/deploy/platform.env.example','tests/fixture.json'];
  for(const path of files){await mkdir(resolve(f.source,path,'..'),{recursive:true});await writeFile(resolve(f.source,path),'SAFE_SOURCE:'+path);}
  const excluded=['apps/client/node_modules/secret.txt','apps/client/dist/built.js','templates/flutter-app/.gradle/cache.txt','templates/flutter-app/.dart_tool/package_config.json','templates/flutter-app/.git/config','templates/flutter-app/ios/Pods/cache.txt','templates/flutter-app/ios/Flutter/ephemeral/private.env','templates/flutter-app/android/local.properties','templates/flutter-app/ios/Flutter/Generated.xcconfig','templates/flutter-app/ios/Flutter/flutter_export_environment.sh','apps/client/.env','apps/client/.env.production','apps/client/owner.sqlite','apps/client/private.pem'];
  for(const path of excluded){await mkdir(resolve(f.source,path,'..'),{recursive:true});await writeFile(resolve(f.source,path),'PRIVATE_CACHE_SENTINEL');}
  await writeFile(resolve(f.source,'.npmrc'),'registry=https://registry.npmjs.org/\n');files.push('.npmrc');
  const before=new Map(await Promise.all([...files,...excluded].map(async path=>[path,hash(await readFile(resolve(f.source,path)))])));
  const result=await copyCleanSources(f.source,f.destination,{directories:['apps','packages','templates','tooling','tests'],rootFiles:['.env.example','.npmrc']});
  assert.deepEqual(result.copied.map(f=>f.path).sort(),files.sort());assert.ok(result.omitted.some(path=>path.endsWith('/ephemeral')));
  for(const file of result.copied)assert.equal(file.sha256,hash(await readFile(resolve(f.destination,file.path))));
  for(const path of excluded)await assert.rejects(access(resolve(f.destination,path)),{code:'ENOENT'});
  for(const [path,digest]of before)assert.equal(hash(await readFile(resolve(f.source,path))),digest);
  await writeFile(resolve(f.directory,'copy-evidence.json'),JSON.stringify(result,null,2));
});

test('included source junctions, ancestor junctions, destination redirection and overlaps fail before following external content',async()=>{
 const f=await fixture(),outside=resolve(f.directory,'outside');await mkdir(outside);await writeFile(resolve(outside,'private.txt'),'NEVER_COPY_OUTSIDE');await mkdir(resolve(f.source,'apps'));
 await symlink(outside,resolve(f.source,'apps/external'),'junction');await assert.rejects(copyCleanSources(f.source,f.destination,{directories:['apps'],rootFiles:[]}),/symlink or junction/);await assert.rejects(access(resolve(f.destination,'apps/external/private.txt')),{code:'ENOENT'});
 const ancestor=resolve(f.directory,'source-link');await symlink(f.source,ancestor,'junction');await assert.rejects(copyCleanSources(ancestor,f.destination,{directories:['apps'],rootFiles:[]}),/redirected/);
 await assert.rejects(copyCleanSources(f.source,resolve(f.source,'apps'),{directories:[],rootFiles:[]}),/overlaps/);
 const safe=await fixture();await mkdir(resolve(safe.source,'apps'));await writeFile(resolve(safe.source,'apps/main.ts'),'source');await symlink(outside,resolve(safe.destination,'apps'),'junction');await assert.rejects(copyCleanSources(safe.source,safe.destination,{directories:['apps'],rootFiles:[]}),/redirected/);await assert.rejects(access(resolve(outside,'main.ts')),{code:'ENOENT'});
});

test('private key files and credential-bearing npm configuration cannot enter a clean source copy',async()=>{
 for(const source of ['//registry.npmjs.org/:_authToken=synthetic-private-token\n','registry=https://user:password@example.invalid/\n','registry=https://registry.npmjs.org/?token=private\n','registry=${PRIVATE_REGISTRY}\n'])assert.throws(()=>checkCleanNpmConfig(source));
 assert.doesNotThrow(()=>checkCleanNpmConfig('registry=https://registry.npmjs.org/\nstrict-peer-dependencies=true\n'));
 const f=await fixture();await writeFile(resolve(f.source,'.npmrc'),'//registry.npmjs.org/:_authToken=synthetic-private-token\n');await assert.rejects(copyCleanSources(f.source,f.destination,{directories:[],rootFiles:['.npmrc']}),/configuration/);await assert.rejects(access(resolve(f.destination,'.npmrc')),{code:'ENOENT'});
 const keys=await fixture();await mkdir(resolve(keys.source,'apps'));await writeFile(resolve(keys.source,'apps/unexpected.txt'),'-----BEGIN PRIVATE KEY-----\nsynthetic payload\n-----END PRIVATE KEY-----');await assert.rejects(copyCleanSources(keys.source,keys.destination,{directories:['apps'],rootFiles:[]}),/private-key material/);await assert.rejects(access(resolve(keys.destination,'apps/unexpected.txt')),{code:'ENOENT'});
});

test('environment is an explicit OS/network/SDK/runtime allowlist and cannot inherit arbitrary credentials or Node injection',()=>{
 const env=cleanEnvironment({SystemRoot:'C:/Windows',USERPROFILE:'C:/Users/test',PATH:'C:/private-scripts',OPENAI_KEY:'synthetic-key',UNKNOWN_ACCESS_TOKEN:'synthetic-token',DATABASE_URL:'postgres://private',NODE_OPTIONS:'--import=private.mjs',ELECTRON_RUN_AS_NODE:'1',npm_config_userconfig:'C:/private-config',HTTPS_PROXY:'http://127.0.0.1:9000',NODE_EXTRA_CA_CERTS:'C:/CA/root.pem'},
  {electronDirectory:'C:/verified-electron',sdk:{EVERYONECODE_FLUTTER_SDK:'C:/SDK/flutter',JAVA_HOME:'C:/SDK/jdk',UNDECLARED_SECRET:'not-selected'},nodeExecutable:'C:/Node/node.exe',pnpm:['C:/Tools/pnpm.exe'],evidenceDirectory:'C:/EC-Clean-evidence'});
 for(const key of ['OPENAI_KEY','UNKNOWN_ACCESS_TOKEN','DATABASE_URL','NODE_OPTIONS','ELECTRON_RUN_AS_NODE','npm_config_userconfig','UNDECLARED_SECRET'])assert.equal(env[key],undefined,key);
 assert.equal(env.HTTPS_PROXY,'http://127.0.0.1:9000');assert.equal(env.NODE_EXTRA_CA_CERTS,'C:/CA/root.pem');assert.equal(env.EVERYONECODE_FLUTTER_SDK,'C:/SDK/flutter');assert.equal(env.ELECTRON_OVERRIDE_DIST_PATH,'C:/verified-electron');assert.ok(!env.PATH.includes('private-scripts'));assert.ok(env.PATH.replaceAll('\\','/').includes('C:/Node'));
 assert.throws(()=>cleanEnvironment({}, {electronDirectory:'C:/verified',sdk:{JAVA_HOME:'relative-invalid'}}),/absolute/);
});

test('clean directories are unique short C-user directories and no existing source file is overwritten', {skip:process.platform!=='win32'},async()=>{
 const a=await createCleanDirectory(resolve('.')),b=await createCleanDirectory(resolve('.'));assert.notEqual(a,b);assert.match(a,/^[Cc]:/);assert.ok(a.length<=130);await writeFile(resolve(a,'owned-source.txt'),'existing');
 const f=await fixture();await writeFile(resolve(f.source,'owned-source.txt'),'original');await assert.rejects(copyCleanSources(f.source,a,{directories:[],rootFiles:['owned-source.txt']}),{code:'EEXIST'});assert.equal(await readFile(resolve(a,'owned-source.txt'),'utf8'),'existing');assert.equal(await readFile(resolve(f.source,'owned-source.txt'),'utf8'),'original');
});
