# 源码运行图谱

在本地查看 TypeScript 服务的调用图，将一次真实 HTTP 请求的路由入口、调用和分支叠加后定位到对应版本的源码。页面上的时间轴保留每次调用的父级、耗时和结果。

## 安装与启动

需要 Node.js 24 和 npm。以下命令在项目根目录运行，启动后会打开 Electron 桌面窗口。

```sh
npm ci
npm start
```

也可以用 `npm run dev` 打开桌面窗口。首次启动会下载 Electron 运行时，可在 `npm ci` 完成后用 `npx --no install-electron` 提前下载。关闭桌面窗口时，本地服务会一并退出。

桌面应用先生成并登记示例快照，再启动回环地址上的界面、查询 API 和订单服务，默认端口分别为 `5173`、`3000` 和 `3001`。可用 `ATLAS_WEB_PORT`、`ATLAS_API_PORT` 和 `ATLAS_ORDERS_PORT` 配置端口，设置为 `0` 时由系统分配。实际地址会写入启动日志或终端。

### Windows 批处理

运行一次 `npm ci` 后，可在项目根目录双击 `start.bat`，或在 PowerShell 中执行 `.\start.bat`。桌面窗口已运行时，再次启动会聚焦现有窗口。启动日志写到 `.local/windows-desktop.log`。

双击 `stop.bat` 或执行 `.\stop.bat`，可关闭本项目的桌面窗口、查询 API 和订单服务。用 `npm start` 或 `npm run dev` 启动的桌面应用也可以这样关闭。

从旧版更新后，首次运行 `start.bat` 会关闭旧版批处理后台服务再打开桌面窗口。若旧版服务由终端命令启动，请在原终端按 `Ctrl+C` 释放端口。

### 浏览器开发入口

运行 `npm run dev:web`，在终端显示的地址打开页面。默认地址为 [http://127.0.0.1:5173](http://127.0.0.1:5173)。在原终端按 `Ctrl+C` 关闭。

## 打开其他项目

1. 点击页面顶部的「打开文件夹」，在「本机文件夹路径」粘贴项目根目录的绝对路径，点击「分析文件夹」。在 Windows 文件资源管理器中打开项目目录后，可按 `Alt+D`、`Ctrl+C` 复制路径。
2. 分析完成后，调用图默认展示「全部结构」，图标题下显示源码文件、节点和边的数量。在「图中入口」选择路由可以沿该入口追踪调用，选择源码文件可以查看文件内的定义及其直接调用关系，包括跨文件的调用方和目标。点击节点或边可定位源码。
3. 用「项目」切换已分析的目录或返回「订单示例」。重新打开桌面应用或刷新网页会恢复上次选择的项目。代码修改后，重新打开同一目录即可生成并查看新的构建版本。

一个目录包含多个服务或模板时，相同 HTTP 方法和路径的注册位置分别显示在「图中入口」中。选择带源码路径的入口即可定位到对应的注册和处理函数。

浏览超出画布的调用图时，按住鼠标左键拖动即可平移。可以从空白处、节点、连线或边标签开始拖动。滚轮可缩放，单击节点或边可打开对应源码。点击右下角「适应画布」可查看全图。图很大时会打开「全图概览」，点击概览中的位置即可跳到该区域。

从 everyonecoding 工作台打开的**实时图谱**仍约每 1.5 秒查询一次。服务只监听通过校验的源码目录；没有变化时复用上次构建摘要，收到变更后仍按文件内容计算版本。活跃轮询期间约每 15 秒会完整核验一次，以纠正漏掉的文件系统通知。目录超过 128 个或系统不支持监听时，回退到逐轮全扫；关闭服务会释放监听。独立应用的手动导入行为不变。

复测实时接口：在本目录使用 Node.js 24 执行 `npm run bench:live`。默认对前端源码做 1 次冷查询和 12 次连续查询，输出构建 ID、冷查询耗时、中位数和 P95；`npm run bench:live -- --paced` 按实际轮询间隔运行，覆盖周期核验。可追加绝对目录路径，构建只存于内存，不改动被测源码。

按路径分析时，界面只发送目录路径。本机服务在扫描时跳过 `node_modules`、隐藏目录和常见构建产物。单次导入上限为 10,000 个源码和 JSON 文件，含路径等信息的 JSON 数据最多 32 MiB。

也可以点击「上传文件夹」从浏览器选择目录。支持 `showDirectoryPicker` 的浏览器会逐层读取目录，在进入依赖和构建产物目录之前跳过它们。旧浏览器会使用传统的目录上传控件，大型本机项目可直接使用路径分析。

分析使用根目录的 `tsconfig.json` 或 `jsconfig.json`，无配置时扫描 TypeScript 和 JavaScript 文件。配置引用的文件需要在选中目录内。Fastify 路由可使用工具内置的声明进行识别，其他外部依赖无法解析时会显示为未知目标。

导入生成静态源码快照和该构建的运行清单。接入运行采集后，「业务结果」列出当前项目已上报的结果，选择请求路由还可进一步缩小结果范围。目录名和根 `package.json` 的包名共同标识项目，两项均相同的目录显示为同一项目下的不同构建。

升级索引器后，重新分析原目录会生成包含新增调用关系的构建，并可为该构建读取运行清单。历史请求仍指向采集时的源码版本。

## 复现一条失败和一条成功的请求

新启动的示例服务为 `SKU-A` 准备了 2 件可用库存，预留为 0。以下步骤可在同一次启动中顺序执行。

1. 保留 `SKU-A` 和数量 `1`，把「支付场景」设为「支付拒绝」，点击「运行示例」。页面显示 HTTP `402`，`auditReserved` 和 `releaseStock` 已命中，`auditConfirmed` 显示未观测。点 `auditReserved` 可查看调用处，点「查询库存」可确认可用 `2`、预留 `0`。
2. 把支付场景设为「支付成功」，点击「运行示例」。页面显示 HTTP `201`，两条审计边各命中一次。再查库存可确认可用 `1`、预留 `0`。
3. 若要查看重试，用余下的一件库存运行「重试后成功」。支付边显示 `2 次`，时间轴保留「首次未发送」和成功两个实例。点任意实例可选中同一条支付边并打开调用行。

可从「最近请求」返回刚才的记录，或用「构建版本」「图中入口」浏览静态结构。虚线灰边表示本次请求中未观测到对应事件。打开「完整结构」可查看未标注的调用和其他静态节点。

## 接入路由

示例同时索引了 `POST /orders` 和 `GET /inventory/:sku`。新增路由时，在选定项目的源码中使用 Fastify 字面量注册方式，例如 `app.get('/inventory/:sku', readInventory)`。处理函数可以是项目内的命名函数或箭头函数。无需标注即可索引静态结构。

需要观测的位置从 `@atlas/probes` 导入 `at` 或 `decision`，调用键和条件键在同一项目中保持唯一。`at('inventory.lookup', () => lookupInventory(inventory, sku))` 绑定内部调用，`if (decision('orders.stockAvailable', stockAvailable))` 绑定实际布尔出口。

其他 Fastify 服务可以用导入结果中的 `buildId` 获取运行清单。在注册业务路由之前配置采集。例如，报告服务用 `classifyResult` 将发布成功记录为自己的业务结果。

```ts
import { createHttpEventSender, createTracing } from '@atlas/tracing';

const apiOrigin = 'http://127.0.0.1:3000';
const response = await fetch(`${apiOrigin}/api/builds/${buildId}/manifest`);
if (!response.ok) throw new Error(`读取运行清单失败，HTTP ${response.status}`);
const tracing = createTracing({
  manifest: await response.json(),
  send: createHttpEventSender(apiOrigin),
  classifyResult: ({ method, route, httpStatus }) =>
    method === 'POST' && route === '/reports' && httpStatus === 201 ? 'report.published' : undefined,
});
tracing.configure(app);
```

结果键可使用 1 至 64 个字符，支持中文、字母、数字和下划线，首字符之后也可用点、冒号和连字符。同一 HTTP 状态下有多个业务结果时，可通过回调第二个参数 `request` 读取服务关联到该请求的分类。省略回调或返回 `undefined` 时，采集器使用实际状态码生成 `http_200` 等结果键。

单独生成示例索引可运行 `npm run index:demo`。索引其他项目时指定其配置及输出目录。

```sh
npx tsx packages/indexer/src/cli.ts --project examples/orders/tsconfig.json --out .local/builds
```

## 数据位置与当前范围

- `.local/builds/<buildId>/` 保存 `snapshot.json` 和 `manifest.json`。源码按构建保存，代码新增或移动行后仍可查看旧请求生成时的源码。
- `.local/atlas.sqlite` 保存已登记的快照、导入项目、源码和运行记录。可用 `ATLAS_DB_PATH` 与 `ATLAS_BUILDS_DIR` 指定其他位置。重启服务会复位示例库存，已导入的项目和已有轨迹继续保留。
- `.local/electron/` 保存 Electron 的界面设置。使用相同界面端口可恢复上次选择的项目。
- 索引器读取编译配置选中的 TypeScript / JavaScript 实现文件及其导入的项目内源码。模块顶层调用、函数调用、可解析的构造与实例方法调用、对象方法和简单 `if/else` 均可定位。入口支持 Fastify 的字面量 HTTP 方法注册，包括 `get`、`post`、`put`、`patch` 和 `delete`。外部依赖和无法静态确定的目标标为未知。探针使用字面量键，调用探针回调直接返回调用表达式。
- 运行采集面向同一进程内的 Fastify 请求和清单中的显式探针。采集在 HTTP 请求完成后异步上报，网页等待记录落库最多 6 秒。超时可凭页面上的请求标识刷新查询。只导入运行事件时，可以查看时间轴，补登记源码快照后会恢复映射。
- 如果 npm 或 Electron 下载经 Windows 网络代理报证书错误，可在当前 PowerShell 执行 `$env:NODE_USE_SYSTEM_CA = '1'` 后重试安装。

## 验收场景

先运行 `npx playwright install chromium` 安装测试浏览器。`npm run verify` 依次运行类型检查、Web 与 TypeScript 构建、各模块测试和 Playwright 端到端测试。HTTP 测试使用回环地址和系统分配端口。查询测试使用独立 SQLite 文件，浏览器测试为每个用例建立独立的 `.local/e2e-*` 目录、数据库和库存仓储，结束后确认端口释放并清理目录。

| 场景 | 测试文件 | 对应用例 |
| --- | --- | --- |
| S01 成功 | [订单](examples/orders/test/orders.test.ts) · [采集](packages/tracing/test/orders.test.ts) | `S01 订单成功后扣减库存并写入两条审计` · `S01 采集成功请求以及同一审计函数的两个调用点` |
| S02 库存不足 | [订单](examples/orders/test/orders.test.ts) · [采集](packages/tracing/test/orders.test.ts) | `S02 库存不足时拒绝订单且不调用支付` · `S02 采集库存不足分支且没有支付和审计调用` |
| S03 支付拒绝 | [订单](examples/orders/test/orders.test.ts) · [浏览器](tests/e2e/explorer.spec.ts) | `S03 支付明确拒绝后释放库存并保留预留审计` · `S12 运行支付拒绝与重试，从图和时间轴定位源码并切换到库存请求（S03、S05、S06）` |
| S04 支付待确认 | [订单](examples/orders/test/orders.test.ts) · [采集](packages/tracing/test/orders.test.ts) | `S04 支付超时进入待确认并保留库存预留` · `S04 采集超时待确认分支且没有释放库存` |
| S05 一次重试 | [订单](examples/orders/test/orders.test.ts) · [采集](packages/tracing/test/orders.test.ts) | `S05 首次未发送可重试一次并且只成功扣款一次` · `S05 在同一支付调用点采集失败和重试成功两个实例` |
| S06 第二个入口 | [订单](examples/orders/test/orders.test.ts) · [采集](packages/tracing/test/orders.test.ts) | `S06 库存查询返回注入的种子并且无支付和审计` · `S06 库存查询只采集自己的入口和一个查询调用` |
| S07 并发与父子关系 | [异步探针](packages/tracing/test/probes.test.ts) · [跨模块](tests/e2e/integration.spec.ts) | `S07 同一父级的异步调用可以同时进行并逆序结束` · `S07 并发请求保持请求、分支、实例父级和库存隔离` |
| S08 构建变化 | [索引](packages/indexer/test/indexer.test.ts) · [跨模块](tests/e2e/integration.spec.ts) | `源码副本可复现，插入一行生成新构建并保留原始源码位置` · `S08 登记插行后的构建，从旧请求仍打开原始源码行` |
| S09 输送不完整 | [查询](apps/api/test/overlay.test.ts) · [跨模块](tests/e2e/integration.spec.ts) | `乱序、重发和独立实例正确叠加，未登记与迟到快照可恢复映射` · `S08–S09 运行记录可独立回放，缺快照及未映射事件在网页可见` |
| S10 采集范围 | [采集](packages/tracing/test/orders.test.ts) · [跨模块](tests/e2e/integration.spec.ts) | `S10 真实 HTTP 导出排除请求头、正文及异常原文，重发保留事件身份` · `S10 真实请求的原始输入与支付异常只保留受控事件字段` |
| S11 静态覆盖与透明性 | [索引](packages/indexer/test/indexer.test.ts) · [异步探针](packages/tracing/test/probes.test.ts) | `普通 TypeScript 支持跨文件别名、箭头入口和 if/else，同名本地函数仍是普通调用` · `S11 开关采集都保留原始返回值、同步异常和异步拒绝且条件只求值一次` |
| S12 浏览器联动 | [浏览器](tests/e2e/explorer.spec.ts) | `S12 运行支付拒绝与重试，从图和时间轴定位源码并切换到库存请求（S03、S05、S06）` |
