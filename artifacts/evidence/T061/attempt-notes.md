# T061 尝试与修复

- 首次 workspace 安装失败：新嵌套包未登记 pnpm-workspace.yaml；补登记后46 workspace离线安装退出0，无外部依赖升级。首次失败输出保留在本次工具对话，未保存独立原始日志。
- 首次专项6项中2通过4失败：测试误用了 LocalStore.get/save 参数以及不存在的公开 discard 方法。改为实际窄 key、save(scope,input) 和现有预览流程，未改变生产存储契约或降低断言。此首轮原始输出在工具对话；后续完整日志另存。
- 首次 lint 发现 kickoff 脚本未使用的 relative import；删除该 import 后通过。此首轮原始输出在工具对话。
- 新增无frontmatter/隐式目录名验收时8项中7通过1失败，单选SKILL.md的SourceFile.path为相对文件名，未使用root的实际目录名。修复生产名称推断，保留原断言；[失败日志](specialized-final.log)、[修复复验](specialized-repair.log)。
- 官方资料 Node fetch 首次 TLS 校验失败；--use-system-ca 后网络超时。[第二次日志](official/fetch.log)保留。改用PowerShell Invoke-WebRequest和系统信任获取官方文档及固定提交，没有关闭证书验证，哈希见official/sources.json。失败的Node抓取脚本为尝试记录，不是验收入口。
- 独立 build、lint、8项专项及4组实际Electron桌面验收通过；日志和截图保留。最终完整聚合以current-verification.json指向的单轮结果为准，不拼接尝试结果冒充一次通过。
- 最终交接辅助检查首次拒绝kickoff脚本的已知lint修复：该脚本由T061在自己取快照前新建，并非用户原文件；登记此精确路径及原因后继续。随后发现pnpm12锁为两个YAML文档，单文档解析器拒绝；改用parseAllDocuments，逐文档核对原packages/snapshots和规范化importers，比较断言保持。最终handoff全部通过，未修改应用源码或放宽外部依赖比较。
- 最终冻结轮10/10本地阶段退出0，99/99测试通过，源码冻结和前序证据守卫通过。strict-external因继承外验未完成在脚本中设置退出2；工具层观察外层退出1，整体非零。没有把该严格命令描述为完整验收成功。
