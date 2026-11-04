# T022 失败与修复记录

- 首轮全套测试66项中65通过，画布未知字段拒绝断言失败：editSchema 使用 union 后只返回 INVALID_VALUE，丢失具体 UNKNOWN_FIELD。改为按已声明 action 选择同一运行时 schema；保留未知字段断言，画布专项随后4/4通过，首次聚合全套66/66通过。没有降低拒绝条件。
- attempt-1/attempt-2 隐藏 Electron 窗口的原生 HTML drag 未建立表单；attempt-2 的捕获事件为空。attempt-3 使用独立可见窗口及两次 hover 后仍未产生原生 drag 事件，结果与截图均保留。没有凭这些失败推断全部操作系统原因。核对 [Playwright 官方拖放说明](https://playwright.dev/docs/input#drag-and-drop) 后，实际产品改为5像素阈值的 Pointer Events 拖放控制器；不是给验收注入伪造成功事件或跳过拖放。
- attempt-4 已通过登录表单/模拟校验，再因测试把列表模板按钮的两个模拟 occurrence 当作一个 locator 而失败。用不同 data-occurrence 显式选择第一行，并保留“两行/两个 occurrence”的断言；同一个定义ID没有复制。attempt-5 的完整真实 UI 8/8通过。
- 最终新增已有元素指针拖动嵌套/撤销，第一轮聚合画布9/9与全套66/66通过。但设计前置回归在真实SQLite锁等待取消后，旧 status locator 同时匹配事务状态和新画布状态，导致自动化失败。保存 attempt-6-aggregate 的原日志、verification 和完整 design-regression；给事务状态设置独立可访问名称，并让旧测试精确匹配该状态。原取消/已提交/重新读取/重启/来源拒绝等断言全部保留，修复后重新完整聚合。
- 最后检查补充：空字符串绑定按真实空文本显示；字段路径只读取自有JSON字段；未知绑定属性保留并显示未模拟理由，不能写入属性原型；通过 JSON 提供超过100行模拟列表时显示实际总数及前100行范围。新增空字符串 UI 断言随最终聚合执行。

历史报告记录的 T006 工作台证据覆盖、T017 设计专项证据覆盖事故仍按原报告保留；本次保存开工时717份前序证据哈希，不宣称恢复以前已丢失的字节。
