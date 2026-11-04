import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

// Verification uses the same local SDK settings as dev.mjs, without injecting
// unrelated .env credentials into SDKs, fixtures or builds.
export function configureAndroidEnvironment(root, env = process.env) {
  const file = resolve(root, '.env');
  if (!existsSync(file)) return;
  const values = parseEnv(readFileSync(file, 'utf8'));
  for (const key of ['ANDROID_SDK_ROOT', 'ANDROID_HOME', 'ANDROID_USER_HOME', 'ANDROID_EMULATOR_HOME', 'ANDROID_AVD_HOME', 'JAVA_HOME', 'EVERYONECODE_FLUTTER_SDK']) if (!env[key] && values[key]) env[key] = values[key];
}
