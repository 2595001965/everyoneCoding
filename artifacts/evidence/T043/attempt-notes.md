# T043 实际失败与修复记录

- typecheck-attempt-1.log：发现 readonly 更新、StableId Map 参数和验证错误码的类型错误；修正拷贝与边界错误类型，保留日志。
- tests-attempt-1.log：结构刷新样本漏传必需 source 字段；恢复失败处理又错误地查询不存在的目标 scope。修正样本和实际错误处理，未降低断言。
- tests-attempt-2.log：完整恢复读取 StructureCenter 时发现身份映射后旧 fingerprint 无效。复用原服务导出的 structureFingerprint，并核对 ownerKey，真实消费者随后通过。
- tests-attempt-4.log：轮询先读取旧 running 文件、后台恰好完成时，误写 interrupted 并竞争日志临时文件。改为先读取当前进程中的实际任务状态，只有无活跃任务才诊断持久日志；后续成功、失败、取消和重启场景复验通过。
- crash-attempt-6.log：早期真实崩溃样本受到“同库只能有一个 Runtime”租约正确拦截。测试在启动子进程前关闭父进程 Runtime，未禁用租约；提交前/后两种实际 exit73 均通过。
- ui-attempt-1：切换项目后工作台按新项目布局回到资料标签，原测试未回到项目控制台。ui-attempt-2：测试试图操作恢复模式下按设计禁用的格式选择。修正实际导航和选择断言；ui-attempt-3 五项真实 Electron 流程通过，失败日志/截图/JSON 保留。
- 首次聚合 runs/2026-10-21T23-48-09.954Z：lint/typecheck/build 退出 0，消费者测试开始后主动终止本次验证进程树，以修正最终审阅发现的映射问题。该轮没有完整聚合通过结论，没有与后续通过轮拼接结果。
- id-mapping-review.log：新增业务属性保护样本首先误读 DesignEngine.create 的返回形状；按既有实际契约修正为 design.ref，id-mapping-review-2.log 通过。产品映射限定为声明的身份/引用字段，保留任意 props/platformExtensions 中的 root 和 UUID 文本；已知索引仅重绑顶层 root。

所有测试使用独立样本目录/SQLite/userData；协议样本或对话框返回路径只验证确定性边界，不冒充邮件、OAuth、真实 Apple 或外部私库认证。最终结果以独立冻结轮 verification.json 为准。

- 第二次聚合 runs/2026-10-21T23-51-29.551Z：lint/typecheck/build 退出 0，功能/多数消费者执行后主动终止本次进程树，以加入 Windows 大小写私有路径过滤及对应专项。该轮未声明完整通过；最终独立轮重新执行全部阶段。

- 第三次聚合 runs/2026-10-21T23-55-24.086Z：94/94 消费者、导出/源码导入/项目 UI 均通过；文档 UI 开始后主动终止，以补齐可选 Git 历史的仓库根目录边界。真实子目录绑定现在明确拒绝父级整个仓库历史；git-boundary-check.log 独立通过。最终第四轮从头执行全部阶段，旧轮保留且不拼接为最终结果。

- 第四次聚合 runs/2026-10-22T00-06-12.291Z：静态/构建及 94/94 消费者通过，导出 UI 开始后主动终止，以补齐普通源码中 URL 查询参数携带 API Key/Token 的凭据识别及独立过滤断言；未把该轮写成完整通过。最终第五轮保存一套完整冻结证据。
