// Credentials remain in the trusted verification controller. Generated projects
// receive only the OS and SDK configuration required to build and run them.
const generatedKeys = new Set([
  'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATH', 'PATHEXT', 'TEMP', 'TMP',
  'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
  'PROGRAMDATA', 'COMMONPROGRAMFILES', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE',
  'LANG', 'LC_ALL', 'CI', 'TERM', 'NO_COLOR', 'FORCE_COLOR',
  'ANDROID_SDK_ROOT', 'ANDROID_HOME', 'ANDROID_USER_HOME', 'ANDROID_EMULATOR_HOME',
  'ANDROID_AVD_HOME', 'JAVA_HOME', 'EVERYONECODE_FLUTTER_SDK', 'PUB_CACHE', 'GRADLE_USER_HOME',
  'NODE_USE_SYSTEM_CA', 'NODE_USE_ENV_PROXY',
]);
const credentialKey = name => /(?:^|_)(?:KEY|API_KEY|TOKEN|PASSWORD|SECRET)$/.test(name.toUpperCase());
export function withoutAcceptanceSecrets(environment) {
  return Object.fromEntries(Object.entries(environment).filter(([name]) => !credentialKey(name)));
}
export function generatedProcessEnvironment(environment, overrides = {}) {
  const result = Object.fromEntries(Object.entries(environment).filter(([name, value]) => generatedKeys.has(name.toUpperCase()) && typeof value === 'string'));
  for (const [name, value] of Object.entries(overrides)) {
    if (!(generatedKeys.has(name.toUpperCase()) || ['VITE_API_URL', 'BUSINESS_URL'].includes(name)) || credentialKey(name) || typeof value !== 'string') throw Error('Unsupported generated-process environment setting: ' + name);
    result[name] = value;
  }
  return result;
}
const checkPrefixes = {
  'provider.openai': ['EVERYONECODE_OPENAI_CHAT', 'EVERYONECODE_OPENAI_RESPONSES'],
  'provider.anthropic': ['EVERYONECODE_ANTHROPIC'],
  'agent.tools': ['EVERYONECODE_OPENAI_CHAT', 'EVERYONECODE_OPENAI_RESPONSES', 'EVERYONECODE_ANTHROPIC'],
  'memory.extraction': ['EVERYONECODE_OPENAI_RESPONSES'],
  'skills.real': ['EVERYONECODE_OPENAI_RESPONSES'],
  'workflow.model': ['EVERYONECODE_OPENAI_CHAT'],
  'agents.real': ['EVERYONECODE_OPENAI_CHAT'],
  'implementation.model': ['T038'],
  'api.model': ['T048'],
  'debug.model': ['T039'],
};
export function authorizedCheckEnvironment(environment, check, config, models) {
  const prefixes = checkPrefixes[check];
  if (!prefixes || !models.chat) throw Error('Unsupported authorized acceptance check or missing model');
  const result = { ...withoutAcceptanceSecrets(environment), NODE_USE_SYSTEM_CA: '1', NODE_USE_ENV_PROXY: '1' };
  // These explicit choices cannot be silently overridden by a developer shell.
  delete result.EVERYONECODE_WORKFLOW_ENDPOINT;
  for (const prefix of prefixes) {
    const model = prefix === 'EVERYONECODE_OPENAI_CHAT' ? models.chat : prefix === 'EVERYONECODE_ANTHROPIC' ? models.anthropic : models.responses ?? models.chat;
    if (!model) continue; // Missing endpoint configuration stays not_run in its strict verifier.
    result[prefix + (prefix.startsWith('T0') ? '_MODEL_KEY' : '_KEY')] = config.key;
    result[prefix + '_MODEL'] = model;
    result[prefix + '_BASE_URL'] = config.baseUrl;
    if (prefix.startsWith('T0')) result[prefix + '_ENDPOINT'] = 'openai-responses';
    else result[prefix + '_TOOLS_SUPPORTED'] = '1';
  }
  return result;
}
