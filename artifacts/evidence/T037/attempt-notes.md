# T037 验证过程记录

- 初始类型检查暴露 schema 推导类型 readonly、品牌 StableId 的深层可变类型及 renderer 的 unknown 载荷问题。改用保留品牌基本类型的内部 Mutable、Command/Entity schema 校验和不可变构造；原失败日志保留在 typecheck-initial/second/third.log。
- 首个专项样本误读 MemoryView.current，将它当作 Memory，而实际包装字段是 current.memory。修正样本对真实既有契约的使用；changesets-initial.log 保留。随后专项实际通过。
- UI 首次断言将 textarea 的 HTML 换行规范化与磁盘 CRLF 字节混为一谈。DOM 验证使用规范化内容，磁盘字节保留独立严格断言；ui-initial.log 与 attempt-ui-1 保留。
- 第二次 UI 验证发现错误界面仅展示公共 ContractError 的通用 message，未呈现真实 issues。补充字段路径及具体原因，保留 ui-second.log、attempt-ui-2 及实际失败截图。
- 第三次 UI 验证已通过差异、应用、撤销及外部改动拒绝，但重启样本只等待普通目录提示，未识别实际“存在未完成变更集”的恢复提示。补充等待真实恢复状态，保留 ui-third.log 与 attempt-ui-3；attempt-ui-4 的五项完整实际 UI 检查通过。
- 在收尾检查中增加不可变数据库锚定的快照/事务摘要、跨身份同根目录的未完成操作保护、真实验证命令及自动策略、提交前取消检查、复合对象 ID 和正常打开时间变化下的安全撤销。最终相关专项另行执行，全部原失败/隔离/字节/恢复断言保留。

所有样本位于 artifacts/runtime 下的独立数据库和源码目录，未操作用户真实项目或外部生产系统。协议/运行时检查不代表 Provider、登录、原生移动或发布验收。
