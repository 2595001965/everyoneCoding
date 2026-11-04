import { configureAndroidEnvironment } from '../../../tooling/android/environment.mjs';
configureAndroidEnvironment(process.cwd());
process.argv[2] = 'C:/Users/hdl/EveryoneCode-T031/native';
await import('../../../tooling/android/prepare-native-samples.mjs');
