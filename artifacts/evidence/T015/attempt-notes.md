# T015 验证过程

- typecheck-attempt-1：UsageRepository 对 Entity 嵌套 kind 的 TypeScript 缩窄失败；改为用唯一 entitySchemas.usage 解析实际存储记录。typecheck-attempt-2 通过，没有改弱类型检查。
- usage-test-attempt-1：前6项通过，真实HTTP消费者测试的固定配置样本缺 schemaVersion/pinnedAt 且 layer错误。补齐真实 resolvedSchema 形状，usage-test-attempt-2 为7/7 passed，没有绕过 schema。
- usage-ui-attempt-1：实际 UI 流式/校准/上下文通过；Anthropic 在发送HTTP前失败，累计未知，92的原断言未通过。原 userData/日志/JSON保留，不能算验收通过。
- ui-attempt-2：强化明确完成断言后，实际 Responses 也在HTTP前失败；并非减少检查以避免报错。
- ui-attempt-3：增加只记录错误类别的脱敏诊断，持久事件确认 native failureCode=EPERM、remoteResult=not-sent；Windows对仍打开的文件原子替换失败。
- ui-attempt-4：两个宿主按目标文件把读回和原子写入排入同一队列后，完整5组UI检查通过。保留完成/累计92/父会话40/取消累计124/重开不重发/失联等原断言，未降低验收标准。它是修复验证，标准最终验证另外保存。
- 原有前序证据位于独立 regression 子目录；开工4755份前序证据与430份源码副本另行哈希核对。协议 HTTP/SSE 样本不代表真实 OpenAI/Anthropic 模型验证，外部待验项继续继承。
- 单独严格外部检查首次设置 EVERYONECODE_EVIDENCE_DIR，但这两个工具实际读 EVERYONECODE_TEST_EVIDENCE_DIR，临时改写 T013/openai-external.json、T014/anthropic-external.json 的检查时间。二者结果仍 not_run。使用确定的原脚本摘要格式及现存原日志时间范围，逐个候选只接受与开工 SHA256 完全相同的字节；两个原文件已精确恢复，详见 predecessor-output-recovery.json，误写内容也保留在本任务 incident 文件。没有改写任何成功结果/旧报告，也不声称由任意哈希恢复未知内容。后续严格检查和标准检查都显式设置正确变量到T015目录，原生退出码另存。
- 标准127项后台测试通过后，复核修正平均可见速率：已知普通输出5而推理3的样本，以5除首末可见输出间隔；隐藏推理不参与这个速率。缺少拆分字段时保持可见输出估算，单Token仍不可计算。此修改与main不回显损坏JSON文本的错误处理由随后标准构建/全部桌面消费者及独立 final-check-usage 专项重新验证；不声称再次运行了127项全套后台。
- 首轮handoff严格发现packages/usage/dist/index.js与标准中间制品不同，说明第一次final-check的typecheck重新编译了最新模块，而标准构建恰在修改之前编译过它。保留该失败，不改写标准verification。final-check补全build，再验证编译后的renderer显示5个普通输出Token计算的速率；增加此独立数值断言。保存仍可取得且与标准哈希匹配的中间制品，最终差异逐项列入standardArtifactDifferences，不能把旧Vite包当成最终结果。
