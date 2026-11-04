# 环境输入与交付清单（T065）

日期：2026-10-26，Asia/Shanghai。交付为内部可验证实现；生产部署/域名/资源未创建，未公开分发。首发支持仍为 Windows 11 x64 客户端开发 React Web、Flutter Android/iOS，三端同期验收。[任务报告](../coding/reports/T065.md)记录本轮实际验证；[部署入口](../operations/README.md)和[恢复步骤](../operations/recovery.md)可交接给环境负责人执行。

## 可交付配置包

只交付版本化源码与锁文件、编译制品、`tooling/deploy/` 内的无密钥 profile/env模板、systemd/launchd/代理模板、操作手册、任务验证报告和已脱敏截图。编译/检查命令与摘要由每轮 `artifacts/evidence/T065/runs/<时间>/verification.json` 记录。模板中 `.invalid` 是待替换域名，不是真实服务；空字段不是已配置。

禁止把仓库 `.env`、填好值的环境文件、数据库 dump、userData/私有升级副本、Runner资料根、Keychain/证书、供应商token、真实OAuth回调code/state、邮件链接或本地收件箱放入交付包。私有灾备与公开完整项目导出属于不同资料；后者使用 T043 的过滤/一致性契约，不能据“配置模板无密钥”宣称任意目录都安全。

## 环境负责人的最少输入

“负责人”是职责角色，未指定人员不捏造姓名或声称已授权资源。输入只经私有环境注入/安全保管渠道提供，不写回此清单。

| 输入/责任角色 | 最少输入与核对动作 | 当前演练边界 |
| --- | --- | --- |
| 平台/数据库运维 | 已授权主机、系统用户、测试/生产独立库和最低权限角色、PG18.6工具、CA、磁盘/备份保管位置、保留期、RPO/RTO | 本机全新原生PG与一致备份恢复实测；生产、异机、介质与灾难切换 not_run |
| 域名/TLS负责人 | 门户/API/Runner域名、证书链、续期方式、反向代理、网络访问策略；核对回调域与HTTPS | loopback实际HTTP/流式代理；Nginx/TLS/systemd安装 not_run |
| Apple构建负责人 | 认证macOS/Xcode/Flutter环境、专属开发账户、Runner HTTPS origin/token、设备/模拟器、签名Keychain及授权源码 | T029/T030真实Apple、launchd、设备、构建、签名和故障待验，不能用协议样本替代 |
| Windows发布负责人 | 代码签名证书与私有签名流程、干净Windows/第二台设备、升级路径及备份恢复位置 | T044已有内部包/独立本机升级恢复证据；最终安装的注册/原路径启动仍有失败，未解决；正式签名、干净/跨机及物理断电待验 |
| 邮件负责人 | SMTP TLS主机/凭据/发件身份、同源邮件门户URL、32字节邮件加密key、真实测试收件身份 | T008/T011真实投递/恢复链路待验；本地收件不计通过 |
| OAuth/微信应用负责人 | Google/GitHub应用ID/secret和精确redirect；微信网站应用/AppSecret、备案回调域、embedded href与真实测试身份 | T009/T010/T011公网HTTPS和真实授权/绑定待验；已有契约通过不消除外验 |
| 模型/计费负责人 | 授权测试渠道/模型、能力、价格来源/币种/生效版本、测试资金范围、网关加密key、供应商权威请求/用量核对入口 | T055两个真实渠道既有成功保持原范围；其他协议/缓存/工具专项和旧unknown、供应商现金核账仍待验 |
| 财务/支付产品负责人 | 支付渠道、充值/退款/币种/发票策略及对应验收授权 | 仅已有审计人工入账/调整；未接自动支付，不冒充付款成功 |
| 工具迁移/技能负责人 | 五来源目标版本、授权脱敏样本、真实受控调用配置、来源版本限制 | T064五来源真实模型调用待验；WorkBuddy等未知写入器版本和Harness Session v4边界保留 |
| Git/协同负责人 | 授权私库与系统凭据辅助器、真实AI提交/合并验收配置 | T041/T042/T050/T051外部认证、AI并发/合并和相关未知结果待验 |

## 验证与发布门禁

T065复用的直接前置：T029、T044、T057、T064为 implemented/contractReady=true，T054、T055、T056为done。实现/契约可用允许继续普通任务；本任务完整继承这些报告及其依赖链仍未通过的外验，包括真实模型并发、旧unknown费用/失败、登录、Apple、Git、Windows、云CI、部署灾备/支付与工具兼容调用。旧报告的历史工具缺失不否定后来Android/Flutter、本机PostgreSQL和实际模型通过的已有事实；后来的成功也不回填旧失败。

执行 `pnpm verify:task -- T065` 后，已运行阶段保留passed/failed，未运行阶段写not_run；`--strict-external`在外验未清零时退出2。本地配置/HTTP/浏览器/备份恢复通过不标生产部署通过。T045必须等T000～T044全done；T066必须等T000～T065全done，implemented/skipped/blocked均不充当done。此任务不会修改其他任务状态，不实现T045/T066聚合器或绕过其门槛，`releaseReady=false`。
