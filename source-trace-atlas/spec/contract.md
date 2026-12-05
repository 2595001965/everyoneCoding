# 源码索引、运行记录与查询协议

首版面向一个本地 TypeScript / Fastify 服务。代码中共享的协议由 T01 在 `packages/contracts` 实现。索引器、采集器、查询服务和界面共用同一版本。以下字段是最小互操作约定，时间用 Unix 毫秒，耗时允许小数。

## 源码图与定位

| 实体 | 必备字段与含义 |
| --- | --- |
| 构建快照 | `schemaVersion: 1`、`buildId`、`files`、`nodes`、`edges`。`buildId` 由索引器版本、影响解析的编译配置和按项目相对路径排序的源码内容计算。相同输入可复现，源码变化生成新版本。 |
| 源码文件 | `fileId`、项目相对路径 `path` 和本次构建的 `text`。位置以 `fileId` 和 UTF-16 起止偏移表示，左闭右开。使用同一文本换算界面上的行、列，均从 1 起算。 |
| 节点 | `nodeId`、`kind`、`label`、`location`。节点种类至少包括路由、函数、条件、分支出口和未知调用目标。未知目标可以没有定义位置，调用表达式自身保留位置。 |
| 路由与调用边 | `edgeId`、`kind`、`from`、`to`、`location`。路由入口边连接注册点和实际处理函数。调用边另含 `callSiteId`，位置指向调用表达式；两个位置调用同一个函数时生成两条边。 |
| 条件与分支边 | 每个简单 `if` 有 `branchId` 和两个出口，分支边另含 `outcome: true/false`。没有显式 `else` 的假值出口表示继续执行。函数归属、调用关系、分支选择在数据中可区分。 |

未标注的普通源码也要能生成静态图。可观测调用使用 `at("orders.charge", () => charge(...))`，可观测条件使用 `if (decision("orders.stockAvailable", expression))`。索引器解析共享探针的符号和实际内部表达式，将声明的键写入 `callSiteId` 或 `branchId`。无标记位置使用索引器生成的构建内唯一标识。重复标记应给出文件和位置。源码图的拓扑由分析产生，开发者只为需要观测的位置补充键。

## 单次请求的运行事件

上报载体为 `{schemaVersion: 1, buildId, traceId, events: [...]}`。每条事件有独立 `eventId`，重发时保留。`traceId` 与 `spanId` 使用 OpenTelemetry 标识。首版本地单服务，每批只含一个构建中一次请求的事件。

| `kind` | 字段 | 图上的证据 |
| --- | --- | --- |
| `request` | `eventId, spanId, entryEdgeId, route, method, startMs, endMs, httpStatus, result` | 实际处理该请求的路由入口边。`route` 是路由模板。`result` 是业务项目定义的结果标识，如 `report.published`、`已归档`。标识长 1 至 64 个字符，可含 Unicode 字母、数字、下划线，首字符之后还可含点、冒号和连字符。 |
| `call` | `eventId, spanId, parentSpanId, callSiteId, startMs, endMs, status`，可选 `errorCode` | 本次调用实例。相同 `callSiteId` 的重试、循环各有独立 `spanId`。`status` 为 `ok` 或 `error`。 |
| `branch` | `eventId, parentSpanId, branchId, outcome, atMs` | 已观测到的布尔出口；同一 span 中多次判断各有各的事件。 |

采集器通过项目提供的 `classifyResult({ method, route, httpStatus }, request)` 将请求归为业务结果。分类器缺省、返回 `undefined`、返回非法标识或抛出异常时，采集器记录实际 HTTP 状态对应的标识，如 `http_204`。采集字段限定为协议字段，调用错误原因使用受控枚举。对请求头、正文和原始异常使用专门的测试标记检查其未被写入。运行事件和源码快照分开保存。对调用耗时使用单调时钟计时，时间轴起点换算为可比较的时间戳。

## 合并与查询

1. 凭 `(buildId, traceId)` 检索一次请求，凭对应快照解析 `entryEdgeId`、`callSiteId`、`(branchId, outcome)`。调用边汇总命中次数与实例，时间轴保留每次实例及其父级。仅有时间先后不足以画调用边。
2. 以 `(buildId, traceId, eventId)` 幂等接收事件。重复且相同的事件可以重放；同键异值返回 `409`，整批回滚。乱序到达时按事件时间显示，相同时间用稳定次序排序。
3. 未匹配到的事件进入 `unmappedEvents` 并保留时间轴记录。缺少快照时返回 `mappingStatus: "snapshot_missing"`。有快照且仍有未匹配事件返回 `"partial"`，其余为 `"mapped"`。`mapped` 仅表示已收到的事件均可映射。灰色边在界面上称为「未观测」。
4. 轨迹详情至少返回 `buildId, traceId, mappingStatus, timeline, edgeHits, unmappedEvents`。`edgeHits` 以 `edgeId` 关联 `count` 和执行事件 ID 列表。来自不同调用点、请求或构建的数据独立处理。

| 方法与路径 | 作用和最低返回约定 |
| --- | --- |
| `PUT /api/builds/:buildId` | 登记图和源码文本，首次 `201`，相同快照重复登记 `200`。校验路径参数、引用和文本范围。 |
| `GET /api/builds`、`GET /api/builds/:buildId` | 列出可选构建及路由入口，按版本读取节点与边。图响应只有文件元数据，打开源码时再读取文本。 |
| `GET /api/builds/:buildId/files/:fileId` | 从该快照取回 `{fileId, path, text}`。仅查询已入库的文件标识。 |
| `GET /api/builds/:buildId/manifest` | 取回该导入版本的运行清单，可传给 `createTracing`。旧版导入的项目重新打开目录后可获取新版本的清单。 |
| `POST /api/events` | 接收上述批次，验证成功返回 `200` 和新增、重复数；非法字段或格式返回 `400`。未登记快照时也可保存合法运行事件。 |
| `GET /api/runs` | 列表支持 `projectId`、`buildId`、`route`、`result` 筛选，返回 `buildId, traceId, route, result` 和时间摘要。完成的请求按开始时间倒序。 |
| `GET /api/run-results` | 按 `projectId`、`buildId` 和 `route` 查询已上报的结果标识，去重、排序后返回字符串数组，范围内尚无请求时返回 `[]`。 |
| `GET /api/runs/:buildId/:traceId` | 返回轨迹详情。运行存在但快照缺失时返回 `200` 和可查看的运行事件，未知运行返回 `404`。 |

索引器生成与源码快照同版本的运行清单，示例服务启动时据此绑定探针和入口。网页的「运行示例」调用真实 `POST /orders` 并从响应头 `x-trace-id`、`x-build-id` 选择对应记录。采集可异步落库，界面与测试使用有上限的等待，超时显示请求标识和实际状态。
