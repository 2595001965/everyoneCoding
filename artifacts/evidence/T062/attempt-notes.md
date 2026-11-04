# T062 实际尝试记录

- 首次 UI 补丁因原行文本不一致未应用，未改变该文件；随后按实际源码完成集成。
- 专项首轮5/6通过，缺失文件用例错误期待异常。T058契约是逐项诊断，修正为同时断言零成功条目及文件不存在诊断，未删除异常条件；随后6/6通过。
- 原来源核对脚本首轮误用不存在的 discard 方法，在一份只读预览后失败，未提交私有正文。改为真实 importers.execute/discard 契约，三份原来源最终核对通过，收据独立保留。
- 两份真实会话的脱敏标题最初相同，后改为按样本序号区分的脱敏标题以验证部分选择；没有修改原始会话或结构字段。最终样本/provenance哈希对应完整验证轮。
- 首轮聚合的静态/类型/构建、105项契约及WorkBuddy/Claude Code/Codex/OpenCode/框架/契约桌面通过，工程入口engineering-ui失败：精确preload白名单漏登记T047已实现的consistency。实际核对preload.cts和contracts-smoke的白名单后补登记该确切方法，仍保留完整精确比较与foreign sender/Node隔离断言，没有降低安全断言。首轮summary为localResult=failed、sourceFrozen=true、predecessorEvidencePreserved=true，原日志保留。
- 首轮结束后复核截图发现长原始用量撑宽列表，改为展开保留完整数据；同时将WorkBuddy专用收据改为独立文件名，避免同一聚合目录被后续Claude Code测试写入同名收据。补充keyblob资源不读取/不复制断言，移除新用户提示中的开发任务编号。最终重新执行整轮，不拼接首轮成功阶段冒充一次通过。
