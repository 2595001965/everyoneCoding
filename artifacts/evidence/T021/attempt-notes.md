# T021 验证过程记录

1. 首次 typecheck 报告 DesignPanel 的 view 可能为 undefined（6 处 TS18048）；改用 `view?.plan` 守卫，再跑类型检查通过。
2. 首次直接执行新 design.test.mjs 为 5/6 passed：实际 storage worker 的 create 响应 ok=false，断言位置 design.test.mjs:109。原因是 typecheck 的 Node 应用使用 --noEmit，运行的是 T006 的旧 storage-worker.js。执行完整 build 后同一测试 6/6 passed，保留原 worker 消费者和范围断言；标准 test/verify 会先编译，不跳过真实 worker 验证。
3. 初次真实 Electron 设计专项 8 项全部 passed；截图检查发现 textarea 没有继承 storage-panel 样式，输入区过窄，长 element 截图受父级滚动裁剪影响，错误/诊断不可见。初次 JSON/PNG 原件保存在 attempt-initial-ui。补齐设计输入样式、组件折叠、错误滚动到可见位置；专项改为真实窗口视口截图，聚焦实际错误或诊断，随后由最终聚合重新执行。没有合成画面或修改业务断言。

工具调用中的失败输出为当次实际观察；上面未保存日志文件的首次 typecheck/旧编译专项只能以过程记录引用，不能冒充完整日志制品。最终结论以 verification.json 和标准日志为准。

4. 第一次九步聚合在 contracts-smoke 的旧 preload 白名单断言失败：实际多出本任务新增的 design 能力。原输出、结构化失败及回归截图保存在 attempt-before-final-freeze/contracts-smoke.log 和 contracts-regression；同步消费者的精确白名单，保留 require/process 不可见、major/source 拒绝及所有失败/恢复断言。
5. 冻结审查发现转换展开计划应保留实例插入节点自身的布局；将其保留为有 parentKey 的包装节点，新增实际宽度和模板根父关系断言。补充状态赋值类型拒绝、v1 JSON 通过真实 SQLite commit 迁移的断言。第一轮聚合对应旧编译产物，仅作过程证据；随后从 lint/编译开始完整重跑九步。
6. 最终截图检查补充错误 issue 的字段和具体恢复原因，避免界面只显示公共契约的概括 message；加上过期版本字段可见断言。修改发生在第二轮的 build/设计专项之前，构建与专项使用最终 UI；结束后另跑静态/类型检查并保存最终源码指纹，不把之前的静态结果冒充修改后的验证。
