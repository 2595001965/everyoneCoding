# T064 尝试与修复

- 初次编译发现 readonly 记录被原地修改及工具 JSON 的 readonly tuple 类型不兼容；改为不可变映射和明确 JsonValue 类型，后续完整构建通过。
- contracts-attempt-1：误把完整 EntityRef 传给只接受 kind/stableId 的 LocalStore.get；生产代码修复后重跑。另将 WorkBuddy 验证文件的数字版本改为该原契约要求的字符串，没有放宽解析器。
- contracts-attempt-2：6/8通过；个人登记不能用 projectId=null 的 document，沿用现有领域契约，改为来源项目内 document + 显式 personal 共享。限制工具后，上游返回未声明工具会由已有 Provider 校验拒绝；动态工具限制的用例改为同一模型回合先合法 load_skill 再请求原已声明的命令，仍断言命令失败、无进程副作用。
- contracts-attempt-3：8/8通过。追加禁止模型调用/猜ID、来源覆盖撤销、补充资源加载等边界后，attempt-4/5均10/10通过。并发初次发布与当前凭据负向检查补齐后，attempt-6为12/12、0 failed/skipped。
- ui-attempt-1：后端已完成，但前端编译产物未同步新增资源字段，等待实际Skill记录超时。重新构建后，ui-attempt-2暴露原会话读取竞态：并发readFile返回旧磁盘快照，覆盖已发布的活跃内存对象，界面误标unknown，而实际最终日志completed。增加读取合并、等待初始写入及读后活跃对象复核；新增并发回归，ui-attempt-3三个场景通过。初次两轮复用试跑截图目录，失败控制台日志分别保留；第三轮及最终冻结轮使用独立目录，不能把试跑图片当最终制品。
- aggregate-console-attempt-1：lint/typecheck通过，build阶段主动终止，原因是代码复核发现模型动态加载的正文/资源尚未逐次核对当前后台凭据。补齐加载后、会话持久化前的拦截，并加入明确的合成凭据负向用例。该轮只有aborted.json，无完整通过结论；保留日志，不拼接为成功。
- 锁文件审计初次用单文档YAML解析失败；pnpm锁有bootstrap和workspace两个文档，改为parseAllDocuments核对，不修改锁内容来让审计通过。
- 最终冻结轮结果以current-verification.json为准。loopback协议响应始终明确标记；真实模型配置缺失则五来源not_run，不执行历史命令或原skill脚本，不以该结果通过真实模型验收。
