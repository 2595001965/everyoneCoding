import assert from 'node:assert/strict';
import test from 'node:test';
import { previewBackendOrigins, previewRequestAllowed } from '../../apps/desktop/dist/node/preview-network.js';
import { requestSchema } from '../../packages/preview-web/dist/protocol.js';
const frontend = new URL('http://127.0.0.1:5173/');
test('default preview blocks another local backend and product protocols', () => {
  for (const [url, type] of [['http://127.0.0.1:43138/items', 'xhr'], ['everyonecode://app/index.html', 'xhr'], ['file:///C:/private.txt', 'mainFrame'], ['https://remote.test/a.js', 'script']]) assert.equal(previewRequestAllowed(frontend, [], url, type), false);
  assert.equal(previewRequestAllowed(frontend, [], 'http://127.0.0.1:5173/src/App.tsx', 'script'), true);
  assert.equal(previewRequestAllowed(frontend, [], 'ws://127.0.0.1:5173/', 'webSocket'), true);
});
test('explicit backend origins permit actual API transport with exact origins only', () => {
  const granted = previewBackendOrigins(['http://127.0.0.1:43138', 'https://api.example.test/', 'http://127.0.0.1:43138/']);
  assert.deepEqual(granted, ['http://127.0.0.1:43138', 'https://api.example.test']);
  for (const url of ['http://127.0.0.1:43138/items?sort=id', 'https://api.example.test/v1/items']) assert.equal(previewRequestAllowed(frontend, granted, url, 'xhr'), true);
  for (const url of ['http://127.0.0.1:43139/items', 'http://api.example.test/items', 'https://api.example.test.attacker.test/items', 'https://user:secret@api.example.test/items', 'https://other.example.test/items']) assert.equal(previewRequestAllowed(frontend, granted, url, 'xhr'), false);
  for (const type of ['mainFrame', 'subFrame', 'script', 'image', 'webSocket', 'other']) assert.equal(previewRequestAllowed(frontend, granted, 'https://api.example.test/items', type), false);
});
test('backend choices reject credentials, insecure remote hosts and ambiguous URLs', () => {
  for (const value of ['http://remote.test', 'https://user:secret@remote.test', 'https://remote.test/path', 'https://remote.test/?key=secret', 'https://remote.test/#fragment', 'file:///C:/data', 'everyonecode://app/', 'invalid']) assert.throws(() => previewBackendOrigins([value]));
  assert.throws(() => previewBackendOrigins(Array(5).fill('https://remote.test')));
  assert.doesNotThrow(() => previewBackendOrigins(['http://[::1]:43138']));
  assert.deepEqual(requestSchema.parse({ action: 'connect', url: frontend.href, appPath: '.' }).backendOrigins, undefined);
  assert.throws(() => requestSchema.parse({ action: 'connect', url: frontend.href, appPath: '.', backendOrigins: Array(5).fill('https://remote.test') }));
});
