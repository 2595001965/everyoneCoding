import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { runtimePathsConfigSchema } from '../../packages/contracts/dist/index.js';
import { flutterDesign } from '../../tests/fixtures/flutter-design.mjs';
const parent = resolve(process.env.USERPROFILE, 'EveryoneCode-packaged-native'); await mkdir(parent, { recursive: true });
const directory = await mkdtemp(resolve(parent, 'probe-')), profile = resolve(directory, 'profile'), workspace = resolve(directory, 'generated'); await mkdir(workspace);
const sdkConfig = runtimePathsConfigSchema.parse(JSON.parse(await readFile(resolve(process.env.APPDATA, '@everyonecode/desktop/settings/runtime-paths.json'), 'utf8')));
await mkdir(resolve(profile, 'settings'), { recursive: true }); await writeFile(resolve(profile, 'settings/runtime-paths.json'), JSON.stringify(sdkConfig, null, 2) + '\n');
const database = resolve(profile, 'storage/everyonecode.sqlite'); await mkdir(dirname(database), { recursive: true });
const store = new LocalStore(database); let result;
try {
  const identity = store.createIdentity('Packaged native consumer acceptance');
  const project = store.createProject(identity.ref.stableId, 'Packaged Android generation', { schemaVersion: 1, root: workspace, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } });
  const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }, engine = new DesignEngine(store), created = engine.create(scope, 'Packaged native form', 'android'), sample = flutterDesign(created.design.ref, 'http://10.0.2.2:43128/');
  engine.commit(scope, created.design.ref.stableId, 1, sample.design);
  result = { format: 'everyonecode.packaged-native-fixture', schemaVersion: 1, recordedAt: new Date().toISOString(), directory, profile, workspace, database, scope, designId: created.design.ref.stableId, expectedVersion: 2, ids: sample.ids, sdkConfig, nativeAndroid: 'not_run', generation: 'not_run', meaning: 'Independent fixture metadata/profile only; no application, model, device, build or installed acceptance is started.' };
} finally { store.close(); }
const path = resolve(directory, 'fixture.json'); await writeFile(path, JSON.stringify(result, null, 2) + '\n'); console.log(JSON.stringify({ path, profile, workspace, generation: 'not_run', nativeAndroid: 'not_run' }));
