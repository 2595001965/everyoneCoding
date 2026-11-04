
## 2026-10-27 单任务续作：完整重命名差异与取消暂存

日期按Asia/Shanghai；源码版本0.1.0，沿用现有机器清单windows-web-android-v1/1.0.0的T041检查入口。本任务无Apple专属执行；本轮不修改原三端首发要求或将未验项写成通过。

本轮只续作 **T041**。读取现有规范、PRD、工程基线、ADR、任务依赖、67份报告的当前记录并核对实际实现；[报告审计](../../../artifacts/evidence/T041/continuation-2026-10-27-renames/reports-audit.json)保留原报告哈希和当前候选。直接前置 T004/T005/T006 均为 done，源码租约、受控 JobRunner、SQLite、IPC 和 renderer 消费链已核对并在本轮真实运行。选择依据是代码中的实际缺口：重命名差异只查询新路径，取消暂存也只恢复新路径，可能遗留原路径的已暂存删除；没有按任务编号推断顺序。

目录仍无 Git 元数据、无适用 AGENTS.md；没有初始化本工作区、覆盖用户项目或开展其他任务。开工副本见 [kickoff.json](../../../artifacts/evidence/T041/continuation-2026-10-27-renames/kickoff.json)。本轮不改三端要求、范围清单或依赖图；T045/T066 未满足全部前置 done，分别仍有20/35个非 done 前置，[只读核对](../../../artifacts/evidence/T041/continuation-2026-10-27-renames/prerequisite-gates.json)后未选择或运行这两项。

### 实际交付

- Git 差异同时查询重命名的原路径与新路径，显式启用重命名识别，完整显示 rename from/to；中文、空格、方括号仍按字面路径处理。
- 取消暂存重命名以单条 restore 命令包含新旧路径，计划中可见；保留工作区字节、无关文件的暂存，以及原有基线、单次计划和过期拒绝。复制源不参与重命名配对。未跟踪文件的暂存区返回空，不再将工作区内容显示为暂存内容。
- 界面入口仍为“项目控制台绑定源码根目录 → Git”。差异面板新增文件/工作区或暂存区标题；刷新、其他操作成功或失败后清除旧差异，提交说明草稿保留。既有取消、错误、日志、贮藏、重启及 IPC 隔离继续使用原实现。
- 更新架构说明，新增真实 Git 重命名回归，并扩展原生 Electron 验收；共享协议、依赖版本、数据库和生产调用方接口均未变。可审阅[实现补丁](../../../artifacts/evidence/T041/continuation-2026-10-27-renames/implementation.patch)。

### 实际验证

环境为 Windows x64、Node24.21.0、pnpm12.6.0、Git2.55.0.windows.3、既有 Electron44.7.0。所有仓库、数据库和 Electron userData 均在独立 artifacts/runtime 目录；系统目录选择器由测试返回隔离目录，未声称人工 OS 对话框验收。Git、IPC、文件、数据库及界面实际执行。

| 验收 | 本轮结果与证据 |
| --- | --- |
| 临时本地远端分支提交、推拉，中文/空格路径 | **passed**；最终[Git服务回归](../../../artifacts/evidence/T041/continuation-2026-10-27-renames/final-git-tests.log)原生 exit0，11/11通过，0 failed/cancelled/skipped；包含实际克隆、对端提交、拉取后文件/HEAD一致 |
| 未提交内容与凭据保护 | **passed**；重命名配对取消暂存保留未暂存字节与无关暂存，过期计划拒绝；贮藏/恢复、取消、非快进拒绝和冲突保留、跨身份锁、日志脱敏通过。另运行[导出消费者专项](../../../artifacts/evidence/T041/continuation-2026-10-27-renames/export-credentials-test.log)，2/2通过，核对仓库配置/凭据排除与历史凭据拒绝；没有实现或更改T043 |
| 全部差异、作用范围、界面与失败恢复 | **passed**；最终[Electron结果](../../../artifacts/evidence/windows-web-android-v1/runs/2026-10-27T06-20-15-856Z-T041.ui/git-smoke.json)7/7组通过，原生命令 exit0；覆盖新增重命名、区域/刷新/草稿、计划路径，以及原有分支推送、贮藏、历史、过期计划、未保存资料阻止入口、身份/来源隔离、重启和真实IPC失联 |
| 静态、类型与构建 | 全工作区 lint/typecheck/build 命令实际 exit0；最终构建见[final-build.log](../../../artifacts/evidence/T041/continuation-2026-10-27-renames/final-build.log)，lint见[final-lint.log](../../../artifacts/evidence/T041/continuation-2026-10-27-renames/final-lint.log)、类型见[typecheck.log](../../../artifacts/evidence/T041/continuation-2026-10-27-renames/typecheck.log)。最后只更新旧UI断言，并定向eslint exit0；未重跑整个工程test，不将定向检查冒充全量工程通过 |

已实际查看最终[完整重命名差异](../../../artifacts/evidence/windows-web-android-v1/runs/2026-10-27T06-20-15-856Z-T041.ui/git-rename-complete-diff.png)、[配对取消暂存计划](../../../artifacts/evidence/windows-web-android-v1/runs/2026-10-27T06-20-15-856Z-T041.ui/git-rename-unstage-plan.png)及[未保存资料阻止入口](../../../artifacts/evidence/windows-web-android-v1/runs/2026-10-27T06-20-15-856Z-T041.ui/git-unsaved-data.png)。最终UI[收据](../../../artifacts/evidence/windows-web-android-v1/runs/2026-10-27T06-20-15-856Z-T041.ui/receipt.json)绑定本轮源码与截图/结果哈希。

### 失败记录与证据边界

修复前真实回归[exit1](../../../artifacts/evidence/T041/continuation-2026-10-27-renames/before-regression.log)显示重命名被误当作新增文件。初轮交错运行加载了旧编译模块，新增区域断言失败；另有一次监督器未返回已验证结果，原因未确定。该探索轮[原日志](../../../artifacts/evidence/T041/continuation-2026-10-27-renames/git-tests.log)与[仅中断本轮测试进程树的记录](../../../artifacts/evidence/T041/continuation-2026-10-27-renames/exploration-interruption.json)保留；冻结后独立专项及最终11/11串行回归均通过，没有修改产品超时、重放未知远端操作或宣称该监督器问题已修复。

首轮UI[真实失败收据](../../../artifacts/evidence/windows-web-android-v1/runs/2026-10-27T06-08-49-181Z-T041.ui/receipt.json)保留：旧断言期待进入Git后再显示未保存资料提示，实际现有工作台已在切换前阻止。更新用例核对仍停留原面板、草稿/HEAD/源码字节保持、保存后恢复Git操作；没有放开产品保护。之后完整UI重新执行7/7通过。源码/编译产物核对证明这一轮只修改验收脚本，生产实现未漂移，见[最终UI冻结记录](../../../artifacts/evidence/T041/continuation-2026-10-27-renames/ui-final-frozen.json)。初次编译制品清单因传入dist根而为空，后续用正确包根记录43份制品并前后比对；不把空清单当作早期制品证明。

### 状态、继承外验与恢复

`node tooling/verify-task.mjs T041 --check=T041.ui --strict-external` 最终 **exit2**：[T041.ui passed/exit0；任务聚合 not_run/releaseReady=false](../../../artifacts/evidence/windows-web-android-v1/gates/2026-10-27T06-28-11-540Z-T041/verification.json)。共享engineering四项当前范围收据仍需闭合（直接命令通过不自动回填收据），git.remote没有有效的真实认证远端/凭据辅助器/AI建议全场景证据。scope.policy当前收据passed。本轮未调用真实Git AI或远端认证；本地HTTP夹具不计真实模型验收。

状态继续 **implemented / contractReady=true**，只更新T041报告及本任务currentScope审计/欠项，其他66个任务和顶层元数据保持。继承T004/T005/T006原报告中尚未通过的外验，包含真实登录、认证远端/模型、iOS/macOS/签名、Windows可靠性/分发、正式部署恢复及异机复现等；已有后续Android、Provider或数据库通过事实保留原适用范围，不按旧报告“缺环境”描述重置，也不将其扩大成三端或全发布通过。本轮没有发布、收费资源或外部写入。

恢复时先保留用户源码、Git索引/贮藏、数据库及日志；只按开工副本逐文件合并回退本轮Git/UI改动，保留后续用户修改。运行失败先读状态与持久作业，远端未知不自动重试；说明草稿仍可编辑。最终[交接核对](../../../artifacts/evidence/T041/continuation-2026-10-27-renames/handoff.json)记录源码/制品、报告前缀保护和其他任务保持情况。
