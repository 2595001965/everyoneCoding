# OpenCode 导入适配器 v1（T059）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

入口：选择项目 →「项目控制台」→「外部会话与 skill 导入」→「读取导入记录」→ 资料来源选择 **OpenCode 1.18.32**。手动选择导出文件、项目根、已知skill根或一个SKILL.md；预览后可部分导入、选择重复策略、查看原始副本和撤销批次。

## 版本依据与真实样本

适配本机实际CLI **1.18.32**，固定官方 `v1.18.32` / `545f51d26cc39a907d2867492d498d9607ea5fa4`。执行时npm/GitHub最新版1.19.3，本次没有升级或推断兼容。

- [官方导出说明](https://opencode.ai/docs/cli/#export)、[目标导出实现](https://github.com/anomalyco/opencode/blob/545f51d26cc39a907d2867492d498d9607ea5fa4/packages/opencode/src/cli/cmd/export.ts)：导出为 `{info,messages:[{info,parts}]}`。
- [目标消息结构](https://github.com/anomalyco/opencode/blob/545f51d26cc39a907d2867492d498d9607ea5fa4/packages/schema/src/v1/session.ts)、[会话结构](https://github.com/anomalyco/opencode/blob/545f51d26cc39a907d2867492d498d9607ea5fa4/packages/opencode/src/session/session.ts)：`info.version` 是创建会话时的安装版本，**不是独立的导出格式/导出程序版本**。只接受1.18.32和核对后的结构；缺失/其他/未来版本拒绝。不能证明同创建版本的任意未来CLI导出兼容，未知字段保留并提示边界。
- [目标 CLI skill 实现](https://github.com/anomalyco/opencode/blob/545f51d26cc39a907d2867492d498d9607ea5fa4/packages/opencode/src/skill/index.ts)、[当前官方skill文档](https://opencode.ai/docs/skills/)：网站与目标CLI存在差异，生产适配以已验证目标为准。**仅声明目录型SKILL.md**，扁平Markdown未验证。skill没有工具版本，sourceVersion=`skill-unversioned`，显示降级/待检查，不编造版本。

`tooling/capture-opencode.mjs` 在全新TEMP中设置XDG数据/配置/缓存/状态目录，关闭外部skill发现、默认插件、模型目录刷新和自动更新。真实启动loopback OpenCode，创建会话，经用户shell接口执行固定 `echo T059-REAL-LOCAL-TOOL`，随后官方export；debug skill断言只发现隔离样本/内置skill，仅保存选定skill调试结果。无模型凭据或外部模型完成：这证明真实CLI格式和真实用户工具事件，不证明LLM能力。

脱敏样本在 `tests/fixtures/importers/opencode/`；provenance记录原始/脱敏摘要、版本、提交和收据。仅改隔离目录路径（含相对info.path），角色/ID/时间/参数/输出/顺序/原用量保持。未来/损坏测试是显式构造的异常，不算真实版本样本。

## 发现、作用域和资源

单选接受任意命名的官方JSON。目录只发现顶层 `session*.json`、`ses_*.json`、`*.opencode.json`；其他命名使用单选。数据库/auth.json/配置不作为会话来源。无法读取本地资料时提供：`opencode export <sessionID> > session.opencode.json`，导入器不执行此命令、不修改原数据库。

仅在选定根内发现 `.opencode/skill(s)`、`.claude/skills`、`.agents/skills`、`.config/opencode/skill(s)`、直接skill(s)或自定义根下包含SKILL.md的子目录；也能选择单个skill目录。个人/项目作用域由下拉框明确选择。不扩大到父目录、全局根、配置声明的其他路径/URL；这些来源需用户另选副本。

配套普通文件保留字节/base64/SHA256；Markdown本地链接也进入资源清单，缺文件显示missing，链接/越界/敏感路径拒绝或逐项报告。资源相对skill自身目录保存，因此同一文件的单选/项目扫描摘要一致。不下载远程资源，不加载/执行脚本、不安装依赖。会话附件仅保留原URL/元数据并报告尚未复制，不追踪原绝对路径。

严格解析固定 `yaml@2.9.1`，拒绝重复键、别名展开、坏编码。保留完整原Markdown/frontmatter、正文、资源、作用域及兼容环境文本；声明禁止模型调用时保守保留。工具/插件权限没有可靠映射时保留原文并提示待核对；`tools=[]` 不证明无工具依赖。原配置覆盖/deny规则未导入，全部skill始终 `enabled=false / compatibility=pending-check`，T064负责兼容检查和真实启用调用。

继承T058容量：发现2000项/8层、50来源/预览项、每文件512KiB/合计2MiB、每项30资源/合计64KiB、1000条投影消息。超限拒绝/报告，不静默截断后宣称完整。

## 会话、去重和恢复

按导出messages/parts数组顺序投影，不重建原流式事件时间线。保留用户/助手文本、system覆写和已保存推理/文件/步骤等事件。完成/错误tool展开同callID的call/result，保留input、状态和原part；pending/running只产生调用并标记未完成。未知角色/工具状态拒绝，未知part为unknown并告警。验证消息/part归属和唯一ID，防止串入其他会话。

时间使用原Unix毫秒，缺失保持未知。唯一渠道/模型组合可投影顶层；多模型逐消息信息在完整raw保留，不猜顶层单一模型。历史tokens/cost逐助手消息保留，不与step-finish重复求和，不写当前usage/ledger或扣余额。shell样本记录的0是真实原字段，缺失字段不补0；未保存推理不生成。

会话身份：适配器+原projectID+原sessionID。skill无原ID，使用明确作用域+真实SKILL.md规范路径摘要；同名不同目录/个人项目不覆盖。**同一路径的单选/目录扫描和JSON键序变化去重，另一个拷贝路径的skill视为不同来源**，不按名字猜同一对象。摘要包含规范化raw、资料及资源。路径搬迁需人工比较/撤销。

复用T058冻结副本、SQLite原子batch/CAS/历史、跳过/覆盖/并存、提交幂等、搜索/新任务历史参考、报告/撤销。撤销遇后续修改整批拒绝，保留历史核对，不清库或修改源文件。IPC命令/公共实体不变；scan增加可选skillScope，旧调用兼容；适配器list支持异步受控reader和可选resourceBase，交换适配器不变。消费者为worker/main/preload/renderer、框架/上下文/导出恢复及测试。

## 验证及继承项

`pnpm verify:task -- T059`运行静态/类型/构建、真实CLI隔离采集、适配器和T058/存储/上下文/Agent/恢复契约、真实Electron专用/导入/安全消费者。`--strict-external`在本地通过但继承外验incomplete时退出2。

继承T058的Provider完整外验/真实失败及未知费用、Apple原生链路、OAuth/邮件/微信、Git私库/AI合并、Android物理设备/插件签名、Windows安装更新/签名/云CI、其他四个工具/T064、部署恢复/支付和旧证据缺口。既有Flutter/本机Android/PostgreSQL/T055通过证据保留原范围。资料导入不替代三端生成/联调/发布；T045/T066仍全部前置done。
