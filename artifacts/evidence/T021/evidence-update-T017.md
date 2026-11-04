# T017 测试输出记录

T017 首次直接运行 pnpm test 时，旧设计专项默认写入 T021/design-tests.json，刷新了这一份历史 JSON。原 T021 handoff.json 中的该文件 SHA256 与当前文件不再匹配；原字节没有备份，不能由哈希恢复，也不能将新重跑冒充原始证据。T021 的报告、任务状态、原交接哈希、test.log 及其他证据没有改写。

本次真实重跑副本和详细事件记录保存在 ../T017/initial-design-rerun.json 及 ../T017/predecessor-output-incident.json。T004/T006 对应 JSON 已从覆盖前副本恢复；后续所有验证输出限定 T017，三个测试默认路径改为 current 子目录。T017 独立执行新的前置消费者回归，不修改前置任务状态。
