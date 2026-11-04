# T050 尝试与失败记录

- 初次类型检查未通过：optional total 用量字段、WorkflowCenter 构造参数；修正后完整类型检查通过。
- offline 锁刷新/安装因当前镜像缺 yaml 元数据失败；未关闭供应链检查。只增加本地workspace锁链接，frozen-lockfile联网核验通过，未升级依赖；之后offline frozen-lockfile通过。
- 契约首轮2/4、第二轮3/4：暂停请求刚好遇到无工具模型终态未暂停，已修复；用例取消了缺用量的在途请求后继续被共享预算阻止，这是正确保护，改为先完成已知用量、明确暂停再取消，保留独立未知消耗停止用例。worktree dirty源码先被Planner冻结来源拒绝，细化样本为先复核计划来源再核对HEAD，确认实际worktree不吞未提交修改。
- UI初次fixture把资料根目录误覆盖为orchestrator目录，随后ProviderHost响应应解析外层response.view；修正测试根及真实消费者协议。初次分配UI应答等待期间就提交下一项导致原Git隔离仍busy；等待第一项实际隔离清单，同时服务实现同项目准备串行。
- 一轮UI操作通过但工具超时前进程未退出，不把外层超时说成exit0。清理Playwright旧应用连接后完整重跑实际退出0。
- 增加UI双页面真实文件/ChangeSet应用后，原15秒协议样本timeout不够原生窗口操作；显式样本timeout120秒。使用BrowserWindow.getAllWindows数组位置关闭了错误窗口，改为Playwright返回的精确BrowserWindow句柄；SIGKILL后未等实际exit就close造成优雅取消，改为实际PID SIGKILL、等待exit、关闭旧连接，最终真实unknown恢复断言通过。
- 两轮后台聚合只报告lint/typecheck/build退出0；代码审查继续发现执行策略、窗口/退出竞态等，故中止，不拼接为冻结验收通过。原输出、样本及目录保留，中止时exit1。
- 冻结聚合 `2026-10-24T04-01-28.256Z`：lint/typecheck/build退出0，消费者阶段执行至真实Git worktree通过后整组900秒超时退出124；后续UI未运行。延长整组消费者时限到1800秒（单测试原时限/断言未降低）并重新运行完整聚合；不把超时前的通过子集算作整轮通过。
- **中止操作失误**：按旧父PID遍历进程树时PID复用误纳入一个已有用户Python代理（`.azure-responses-fixer/proxy.py`），被Stop-Process终止。已按观察到的原程序/argv恢复启动，未读取或编辑其私有配置。见aborted-old-verifications.json与proxy-restoration.json；这是实际失误，不能声称所有用户进程均未受影响。
- 所有写入验收使用隔离源码、资料库/userData和loopback协议服务；没有扫描真实Provider凭据，不将SSE样本称为外部模型。
