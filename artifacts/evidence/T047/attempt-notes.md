# T047 尝试记录

- typecheck-attempt-1.log：schema推断只读属性不能直接赋值，新增仅用于克隆的递归Mutable类型；没有放松运行时schema。
- contracts-attempt-1.log：推进confirmed文档时必须先失效确认，改用原advanceSavedEntity；原确认及历史保留。
- contracts-attempt-2.log：原结构的真实模板是“名称 源码映射或逻辑索引待核对”，按稳定object及确切生成模板更新名称前缀；断言核对完整新标签及可靠项中旧名消失。撤销后的测试重新读取实际目标版本，再验证错误范围，不绕过CAS。
- contracts-attempt-3.log：7/7通过。后续新增真实取消、索引暂停/外部编辑/一次撤销保护两组，最终冻结轮9/9通过。
- ui-attempt-1：真实Node检查passed，但storage worker索引在应用中更新资料使CAS失败，整体实际恢复。新增中间事务索引写入保护。
- ui-attempt-2：真实React/Node HTTP通过，但后台派生资料升版使一次撤销拒绝。新增仅在源码和对象未变化时的自动索引协调，真实外部编辑仍解除保护。用户修改不强制覆盖。
- ui-attempt-3：新增audit.sourceBaseline与guardObjects后，旧renderer bundle明确拒绝UNKNOWN_FIELD；重建全部消费者，未删字段或降级schema。
- ui-attempt-4：8/8真实桌面场景通过。其后最终冻结轮使用全部最新源码再次完整通过。
- aggregate-attempt-1.log：10/10本地阶段、99/99测试及34/34桌面检查通过，1010份输入冻结一致；严格外验退出2，继承incomplete。原JSON和日志没有改写。
- visual-qa.log / visual-qa-attempt-2.log：补充只读截图脚本没有导入标准tooling/process runtime loader，误用npm Electron分发导致启动失败。证据脚本接入既有loader后，visual-qa-attempt-3.log及真实审核截图成功；无产品、测试或.env修改。
- handoff.log：交接辅助脚本最初从不依赖yaml的importers/core解析库，模块不存在；改为现有claude-code依赖位置读取同一锁内yaml，未安装或升级依赖。handoff-attempt-2.log记录pnpm12多文档锁不能用单文档parse读取，改用parseAllDocuments并逐文档比较packages/snapshots；最终结果写入handoff-attempt-3.log及handoff.json。产品、测试及原冻结结果均未修改。
