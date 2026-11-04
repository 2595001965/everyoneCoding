# T042 验证过程记录

- 开工基线：非 Git 工作区；baseline.json 保存 6107 个文件 SHA256 和已有源码副本，依赖图候选 T007/T016/T024/T029/T042。
- 初次类型检查发现 readonly 草案状态、错误码和模块导出不匹配，修正消费者和类型后通过；原日志 typecheck-initial.log、typecheck-second.log 保留。
- 初次单独 Git 冲突专项在 Windows 受控进程启动开销下触发 240 秒测试时限（git-conflicts-initial.log），终止剩余测试，没有将该次执行算 passed。
- 聚合前两步先通过，在收尾取消/AI 输入/真实崩溃故障点检查修正前主动中断，保存 aggregate-before-final-edits.log；未声称完成该轮聚合。
- 实际文本冲突已通过 ChangeSet/真实构建，但多次独立 Git 读取耗时明显。将 HEAD/MERGE_HEAD/stage 与原始 blob 放进一个只读 Runtime helper，二次核对索引；停止旧聚合并保存 aggregate-before-batched-snapshot.log。
- 已有 136 项标准测试的真实历史耗时约 808 秒，加上本次恢复/冲突验证会超过原 1200 秒聚合 watchdog。测试 harness 总时限增至 2400 秒，专项为 600 秒；Git 本地命令、AI、项目验证的产品时限和全部验收断言保持。保存 aggregate-before-watchdog-adjustment.log，并从 lint 开始完整重跑。
- UI 用例在取消草案后明确重新读取原冲突、填写新草案再计划/应用，符合实际页面生命周期；没有删除取消、构建、原文件/index 或重启断言。

最后结果以 verification.json、test.log、git-conflicts-tests.json 和 git-conflicts-smoke.json 为准。中断的聚合与类型失败均不作为验收成功来源。

- 完整标准回归实际退出 1：146 项中 145 passed、1 failed、0 skipped/cancelled。失败是 worktree 样本初始化的原生 `git add --all` 在 15000ms 时 ETIMEDOUT；当时尚未进入产品隔离操作。isolation-diagnostic.log 独立复测通过。样本原生命令时限随后与产品 Git 本地时限对齐为 30000ms，fixture-timeout-retest.log 再次实际通过；验收断言未变。
- 收尾补齐 HEAD 不变时工作区/索引变化的资料刷新，已确认源码报告的元数据/锚点及去重更新。final-lint/typecheck/build 通过，final-targeted.log 在最终代码上 8/8、0 skipped/cancelled；其中两处真实 exit73 中断、确认资料与工作区变化均验证。原标准运行是收尾修改前版本，未将其改称最终版本完整标准重跑。
- final-vite.log 实际调用固定 Vite CLI，在文本与删除/修改冲突结果上生成真实 HTML/JavaScript 制品，哈希位于 final-vite/git-conflicts-vite.json；原 Node 样本只证明执行/语法/结果检查，这次制品证据单独保留。
- final-ui/git-conflicts-smoke.json 5/5，截图来自真实 Electron。已经打开检查三方与解决结果截图；长区域截图受工作台滚动容器裁切，未编辑或拼合像素。
- projects-smoke 原前置界面回归在真实本地前后端 HTTP 请求时遇到 ECONNRESET，原日志/截图与 JSON 保存在 projects-regression、projects-smoke-attempt1.log、final-regressions-attempt1.json；同样的断言在 projects-regression-retest 独立复测，结果另记。最终回归保留原失败来源，不覆盖前序 T006 证据。
