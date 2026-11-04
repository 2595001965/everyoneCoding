import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { designCommand } from '../../packages/design-engine/dist/service.js';
import { root } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR || resolve(root, 'artifacts/evidence/current/designer-ui'));
await mkdir(evidence, { recursive: true }); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const userData = await mkdtemp(resolve(root, 'artifacts/runtime/T022-desktop-')); const database = resolve(userData, 'storage/everyonecode.sqlite');
let app; let page; let scope; let webId; let baseline; const checks = []; const postRequests = [];
const panel = () => page.getByRole('region', { name: '跨端设计模型与历史' });
const designer = () => page.getByRole('region', { name: 'Web / Android 拖拽设计器' });
const success = text => panel().getByRole('status').filter({ hasText: text }).first().waitFor();
const json = async () => JSON.parse(await panel().getByLabel('设计 JSON', { exact: true }).inputValue());
const button = name => designer().getByRole('button', { name, exact: true });
const selectNode = name => button('结构选择 ' + name).click();
// This suite exercises explicit local design editing. T047 separately verifies the default global route.
const rename = async name => { await designer().getByLabel('同步当前资料（默认）',{exact:true}).uncheck(); await designer().getByLabel('画布元素名称', { exact: true }).fill(name); };
async function capture(name, focus = designer()) { await focus.scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: userData }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(20000);
  page.on('request', r => { if (r.method() === 'POST') postRequests.push(r.url()); });
  await page.getByRole('heading', { name: '开发环境' }).waitFor(); await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck();
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.setSize(1540, 1080); window.showInactive(); });
}
async function open() {
  const tab = page.getByRole('tab', { name: '设计模型', exact: true }); if (await tab.count()) await tab.click(); else await page.getByLabel('打开工作台标签', { exact: true }).selectOption('设计模型');
  await panel().getByRole('button', { name: '读取设计目录', exact: true }).click(); await success('设计目录已读取');
}
async function save() { await panel().getByRole('button', { name: '保存设计事务', exact: true }).click(); await success('设计事务已保存'); }
async function create(name, target = 'web') {
  await panel().getByLabel('设计名称', { exact: true }).fill(name); await panel().getByLabel('设计目标', { exact: true }).selectOption(target);
  await panel().getByRole('button', { name: '新建设计', exact: true }).click(); await success('设计已创建');
}
async function addPage(name, route) { await designer().getByLabel('画布页面名称', { exact: true }).fill(name); await designer().getByLabel('画布页面路由', { exact: true }).fill(route); await button('添加画布页面').click(); }
async function mode(value) { await designer().getByLabel('设计器模式', { exact: true }).selectOption(value); }
try {
  await launch(); const storage = page.getByRole('region', { name: '本地资料与恢复' });
  await storage.getByRole('button', { name: '读取本地资料', exact: true }).click(); await storage.getByRole('status').filter({ hasText: '资料已读取' }).waitFor();
  await storage.getByLabel('新身份或项目名称').fill('三端拖拽验收'); await storage.getByRole('button', { name: '创建项目范围', exact: true }).click(); await storage.getByRole('status').filter({ hasText: '已创建项目资料范围' }).waitFor();
  scope = (await page.evaluate(() => window.everyonecode.storage())).scope; await open(); await create('三页面Web设计'); webId = (await json()).ref.stableId;
  await designer().getByLabel('画布页面名称', { exact: true }).fill('登录'); await designer().getByLabel('画布页面路由', { exact: true }).fill('/login'); await button('更新当前页面').click();
  // Real pointer drag from palette through the renderer's drag controller and tree transaction.
  const rootId = (await json()).pages[0].rootNodeId;
  await page.evaluate(() => { window.__canvasDragEvents = []; for (const type of ['pointerdown', 'pointermove', 'pointerup', 'dragstart', 'drop']) document.addEventListener(type, e => { if (window.__canvasDragEvents.length < 100) window.__canvasDragEvents.push({ type, target: e.target.getAttribute('aria-label') || e.target.className, types: e.dataTransfer ? [...e.dataTransfer.types] : [] }); }, true); });
  const dropTarget = designer().locator('[data-node-id="' + rootId + '"]');
  await button('添加表单').hover(); await page.mouse.down(); await dropTarget.hover(); await dropTarget.hover(); await page.mouse.up();
  await page.waitForFunction(() => JSON.parse(document.querySelector('textarea[aria-label="设计 JSON"]').value).nodes.some(n => n.props.role === 'form'));
  await rename('登录表单'); const formId = (await json()).nodes.find(n => n.name === '登录表单').id;
  await button('添加输入框').click(); await rename('用户名'); const usernameId = (await json()).nodes.find(n => n.name === '用户名').id;
  await designer().getByLabel('画布必填', { exact: true }).check();
  await button('添加输入框').click(); await rename('密码'); await designer().getByLabel('画布输入类型', { exact: true }).selectOption('password');
  await button('添加按钮').click(); await rename('登录按钮'); await designer().getByLabel('画布文字', { exact: true }).fill('登录'); await designer().getByLabel('画布提交按钮', { exact: true }).check();
  await selectNode('登录表单'); await designer().getByLabel('事件触发', { exact: true }).selectOption('submit'); await designer().getByLabel('事件动作', { exact: true }).selectOption('submit'); await button('添加元素事件').click();
  await designer().getByLabel('模拟状态名称', { exact: true }).fill('用户名状态'); await button('添加模拟状态').click();
  await selectNode('用户名'); await designer().getByLabel('绑定状态', { exact: true }).selectOption({ label: '用户名状态' }); await button('添加数据绑定').click();
  await button('添加文字').click(); await rename('用户名预览'); await designer().getByLabel('绑定属性', { exact: true }).selectOption('text'); await button('添加数据绑定').click();
  await selectNode('登录表单'); await designer().getByLabel('画布宽度', { exact: true }).fill('320'); await designer().getByLabel('画布对齐', { exact: true }).selectOption('center'); await designer().getByLabel('画布样式 background', { exact: true }).fill('#eef4fc');
  await designer().getByLabel('断点方向', { exact: true }).selectOption('vertical'); await designer().getByLabel('画布断点', { exact: true }).selectOption('desktop'); await designer().getByLabel('断点方向', { exact: true }).selectOption('horizontal');
  assert.equal(await designer().locator('[data-node-id="' + formId + '"]').evaluate(el => getComputedStyle(el).flexDirection), 'row');
  await designer().getByLabel('画布断点', { exact: true }).selectOption('phone'); assert.equal(await designer().locator('[data-node-id="' + formId + '"]').evaluate(el => getComputedStyle(el).flexDirection), 'column');
  checks.push({ name: 'real-palette-drag-login-form-properties-responsive-events-and-state-binding', result: 'passed', formId, usernameId });

  await mode('select'); await designer().locator('[data-node-id="' + usernameId + '"]').click(); await designer().getByLabel('画布输入 用户名', { exact: true }).press('Enter'); await designer().getByRole('button', { name: '登录', exact: true }).click();
  assert.match(await designer().getByLabel('画布状态', { exact: true }).innerText(), /模拟提交次数 0/); assert.equal(postRequests.length, 0); assert.equal((await json()).ref.stableId, webId);
  await capture('canvas-select-safe.png'); await mode('run'); assert.equal(await designer().locator('[data-node-id="' + (await json()).nodes.find(n => n.name === '用户名预览').id + '"] span').innerText(), '');
  await designer().getByLabel('画布输入 用户名', { exact: true }).fill('Alice'); await designer().getByRole('button', { name: '登录', exact: true }).click();
  await designer().getByLabel('画布状态', { exact: true }).filter({ hasText: '模拟提交次数 1' }).waitFor(); assert.match(await designer().getByLabel('模拟运行日志', { exact: true }).innerText(), /没有发送后端请求/); assert.equal(postRequests.length, 0);
  assert.equal(await designer().locator('[data-node-id="' + (await json()).nodes.find(n => n.name === '用户名预览').id + '"] span').innerText(), 'Alice');
  await capture('canvas-simulation.png'); checks.push({ name: 'selection-enter-and-click-never-submit-run-simulation-bindings-and-explicit-no-backend', result: 'passed', postRequests }); await mode('design');

  await addPage('事项列表', '/items'); await button('添加列表').click(); await rename('事项列表'); await designer().getByLabel('列表模拟数据', { exact: true }).fill('准备事项\n完成事项'); await button('添加按钮').click(); await rename('查看详情');
  const listPage = (await json()).pages.find(p => p.route === '/items'); const detailButtonId = (await json()).nodes.find(n => n.name === '查看详情').id;
  await addPage('事项详情', '/detail'); const detailPage = (await json()).pages.find(p => p.route === '/detail'); await button('添加文字').click(); await rename('详情标题'); await designer().getByLabel('画布文字', { exact: true }).fill('事项详情');
  await button('添加弹窗').click(); await rename('编辑弹窗'); await designer().getByLabel('画布弹窗标题', { exact: true }).fill('修改事项'); await button('添加输入框').click(); await rename('事项名称');
  await designer().getByLabel('画布页面', { exact: true }).selectOption(listPage.id); await selectNode('查看详情'); await designer().getByLabel('事件触发', { exact: true }).selectOption('activate'); await designer().getByLabel('事件动作', { exact: true }).selectOption('navigate'); await designer().getByLabel('事件目标', { exact: true }).selectOption(detailPage.id); await button('添加元素事件').click();
  await mode('run'); const repeatedButtons = designer().locator('[data-node-id="' + detailButtonId + '"]'); assert.equal(await repeatedButtons.count(), 2);
  assert.equal(new Set(await repeatedButtons.evaluateAll(elements => elements.map(el => el.dataset.occurrence))).size, 2);
  await designer().locator('[data-node-id="' + detailButtonId + '"][data-occurrence="/row:0"] button').click(); assert.equal(await designer().getByLabel('画布页面', { exact: true }).inputValue(), detailPage.id); await mode('design');
  await save(); baseline = await json(); assert.equal(baseline.pages.length, 3); await capture('canvas-web-pages.png');
  checks.push({ name: 'ui-list-detail-dialog-page-route-and-cross-page-navigation-saved', result: 'passed', pages: baseline.pages });

  await designer().getByLabel('画布页面', { exact: true }).selectOption(baseline.pages[0].id); await selectNode('用户名'); const canvas = designer().getByLabel('设计画布', { exact: true }); await canvas.focus(); await page.keyboard.press('Control+d');
  let next = await json(); assert.equal(next.nodes.filter(n => n.name === '用户名').length, 2); assert.equal(new Set(next.nodes.map(n => n.id)).size, next.nodes.length);
  const duplicateId = next.nodes.filter(n => n.name === '用户名').find(n => n.id !== usernameId).id; await canvas.focus(); await page.keyboard.press('Alt+ArrowDown');
  next = await json(); assert.ok(next.nodes.find(n => n.id === formId).children.includes(duplicateId));
  await canvas.focus(); await page.keyboard.press('Delete'); assert.equal((await json()).nodes.some(n => n.id === duplicateId), false); await canvas.focus(); await page.keyboard.press('Control+z'); assert.equal((await json()).nodes.some(n => n.id === duplicateId), true);
  await button('撤销画布').click(); await button('撤销画布').click(); assert.deepEqual((await json()).nodes, baseline.nodes);
  await selectNode('登录表单'); const oldWidth = (await json()).nodes.find(n => n.id === formId).layout.width; await designer().getByLabel('画布宽度', { exact: true }).fill('300'); await button('撤销画布').click(); assert.equal((await json()).nodes.find(n => n.id === formId).layout.width, oldWidth);
  checks.push({ name: 'actual-keyboard-duplicate-reorder-delete-undo-no-duplicate-ids-and-property-undo', result: 'passed', duplicateId });
  await selectNode('用户名预览'); await button('添加容器').click(); await rename('嵌套目标'); const nestId = (await json()).nodes.find(n => n.name === '嵌套目标').id; const previewId = (await json()).nodes.find(n => n.name === '用户名预览').id;
  const moving = designer().locator('[data-node-id="' + previewId + '"]'); const destination = designer().locator('[data-node-id="' + nestId + '"]');
  await moving.hover(); await page.mouse.down(); await destination.hover(); await destination.hover(); await page.mouse.up();
  next = await json(); assert.deepEqual(next.nodes.find(n => n.id === nestId).children, [previewId]); assert.equal(new Set(next.nodes.map(n => n.id)).size, next.nodes.length);
  await button('撤销画布').click(); assert.deepEqual((await json()).nodes.find(n => n.id === nestId).children, []);
  checks.push({ name: 'actual-existing-element-pointer-move-nesting-and-undo-preserve-object-id', result: 'passed', previewId, nestId });
  await panel().getByRole('button', { name: '读取设计保存版本', exact: true }).click(); await success('已读取设计保存版本');

  await designer().getByLabel('画布页面', { exact: true }).selectOption(detailPage.id); await selectNode('详情标题'); await designer().getByLabel('共享组件名称', { exact: true }).fill('共享标题'); await button('设为共享组件').click();
  const templateId = (await json()).components[0].nodeId; await designer().getByLabel('画布页面', { exact: true }).selectOption(listPage.id); await button('插入 共享标题').click();
  await designer().getByLabel('画布页面', { exact: true }).selectOption(templateId); await selectNode('详情标题'); await designer().getByLabel('画布文字', { exact: true }).fill('所有实例更新');
  assert.match(await designer().innerText(), /影响预览：2 个页面实例/); await designer().locator('summary').filter({ hasText: '影响预览：2' }).click(); await capture('canvas-component-impact.png'); await save(); baseline = await json();
  checks.push({ name: 'shared-template-ui-promotion-and-two-page-impact-preview-before-save', result: 'passed', templateId });

  await designer().getByLabel('画布页面名称', { exact: true }).fill('重复路由'); await designer().getByLabel('画布页面路由', { exact: true }).fill('/login'); await button('添加画布页面').click(); await designer().getByRole('alert').filter({ hasText: 'Duplicate' }).waitFor(); assert.deepEqual(await json(), baseline); await capture('canvas-invalid-route.png', designer().getByRole('alert')); await button('关闭画布错误').click();
  const external = new LocalStore(database); try { const engine = new DesignEngine(external); const state = engine.read(scope, webId).state; const updated = structuredClone(state.design); updated.name = '真实竞争版本'; engine.commit(scope, webId, state.design.ref.version, updated); } finally { external.close(); }
  await designer().getByLabel('画布页面', { exact: true }).selectOption(baseline.pages[0].id); await selectNode('用户名'); await rename('保留冲突草稿'); await panel().getByRole('button', { name: '保存设计事务', exact: true }).click();
  await panel().getByRole('alert').filter({ hasText: 'CONFLICT' }).waitFor(); assert.ok((await json()).nodes.some(n => n.name === '保留冲突草稿')); await capture('canvas-conflict.png', panel().getByRole('alert')); await panel().getByRole('button', { name: '读取设计保存版本', exact: true }).click(); await success('已读取设计保存版本'); baseline = await json();
  checks.push({ name: 'invalid-route-atomic-refusal-real-sqlite-cas-conflict-draft-retained-and-reload', result: 'passed' });

  assert.equal(await panel().getByLabel('设计目标', { exact: true }).locator('option[value="ios"]').evaluate(option => option.disabled && option.matches(':disabled')), true);
  const targetSelect = panel().getByLabel('设计目标', { exact: true }); await targetSelect.focus(); await targetSelect.press('End'); assert.equal(await targetSelect.inputValue(), 'android', 'native keyboard must skip suspended iOS'); await targetSelect.press('Home');
  const refusedApple = await page.evaluate(command => window.everyonecode.design(command), designCommand(scope, { action: 'create', name: '应被拒绝的 Apple 设计', target: 'ios' })); assert.equal(refusedApple.ok, false); assert.equal(refusedApple.error.code, 'UNSUPPORTED_FEATURE');
  checks.push({ name: 'Apple-option-native-disabled-keyboard-skips-and-backend-rejects-new-design', result: 'passed' });
  for (const target of ['android']) {
    await create(target + '交互画布', target); await button('添加表单').click(); await rename(target + '表单'); const nativeForm = (await json()).nodes.find(n => n.name === target + '表单').id;
    await designer().getByLabel('移动语义标签', { exact: true }).fill(target + '登录语义'); await button('添加按钮').click(); await rename(target + '按钮'); await designer().getByLabel('画布文字', { exact: true }).fill(target + '确认'); await designer().getByLabel('画布提交按钮', { exact: true }).check();
    await selectNode(target + '表单'); await designer().getByLabel('事件触发', { exact: true }).selectOption('submit'); await designer().getByLabel('事件动作', { exact: true }).selectOption('submit'); await button('添加元素事件').click(); await save(); const mobile = await json();
    await mode('select'); await designer().locator('[data-node-id="' + nativeForm + '"] button').click(); assert.match(await designer().getByLabel('画布状态', { exact: true }).innerText(), /模拟提交次数 0/);
    assert.equal(mobile.nodes.find(n => n.id === nativeForm).platformExtensions[target].semanticsLabel, target + '登录语义'); await capture('canvas-' + target + '.png'); await mode('design');
  }
  checks.push({ name: 'android-actual-semantic-apple-disabled-canvas-selection-edit-save-and-safe-selection-no-native-runtime-claim', result: 'passed' });

  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('design:execute')); await panel().getByRole('button', { name: '读取设计保存版本', exact: true }).click(); await panel().getByRole('alert').waitFor(); await capture('canvas-disconnected.png', panel().getByRole('alert'));
  await app.close(); app = undefined; await launch(); await open(); await panel().getByRole('button', { name: /真实竞争版本 · web/ }).click(); await success('已读取设计保存版本');
  assert.deepEqual(await json(), baseline); await capture('canvas-reopened.png');
  const persisted = new LocalStore(database); try { const list = new DesignEngine(persisted).list(scope); assert.deepEqual(new Set(list.map(d => d.target)), new Set(['web', 'android'])); } finally { persisted.close(); }
  checks.push({ name: 'actual-ipc-outage-full-electron-restart-exact-tree-properties-events-binding-and-Web-Android-durability-Apple-paused', result: 'passed' });
  console.log('Real canvas drag/keyboard/selection/simulation, Web/Android and Apple pause, SQLite history/conflict and restart passed.');
} catch (error) { await page?.screenshot({ path: resolve(evidence, 'designer-smoke-failure.png') }).catch(() => {}); const dragEvents = await page?.evaluate(() => window.__canvasDragEvents).catch(() => []); checks.push({ name: 'designer-smoke', result: 'failed', reason: String(error), dragEvents }); console.error(error); process.exitCode = 1; }
finally { await app?.close(); await writeFile(resolve(evidence, 'designer-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', userData, database, scope, checks }, null, 2) + '\n'); }
