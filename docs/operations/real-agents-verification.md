# 真实多 Agent 并发、合并与用量去重验收

范围：windows-web-android-v1 / 1.0.0；责任任务T050／T051。入口为`node tooling/verify-agents-external.mjs`，主验收器通过安全wrapper给子进程注入已有`EVERYONECODE_OPENAI_CHAT_BASE_URL`、`EVERYONECODE_OPENAI_CHAT_MODEL`、`EVERYONECODE_OPENAI_CHAT_KEY`（兼容`_API_KEY`别名）。密钥只在环境／固定凭据回调／授权HTTPS头中使用，不读取个人`.env`、历史账户库或外部聊天，不写源码、源项目、日志或发布包。缺任一配置保存not_run并退出2，不运行模型。

输出由`EVERYONECODE_EVIDENCE_DIR`或`EVERYONECODE_TEST_EVIDENCE_DIR`指定，必须在`artifacts/evidence`内。每轮用新目录，已有`agents-real.json`或attempt标记拒绝覆盖。正常真实模型场景全部通过退出0，实际失败退出1，未验退出2。无公开发布动作，不改任务状态。

## 受控范围与安全边界

使用真实生产Planner、Workspace、AgentOrchestrator、AgentRuntime、ChangeSet、合并和Runtime验证内核。需求／界面／技术资料是明确的作者编写夹具基线，不冒充T035真实工作流生成；临时四任务保持所关联Web／Android对象的实际目标，不用Web代替移动原生验收。此入口验证headless产品服务与真实模型，原生多窗口UI由T050.ui等独立入口覆盖。

四个独立任务各自固定Provider／Model、100000 Token预算、4096输出上限；全局并发／Provider并发4、总预算400000。所有配置均为显式验收策略，不提高超时或绕过共享预算。源码／SQLite使用独立copy隔离，保留主目录未提交文件；不初始化用户主仓库、不推送私库、不运行模型任意命令。Agent仅read_file／search／draft_changes，写入限定计划文件／对象。真正执行的Node联合检查是验收者编写的固定argv；模型源码须逐字符合被授权literal-only改动后才执行，合并候选仅接受保留原模块全部字节并把amount改为1或2的安全形态。

真实HTTP观察器将原请求原样转发、原SSE字节原样传递，仅记录起止、inputHash、模型及请求ID；不生成或替换模型响应，不延迟真实流来伪造并发。实际TLS流区间必须四路重叠，且完成工具回合绑定上游响应／请求ID。记录中不含Authorization。

## 七个必须真实执行的场景

| 场景名 | 实际断言与证据 |
| --- | --- |
| `four-concurrent-agents` | 四真实模型任务read_file后提交并消费draft回执；真实HTTP区间至少四路重叠，Agent ID／任务／根目录独立 |
| `workspace-isolation` | 主源码未改，四私有根／库独立，秘密路径排除；把工具root改为主目录被生产Workspace拒绝 |
| `same-file-conflict` | 两模型改同一文件，另两次资料更新命中同一memory CAS冲突，不能后写覆盖 |
| `semantic-api-conflict` | 不同文件分别影响POST /items客户端与handler依赖，由生产语义索引识别同接口冲突 |
| `merge-regression` | 四独立真实Node／HTTP检查通过，组合HTTP422使真实联合验证失败并回退；真实模型兼容候选经显式审核后再联合HTTP201通过，原隔离产物与用户文件保留 |
| `cancel-resume` | queued pause/resume不发请求；最后独立真实HTTP200中的模型请求取消，重新加载不重放；未知用量必须保留且共享预算停止新增派发 |
| `usage-no-double-charge` | 生产Orchestrator与Merge实际消费行重复投影不重复请求／费用；无可信实际价时unknown保持。另有明确作者编写价格及数量golden，标fixture／estimated，绝不冒充实际用量或供应商现金账单 |

7场景报告为`agents-real.json`的`results`及一一对应`scenarios`，每项绑定具体JSON证据。独立`tooling/agents-real-proof.mjs`严格核对HTTPS模型、4个完成Agent／已应用私有产物／工具回执消费、真实HTTP区间、冲突、失败回退与最终联合检查、取消后未知与重载、真实投影及fixture价格边界，再返回逐场景证据；不能靠名称或exit0通过。

## 协议合同与真实验收分别记录

`tests/integration/real-agents-verifier.test.mjs`使用明确本机HTTP协议服务跑完整真实文件／SQLite／复制／Node HTTP业务／Runtime回退与恢复路径。它输出`result=not_run`、`realModel=false`、所有场景`mock=true`；合同结构验证可检查关系，但默认真实proof必须拒绝。它不是外部模型验收，不能迁成agents.real passed。真实命令没有协议模式CLI开关，要求已授权HTTPS渠道；本机合同通过后仍由安全wrapper真实执行。

## 当前门禁接入约定

只接`agents.real`单检查，保留现有7个requiredScenarios：

```json
{
  "command": ["tooling/verify-agents-external.mjs"],
  "timeoutMs": 1200000,
  "report": {"file": "agents-real.json", "array": "results"}
}
```

验收聚合normalizer使用`validateAgentsReport(report)`严格默认入口，返回已核实的场景／evidence绑定；不要传`protocolContract`，也不要把合同模式或未验names补成通过。scope JSON的`agents.real`单检查及`scope.mjs`的专属动态导入分支已接入；不改变其他聚合／重校逻辑或任务状态。检查来源应包括该verifier／proof、基线夹具和实际Agent／Workspace／Merge／Runtime／Usage／Pricing消费者，运行期间源码／相关产物变化保留原事实并重新校准。

[冻结脚本QA](../../artifacts/evidence/current/agents-verifier-qa/2026-10-26T11-16-29-305Z/verification.json)实际通过lint、严格proof及scope adapter拒绝协议报告、缺配置exit2和完整协议合同exit0；4个verifier消费者前后摘要一致。该QA的外部模型验收仍为not_run。安全环境具备后由`node tooling/verify-task.mjs T050 --check=agents.real`生成本轮真实子项收据，T051引用相同子项。

随后只为缺配置分支加上`wx`独占写入保护，[防覆盖补验](../../artifacts/evidence/current/agents-evidence-preservation/2026-10-26T11-24-47-322Z/verification.json)确认新目录exit2、复用同目录exit1且原报告摘要完全不变；core／proof／合同测试字节保持。已有报告或不明确执行结果绝不覆盖后重试。

真实模型日志及来源由当前目录指向的Agent／工具回执／合并记录验证。失败保持原ID和隔离文件，不自动换渠道、不重放unknown、不删失败场景。仍需原生窗口、实际账单、Windows分发或其他模块外验时由各自门禁继续阻止最终发布；本命令的服务场景通过不等于产品已发布。
