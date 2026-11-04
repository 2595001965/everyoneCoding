# T013 验证来源与修复记录

- 初次局部编译发现 schema 推导的只读类型不能用作可变记录，第一轮 Mutable 又展开了带品牌的 string。改为保留原始 StableId/原语类型，只使记录容器可变；原领域身份没有改变。初次局部 lint 的 unused import 也已删除。这些诊断出现在本轮工具输出，未伪造保存为原生命令日志；后续类型/静态结果均有实际日志。
- OpenAI UI 第一次已通过两类端点、工具往返、去重、失败和取消，恢复断言失败。app.exit 触发了关闭窗口的正常 abort，并未模拟进程强制中断。原日志/JSON/截图保留在 openai-smoke-attempt-1.*。改为读取隔离 Electron 主进程的实际 PID 后 SIGKILL，等待实例退出再重开。没有杀包装进程、其他用户进程或放宽 recovered/unknown/no-replay 断言。第二轮以及标准聚合的完整4组 UI 检查通过。
- 标准聚合第一次在 lint 失败，原因是两个 SSE 拒绝检查的循环变量未使用。保留 lint-attempt-1.log、verification-attempt-1.json 和 aggregate-attempt-1.log。改为对任何意外返回的 frame 明确 assert.fail，不删减超限/截断断言。第二轮原生标准命令退出0，109个后台测试 passed/0 failed/0 skipped，11个本地步骤通过，外部检查器执行成功但两个真实端点均 not_run。
- 标准全套后台运行期间进一步加固 T013：网关408/5xx保存unknown而不重试；仅429明确拒绝可受控重试；递归处理带引号/反斜杠的已知凭据回显；reasoning context 放在其关联的最后一轮 assistant 之前；主进程进一步核对固定配置的返回范围。完整109项不是最终新增断言的再次全套运行，不能这样描述。
- 最终执行 final-check-openai.mjs：重新 lint/typecheck/build，9项 OpenAI 专项及完整 OpenAI UI/Provider UI。final-checks.json 记录实际退出码及最终制品 SHA256；standardArtifactDifferences 只允许 providers/desktop 的相关构建变化，其他标准制品必须逐个哈希一致。标准 verification.json 保留原来源，不拼接或替换标准结果。
- 外部严格入口实际退出2，见 openai-external-strict.log/.json。两个指定真实端点的地址/模型/后台密钥/工具声明均未配置；无真实生成或真实工具往返。协议样本只验证HTTP/SSE、解析、异常和恢复，不代表真实模型验收。
