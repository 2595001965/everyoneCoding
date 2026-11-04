import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, relative } from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';
const root = resolve(import.meta.dirname, '../../..');

// A sandbox that forbids piped-stdio child processes can still record exactly
// which prerequisites exist. Nothing here substitutes for a real check.
// spawnSync reports failure on the result rather than throwing.
const attempt = stdio => spawnSync(process.execPath, ['-e', 'process.exit(0)'], { stdio });
const piped = attempt(['ignore', 'pipe', 'pipe']);
const pipedSpawnWorks = !piped.error && piped.status === 0;
const ignored = attempt('ignore');
const ignoredSpawnWorks = !ignored.error && ignored.status === 0;
const inherited = attempt('inherit');
const inheritedSpawnWorks = !inherited.error && inherited.status === 0;
const postgresBin = resolve(root, 'artifacts/runtime/postgres-sdk/18.6/pgsql/bin');
const environment = {
  recordedAt: new Date().toISOString(),
  node: process.version, platform: process.platform, arch: process.arch,
  sandbox: { pipedStdioChildProcess: pipedSpawnWorks ? 'allowed' : 'denied (spawn EPERM)',
    ignoreStdioChildProcess: ignoredSpawnWorks ? 'allowed' : 'denied',
    inheritStdioChildProcess: inheritedSpawnWorks ? 'allowed' : 'denied',
    nodeTestFileIsolation: 'denied (spawn EPERM); suites run with --test-isolation=none',
    consequence: 'pnpm lint/typecheck/build, node --test default isolation, PostgreSQL fixtures and pnpm verify:task cannot run in this sandbox' },
  prerequisites: {
    nativePostgreSql186: existsSync(resolve(postgresBin, process.platform === 'win32' ? 'initdb.exe' : 'initdb')) ? 'present' : 'absent',
    flutterSdk: existsSync(resolve(root, 'artifacts/tools/flutter-3.47.7')) ? 'present' : 'absent',
    wechatWebsiteApplication: process.env.WECHAT_APP_ID ? 'configured' : 'not_configured',
    googleClient: process.env.GOOGLE_CLIENT_ID ? 'configured' : 'not_configured',
    githubClient: process.env.GITHUB_CLIENT_ID ? 'configured' : 'not_configured',
    platformDatabaseUrl: process.env.PLATFORM_DATABASE_URL ? 'configured' : 'not_configured'
  },
  wechat: {
    realAuthorization: 'not_run',
    reason: 'No registered WeChat open-platform website application (AppID/AppSecret/authorized domain) and no test identity are available in this environment.',
    realProtocolEndpointsUsedByImplementation: ['https://open.weixin.qq.com/connect/qrconnect', 'https://api.weixin.qq.com/sns/oauth2/access_token', 'https://api.weixin.qq.com/sns/userinfo'],
    simulatedBy: 'protocol double in tests/contracts/wechat-protocol.test.mjs only',
    doesNotProve: ['first/second real login', 'real redirect domain authorization', 'scan-to-login UI on a real WeChat client']
  },
  externalResult: 'incomplete',
  releaseReady: false
};
mkdirSync(resolve(root, 'artifacts/evidence/T010'), { recursive: true });
const target = resolve(root, 'artifacts/evidence/T010/environment.json');
writeFileSync(target, JSON.stringify(environment, null, 2) + '\n');
console.log(relative(root, target));
console.log(JSON.stringify(environment.sandbox, null, 2));