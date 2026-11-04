# 2026-10-28 非 Apple 验收与发布记录

范围 **windows-web-android-v1/1.0.0**；产品源码版本 **0.1.0**。工作区没有Git元数据，未重建或reset。用户确认暂无新增正式发布/签名/登录/Git配置，暂不能操作原生更新对话框，继续独立验收。

当前 **未发布**：publication=not_run，releaseReady=false。没有正式下载或服务地址，也没有实际生产部署、正式分发或发布后成功声明。

107个检查：86 passed、1 failed、20 not_run；61组UI中61通过。196个纳入验收子项中0通过、196未闭合；81个Apple子项单列暂停，不算通过、不计本次阻塞。检查数和验收子项数是不同口径。

## 实际完成

复用仍有效的产品构建、类型及模型协议证据，重跑过期UI与真实模型消费者；补齐三协议Agent、记忆提取、多Agent七场景、三节点工作流、前后端生成、接口模型、五来源导入/skill、Android核心及模型生成产物原生恢复。各结果以最终审计逐项状态为准，不把部分成功合并成整体验收。

修复五个验收文件：记忆UI等待工作台就绪；Flutter Android UI只执行当前Android策略并保留原双平台夹具；Debug等待新的持久版本及同请求Provider记录；Git冲突整串作业状态等待与真实操作规模匹配；Windows性能测试定位当前Web/Android设计器。产品源码未改变，断言/安全门禁未关闭。原始失败、两轮因验收输入变更而停止的工程日志均保留。

## 当前检查证据

- engineering.lint：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T04-26-30-612Z-engineering.lint/receipt.json)
- engineering.typecheck：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-27T13-19-39-596Z-engineering.typecheck/receipt.json)
- engineering.build：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-27T13-20-39-259Z-engineering.build/receipt.json)
- engineering.test：not_run
- scope.policy：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T03-34-42-971Z-scope.policy/receipt.json)
- android.native：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T04-35-02-541Z-android.native/receipt.json)
- implementation.android：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T04-06-06-537Z-implementation.android/receipt.json)
- refactor.android：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T04-57-42-954Z-refactor.android/receipt.json)
- api.android：not_run
- windows.reliability：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T04-35-08-127Z-windows.reliability/receipt.json)
- windows.desktop：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T04-22-38-597Z-windows.desktop/receipt.json)
- windows.performance：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T04-35-11-215Z-windows.performance/receipt.json)
- operations.local：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T04-35-57-530Z-operations.local/receipt.json)
- engineering.clean：not_run

## 尚未闭合

- engineering.test：not_run；Source changed since this check; rerun required。
- auth.mail：not_run；No current scoped evidence。SMTP TLS/发件身份配置、真实测试收件身份、可访问邮件门户
- auth.google：not_run；No current scoped evidence。Google 应用与精确 HTTPS redirect、安全凭据、用户完成授权
- auth.github：not_run；No current scoped evidence。GitHub 应用与精确 HTTPS redirect、安全凭据、用户完成授权
- auth.wechat：not_run；No current scoped evidence。微信网站应用和备案回调域、安全凭据、用户扫码
- debug.model：failed；External report is incomplete。
- git.remote：not_run；No current scoped evidence。明确授权的 Git 测试仓库与系统凭据辅助器、模型配置
- api.android：not_run；Source changed since this check; rerun required。真实接口修改产物及当前原生验收
- billing.reconciliation：not_run；No current scoped evidence。授权供应商请求/用量对账入口及测试金额范围
- windows.installed：not_run；No current scoped evidence。对应原生安装环境与当前包验收记录
- windows.clean：not_run；No current scoped evidence。对应原生安装环境与当前包验收记录
- windows.signing：not_run；No current scoped evidence。现有签名材料或私有签名服务及权限
- windows.fault：not_run；No current scoped evidence。对应原生安装环境与当前包验收记录
- operations.production：not_run；No current scoped evidence。已有授权部署主机、域名/TLS、服务账户、独立数据库与密钥配置
- operations.recovery：not_run；No current scoped evidence。授权灾备目标、备份保管位置和恢复验收条件
- distribution.published：not_run；No current scoped evidence。明确授权的实际发布渠道和访问权限；所有当前必验项先通过
- joint.web.generated：not_run；No current scoped evidence。真实模型配置及本版本Windows客户端；Android使用原生模拟器/设备
- joint.web.imported：not_run；No current scoped evidence。真实模型配置及本版本Windows客户端；Android使用原生模拟器/设备
- joint.android.generated：not_run；No current scoped evidence。真实模型配置及本版本Windows客户端；Android使用原生模拟器/设备
- joint.android.imported：not_run；No current scoped evidence。真实模型配置及本版本Windows客户端；Android使用原生模拟器/设备
- engineering.clean：not_run；Source changed since this check; rerun required。

缺少的发布输入仍为：已授权生产主机/独立库、域名/TLS/部署账户、正式下载更新渠道及上传权限、Windows签名流程、SMTP/真实收件身份、Google/GitHub/微信应用及精确HTTPS回调、安全凭据位置、授权Git测试远端、供应商权威核账及所需异机/故障验收环境。凭据只通过安全配置，不写入聊天/源码/公开包。本轮不重复索取Apple环境。

## 内部制品

两包均为 unsigned-internal，源码/编译清单与当前构建一致，公开载荷检查passed；本轮重新核对安装器实际字节和更新清单。0.1.1仅为升级演练版本，不是已发布的新功能版本。

| 版本 | 字节 | SHA-256 | 本地制品 |
| --- | ---: | --- | --- |
| 0.1.0 | 168701645 | `7e8f221398248e8d94c06bfe99958083c73de1bcb9e6e4c105468ad39b187e71` | [安装器](../../artifacts/releases/0.1.0-2026-10-27T14-18-02-004Z/EveryoneCode-0.1.0-setup.exe) |
| 0.1.1 | 168701640 | `38687ca52a58958021092e56cd7a53e281440350e8f97195328ee624b49cf528` | [安装器](../../artifacts/releases/0.1.1-2026-10-27T14-29-28-737Z/EveryoneCode-0.1.1-setup.exe) |

当前0.1.0原测试安装已刷新，1112文件逐项一致，原项目/记忆/快照和私有备份保留；真实选择器定位失败、等待超时且未派发更新。未完成升级/失败回退/卸载/签名/干净机，不能据静默安装或本地包声称已发布。

回滚须先正常关闭客户端，保留源码、SQLite/历史/未知请求和匹配私有备份，使用兼容0.1.0安装器及对应数据副本；不覆盖活跃库、不手改版本、不重放unknown。完整原生回退本轮仍未验，操作细节见[Windows运维](../operations/windows-client.md)。

## Apple 暂停

iOS、macOS/Xcode Runner、Apple设备/预览/运行/构建/签名与对应验收继续暂停。现有源码/契约/资料/导出保留；恢复须用户明确恢复范围且授权环境就绪，不将本轮结果追溯改为原三端passed。

171需求、21个AC、4组NFR及逐项证据映射见[完整审计](../../artifacts/evidence/current/continuation-20261028-model/final-audit.json)。T045严格聚合 failed，T066 failed，均按当前范围执行；未验/失败继续阻止发布。
