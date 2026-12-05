# 首版验收场景

每个独立用例使用新建的本地示例实例或隔离的测试仓储，初始 `SKU-A` 为 `available=2, held=0`。发真实 HTTP 请求。`POST /orders` 请求体包含 `sku`、正整数 `qty` 和模拟支付模式 `paymentScenario`，返回体至少包含 `orderId` 及 `status`。`GET /inventory/:sku` 返回 `sku, available, held`。两接口的 handler 应出现在同一源码快照中。

## 可复现的业务结果

| 编号 | 输入 | 必须观测到的证据 | HTTP、业务与库存终态 |
| --- | --- | --- | --- |
| S01 成功 | `qty=1, paymentScenario=success` | `orders.stockAvailable=true`，命中 `orders.auditReserved` 和 `orders.auditConfirmed` 两个调用点，分别跳到调用同一个 `audit` 的两行。`orders.charge` 调用一次。 | `201 confirmed`，`available=1, held=0` |
| S02 库存不足 | `qty=3, paymentScenario=success` | `orders.stockAvailable=false`，支付调用计数为零，两个审计调用点均未观测。 | `409 rejected`，`available=2, held=0` |
| S03 支付明确拒绝 | `qty=1, paymentScenario=declined` | 观测到预留审计、支付和释放库存，`orders.auditConfirmed` 未观测。两处调用同一函数仅第一处高亮。 | `402 payment_failed`，`available=2, held=0` |
| S04 支付结果未知 | `qty=1, paymentScenario=timeout` | 模拟支付超时，进入待确认分支；释放库存调用计数为零。 | `202 payment_pending`，`available=1, held=1` |
| S05 一次重试 | `qty=1, paymentScenario=retry-success` | 模拟适配器第一次明确未发送，允许发起第二次调用。`orders.charge` 同一条边出现两个不同调用实例，各有耗时和结果。 | `201 confirmed`，`available=1, held=0`，模拟扣款成功一次 |
| S06 第二个入口 | `GET /inventory/SKU-A` | 切换到库存查询路由，选择此请求，只命中其注册边和查询调用点。 | `200`，返回测试种子给定的库存 |

业务结果由响应和仓储终态核对，图的命中结果另行断言。样例支付完全使用本地可控适配器，同一用例可不依赖时钟和外部服务地重复运行。

例如，从初始库存发送 `POST /orders`，正文为 `{"sku":"SKU-A","qty":1,"paymentScenario":"declined"}`。预期收到 HTTP `402`，正文中的 `status` 为 `payment_failed`。跟随本次响应头给出的 `x-build-id` 和 `x-trace-id` 查询轨迹，其中 `orders.auditReserved` 的命中次数为 1，`orders.auditConfirmed` 为 0。再次通过 HTTP 查询库存，预期返回 `{"sku":"SKU-A","available":2,"held":0}`。

## 映射与集成边界

| 编号 | 准备与动作 | 可观察的通过条件 |
| --- | --- | --- |
| S07 并发与父子关系 | 同时发两条携带不同场景的真实请求，用不同 SKU 隔离库存。在受控异步测试中让同一父 span 下的两项操作重叠并逆序完成。 | 两个 `traceId` 独立，图上分别命中对应分支；时间轴可呈现重叠，父子关系来自采集上下文。 |
| S08 构建变化 | 捕获请求 A，在临时项目副本的调用前增加一行再构建 B，分别登记快照。随后在另一测试库只导入 A 的运行事件。 | A、B 生成不同 `buildId`；A 的事件仍定位到原行；只有运行事件的数据库仍能按 A 查看时间轴并提示缺快照。 |
| S09 输送不完整 | 用临时库按乱序发送事件，重发相同事件，加入合法但无对应源码位置的事件。 | 命中数与唯一事件数一致，未映射事件可见，未观测的静态边不高亮。同键异值的整批导入失败且没有部分写入。 |
| S10 采集范围 | 在请求头、正文的非业务字段或模拟异常信息中放入唯一测试标记，使至少一个真实请求进入采集过程。 | 检查运行事件导出、SQLite 的运行记录和查询响应，三处均无原始测试标记。源码快照的检查范围独立于运行事件。 |
| S11 静态覆盖与透明性 | 分析未加探针的普通 TypeScript 小项目，包含跨文件直接调用、同函数两个调用点、简单分支和动态分派。对示例分别启用与关闭采集。 | 已支持的普通源码生成真实结构与位置，动态目标保留未知。两种模式的业务输出、调用次数、异常传播和库存一致，条件表达式各求值一次。 |
| S12 浏览器联动 | 启动应用，在页面上运行 S03，再运行 S05；分别从图和时间轴打开源码。 | S03 高亮审计预留那一行；S05 在一条支付边显示两次调用，从时间轴可跳回同一条边。切换请求后高亮随记录更新。 |
