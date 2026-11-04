# T058 失败与修订记录

- 开工依赖新增后第一次 `pnpm install --offline --frozen-lockfile` 拒绝过期锁文件，退出1；随后 `pnpm install --offline` 仅登记新 workspace 依赖、无新外部库，最终需重新冻结安装验证。
- 第一次全工作区 typecheck 因新增 main handler 的 `storageError` 未导入失败；改为复用该文件已有 `toContractError`，后续 typecheck/build 通过。
- 框架首轮单测 7/8：硬链接被正确拒绝，但诊断只保留了通用 ContractError.message，具体 issue 消失。修复逐项报告与 renderer 错误信息展示后 8/8；后续新增 T043 实际导出复制恢复，达到9/9。首轮原始失败位于聊天 shell 输出；本文件是事实摘录，不伪称存在完整首轮日志文件。
- 桌面首轮在已有两组通过后，测试保留了新 Agent 任务草稿，再尝试导入；既有工作台草稿保护使按钮禁用，测试超时。截图/JSON/text 保存在 `attempt-1/ui`。测试通过真实任务输入框清空自有未发送草稿后继续，没有移除或绕过草稿保护；`attempt-2/ui` 五组通过。
- T043 原有通用内部 JSON 重映射会改写导入项 raw/envelope 中恰好同值的产品 UUID，破坏原始副本和摘要；已在新导入格式中保留整段正文，批次产品 EntityRef 仍正常映射，实际导出复制恢复和新项目撤销验证通过。
- 收尾审查复现同一批次选定两个相同来源 ID、不同内容并使用 replace 时，原实现试图生成重复对象更新，SQLite 原子拒绝，未产生部分数据。修复前事实保存在 `same-batch-conflict-before-fix.json`；需要补充同批次冲突预览/逐项结果验证。
- 截图审查确认缺失资源仍显示通用 I/O 错误，且末条消息时间未知时预览使用了其他已知时间作为结束时间；需要收紧为明确缺文件原因、末条未知即结束时间未知。
- 首次完整聚合 lint/typecheck/build、76项契约及前置测试、导入/上下文/导出/项目/文档 UI 均通过；contracts-ui 精确 preload 键清单尚未登记新的 importers 而失败，engineering-ui not_run。保留该轮日志、sourceFrozen=true 及旧证据守卫结果；补齐 contracts-ui 的同一窄 API 清单，保留完整键对比、禁 Node 和 foreign sender 检查，不移除断言。
- 上述同批次冲突、缺文件与未知结束时间已修复并加入实际检查；注册式来源发现改用受限目录 reader，验证专用测试适配器可选择自身的非交换文件且不能越界；11/11框架专项通过。摘要采用区域设置无关的键排序，真实T043复制恢复仍验证原始ID/内容及新范围引用。
- 第二轮在构建期间主动终止：扫描 Promise 返回前构造 view 导致完成响应仍 busy=true，补充断言并在返回前清理扫描状态，11/11再通过。停止操作只针对已核对的本轮 verifier 唯一根进程树，没有停止其他 Node/Electron 进程；首个过严进程匹配没有找到对象，也没有终止任何进程。该轮 lint/typecheck passed、build aborted、其余 not_run，单独保存 aborted.json；不把主动停止当作完整通过。

以上早期轮次均保留；最终冻结验收及交接以 current-verification.json / handoff.json 记录的实际轮次为准。
