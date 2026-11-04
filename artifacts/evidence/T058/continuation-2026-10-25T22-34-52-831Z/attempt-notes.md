# T058 本轮尝试与证据来源

- 2026-10-26（Asia/Shanghai）开工没有可执行 todo 普通任务；T045/T066 all_done 未满足。选择继续 T058，未启动其他任务或 Agent。
- 原制品上的新增桌面回归实际退出 1：点击取消后，让尚未返回的选择器提供有效路径，冻结预览仍有 1 个，预期 0。错误为 `A cancelled picker must never publish a late preview`。`reproduction/importers-smoke.json`、failure.png/failure.txt 保留原结果。
- 第一次源码构建实际退出 1，原因是领域 fail(ErrorCode) 不接受通信层 CANCELLED。改为已有 CommandResult 的 CANCELLED 错误响应，没有扩展公共领域错误枚举或修改其他消费者协议。build-first.log 保留原错误。
- 修正后完整源码构建退出 0（build-fixed.log）。桌面专项完整 6 组通过，含取消、迟到路径、重复选择拒绝、之后正常选择、部分导入、上下文、去重、完整重启、撤销和失联。fixed-ui 为独立先行复验；最终验收重新运行完整阶段，没有把两个轮次拼成单轮成功。
- 文件选择器仅在返回 Promise/路径的边界受控延迟或注入。后续 Electron/main/worker/IPC/SQLite/文件/渲染/重启与失败处理是真实链路；未声称自动操作原生模态选择器。来源会话是明确的交换测试数据，消费者还读取现有脱敏原工具样本；本次没有新增真实模型请求，不把协议服务当模型。
- main、面板、桌面回归、验证器、架构说明为本轮实现文件；原始内容和全部既有任务报告保存于 before。原完整 T058 报告以历史原文保留在新报告后部。其他任务状态和报告不变。
