# T014 验证尝试记录

- typecheck-attempt-1.log：两个数组索引需检查 undefined，私有 active block 需明确联合 undefined；修复类型后继续。
- typecheck-attempt-2.log：高级 JSON 提示中的花括号被 TSX 解析为表达式；改为普通文字，第三次类型和首轮 lint 通过。
- ui-attempt-1/anthropic-smoke.json：前三组 UI 通过，崩溃恢复断言 recovered=true 未通过。隔离日志显示原调用在 SIGKILL 前已经 protocol-or-stream/unknown，因此这一轮没有证明 crash recovery。没有删减断言或把 unknown 当作 recovered。该次提前协议失败的根因未确认。
- ui-attempt-2/anthropic-smoke.json：稳定构建后完整四组重跑通过；实际主进程 SIGKILL 后恢复 recovered=true、attempt unknown、请求数不增加。随后给标准测试增加终止前持久记录必须仍为 running 的断言，避免测试杀死一个已经结束的调用。
- anthropic-contract-attempt-1/2.log：两轮独立协议专项 9/9，通过结果是实际 SQLite/HTTP/SSE 的协议验证，不是外部模型验证。原生 UI/System safeStorage 与存储也实际执行。
- anthropic-external-strict.log：缺专用地址、模型、后台密钥和明确工具声明，严格外部入口实际退出2，结果 not_run。没有调用本地 fixture 代替这项。

后续标准聚合、收尾与交接记录以各实际 JSON/log 为准，不拼接替换失败日志或前序任务证据。
- 标准原生聚合：13步退出0、118/118后台及所有前序UI通过。收尾修正缓存属性结构识别、容量追加前检查、宿主发送前拒绝保留草稿；补强真正合法JSON的带引号工具回显。最终独立5步退出0、11/11专项、5组UI通过。98份最终制品与标准仅4处相关差异，原标准结果保留。
- 最终严格外部入口再次实际退出2；真实端点仍not_run，没有把检查器退出0当作端点通过。
