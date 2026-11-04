# T006 失败记录

1. 第一次 `pnpm test`：38 项中 36 passed、2 failed、0 skipped。实际远程环境缺失和端口占用均拒绝执行，但 `toContractError` 的通用 message 遮住具体原因，断言 `/remote_macos/` 与 `/端口/` 失败。修复项目服务的安全校验错误投影与端口错误分类，保持断言。成功子项和隔离目录见 attempt-1-projects-tests.json。首次类型检查也修复了 schema 推导 readonly 与 optional 的编译错误，未删除字段或放宽 schema。

2. 首次标准聚合：lint/typecheck passed，38 项测试中 37 passed、1 failed、0 skipped。前端实际运行后 exit17，组合先显示三次健康失败，断言 `/退出码 17/` 失败。保存 attempt-2-test.log、attempt-2-verification.json 和 attempt-2-projects-tests.json。隔离数据库保留了真实运行组与作业：该前端被取消前最后资源采样停止，终端结果被延迟；未把它写成 passed。补齐可信 helper 终止包 + 实际 helper exit 的结果确认，仍拒绝无验证的结果并回归 T004 全部测试。Node 官方文档说明 exit 不要求所有 stdio 已关闭；不据此声称已确定所有 Windows 句柄共享的根因。

后续失败日志/截图仍独立保留；最终验收以 verification.json、projects-tests.json 与 projects-smoke.json 为准。

3. 增加 helper exit 路径后同一断言仍失败，37/38；保留 attempt-3-*。随后直接执行原生 helper 并记录 stdout/exit/close：native-exit-diagnostic.json 显示 `X|17` 比 helper exit 早约 2.3 秒，exit/close 时间一致，推翻仅凭先前现象归因 stdio 的推断。恢复原先的严格 close+终止包核验，增加待核验进度与组合清理窗口等待；原七项项目测试随后 7/7 passed，未改动 `/退出码 17/` 或进程清理断言。

4. 补充 configured Runner 分类时，将变量名改为工程基线的 MACOS_RUNNER_URL，但改动发生在当轮编译之后。针对最终源码的专项检查实际得到 missing，而非要求的 unverified，8 项中 7 passed、1 failed；保存 attempt-4-stale-build-projects-tests.log/json。核对 dist 仍读取旧 EVERYONECODE_MACOS_RUNNER_URL。此前十步聚合虽退出 0，却对应旧编译产物，单独保存 attempt-4-before-freeze-verification.json/test.log，不能作为最终交付证据。冻结代码后重新执行完整标准构建与十步验收，保留 configured != verified 及不暴露 Runner URL 的断言。

5. 最终源码首次重跑的 39 项测试与构建通过，但 projects-smoke 在停止正常组合、保存第二组配置后的计划标题等待超时。保留 attempt-5-projects-smoke.log/json、attempt-5-verification.json 和 attempt-5-projects-failure.png。隔离数据库确认新配置已保存、两旧作业 cancelled；稍后同配置准备成功。该次错误区域在截图视口上方，缺少当时的完整文本，无法据此确定端口或其他底层根因。补齐失败时整段 panel 文本采集；独立原七项桌面检查全部通过。界面错误出现时滚动到可见位置，并补齐配置输入样式，避免失败信息藏在上方、JSON 编辑框过窄；不自动重试被拒计划、不删断言。最终完整重跑仍作为交付依据；若再次发生，按保存的完整错误继续定位。

6. 十步聚合退出 0 后，handoff 因找不到 workbench-regression/workbench-smoke.json 失败。核对 T005 原工作台脚本，evidence 被硬编码成 T005；T006 回归时覆盖该目录九张 PNG 和一份 JSON。原字节无备份，不能声称已恢复；T005 原报告/索引/其他证据仍保留，事件记录也放在 T005 目录作可见标识。将当前结果复制归档到 T006/workbench-before-output-fix，记录路径/哈希及 originalBytesRecovered=false；脚本改为读取统一 EVERYONECODE_EVIDENCE_DIR，按原全部断言另跑工作台到 T006 专属目录并重跑 lint。这是证据输出修复，不替换产品验收或伪造旧证据；最终交接明确披露该事件。
