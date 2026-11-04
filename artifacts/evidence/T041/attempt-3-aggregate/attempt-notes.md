# T041 验证过程

- 初次类型检查发现 JobEvent.payload 需检查 JSON 形状，schema 派生字段 readonly 及 React useRef 必须有初始值；已修复，后续检查通过，不改共享实体契约。
- attempt-1 本地用例的 180 秒时间上限不足。真实 Windows Job Object helper 每个 Git 作业约 3 秒，完整本地远端流程实际约 273 秒。超时导致后续测试与尚未收尾的用例并发，终止了自己创建的测试进程树；没有操作用户目录。attempt-2 保留日志，改为合理执行时限，产品命令 30/120 秒上限没有改变，验收断言没有降低。
- 首次 UI（attempt-1-ui）及 attempt-2 单元验证实际发现 stash --include-untracked 后未跟踪文件仍在工作区，导致恢复计划被拒。独立复现位于 artifacts/runtime/T041-stash-probe-b6c670c4-2142-45b2-b27f-bfd1b7858568：git --literal-pathspecs stash push --include-untracked 退出 0，但 status 仍含 new 中文.txt。修复为仅文件类命令添加 --literal-pathspecs，并在贮藏后再次确认工作区干净才允许后续分支命令。原失败 JSON、截图与日志保留。
- 隔离测试仓库显式 core.autocrlf=false，避免本机全局行尾转换影响逐字节恢复断言；生产仓库不改 core.autocrlf。foreign-window 自动化补齐 await executeJavaScript，避免 finally 在检查返回前销毁窗口；来源拒绝断言保持。
- 最终标准聚合与新增非快进推送/真实合并冲突、脱敏分片验证另行记录；未用协议测试服务冒充真实模型认证或调用。
