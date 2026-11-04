# 2026-10-27 最终范围验收与发布记录

范围：`windows-web-android-v1` / 1.0.0；产品源码版本：0.1.0；Asia/Shanghai。工作区无 Git 元数据，本轮未 reset、覆盖或重建用户成果。

## 当前证据

- 范围门禁修复：`artifacts/evidence/current/scope-audit-20261027/validation-repair.json`；4 个反例在修复前失败，修复后 22/22 通过；Apple 暂停项独立计数。
- 最终工程检查：lint、typecheck、build 通过；最终 `engineering.test` 653/653 通过，收据为 `artifacts/evidence/windows-web-android-v1/runs/2026-10-27T13-23-03-852Z-engineering.test/receipt.json`。
- OAuth/Gateway：OAuth 9/9、Gateway 11/11；T065 本地 PostgreSQL/备份恢复/运维 7/7；T048 API model 与 Android 原生 5 场景通过；T024 SDK/AOT 负例 5/5；memory extraction 7 类真实轮通过；五来源导入全部通过。
- Windows 内部制品：0.1.0 安装包 [EveryoneCode-0.1.0-setup.exe](../../artifacts/releases/0.1.0-2026-10-27T14-18-02-004Z/EveryoneCode-0.1.0-setup.exe)，SHA-256 `7e8f221398248e8d94c06bfe99958083c73de1bcb9e6e4c105468ad39b187e71`，168,701,645 bytes，`unsigned-internal`。
- 0.1.0 `public-payload-check.json` 结果 passed，包内 1,112 文件；未发现 `.env`、私钥、数据库或用户资料；安装器哈希与 `update.json` 一致。
- 0.1.1 内部升级演练包 [EveryoneCode-0.1.1-setup.exe](../../artifacts/releases/0.1.1-2026-10-27T14-29-28-737Z/EveryoneCode-0.1.1-setup.exe)，SHA-256 `38687ca52a58958021092e56cd7a53e281440350e8f97195328ee624b49cf528`，用于后续安装升级验证。

## 门禁与未完成项

最终 `node tooling/verify-release.mjs full` 记录于 `artifacts/evidence/windows-web-android-v1/gates/2026-10-27T14-36-52-564Z-full/verification.json`：1 个纳入验收聚合通过、195 个当前纳入检查仍为 `not_run`，`releaseReady=false`；暂停的 81 个 Apple 子项未计入阻塞。严格门禁保持有效，没有硬编码放行或把失败改为通过。

T044 安装版已用原测试资料正常启动，运行中的安装器拒绝和无关父进程拒绝通过；真实文件选择器阶段多轮失去可操作窗口并超时，未确认清单、未派发更新，未完成升级/回退/卸载。现有安装注册与资料保持不变。正式签名、干净 Windows/第二台机器、跨机恢复和物理故障仍未验。

真实邮件 SMTP、Google/GitHub/微信公网 OAuth、授权远端 Git、供应商权威账单/支付、Android 物理设备与生产签名、四项同项目 Web/Android joint 场景、生产主机/TLS/域名/部署、真实下载渠道和发布后健康检查缺少必要目标或凭据，保持 `not_run`；本地测试和协议夹具不替代这些结果。Chat/部分 Agent/skill 真实上游调用的错误、超时和未知请求均保留，未盲目重放。

## 发布结论

本轮没有正式上传、分发、部署或可验证下载地址；没有签名材料、正式渠道、域名或生产主机权限。0.1.0 和 0.1.1 都是内部未签名制品，不能写“已发布”。当前发布状态为 **未发布**，回滚方法是保留旧安装目录与用户资料，使用对应版本安装器和匹配备份；未知远程结果与账单不自动重试或归零。

## Apple 恢复

iOS、macOS/Xcode、Runner、Apple 设备、签名、远程构建和 Apple 专属验收继续暂停。恢复需要用户明确新的范围决定及已授权 Apple 环境；恢复时建立新的范围版本并重新执行原 Apple 子项，不追溯修改本轮结果。
