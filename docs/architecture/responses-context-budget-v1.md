# Responses 加密上下文预算与工具续轮

日期：2026-10-26；当前发布范围：windows-web-android-v1 / 1.0.0。此项服务单／多 Agent、固定上下文和skill工具续轮，属于非Apple共享能力。没有修改任务状态、放宽预算、清空加密上下文或增加秘密配置。

旧实现只要`responseContext.length > 0`即停止带固定上下文的下一模型回合，即使上一回合已返回实际usage。现由同一固定Provider／Model进行输入预算核对：

1. 使用已有`buildRequest`序列化生成的同`model`、完整`input`、`tools`／`tool_choice`和`reasoning`，POST同baseUrl的`/responses/input_tokens`。保留所有encrypted reasoning及工具结果，传输专用的stream／store／include／输出上限不作为输入计数参数。
2. 仅接受`object=response.input_tokens`和正的安全整数，绑定完整输入SHA256／计数请求SHA256；记录渠道来源，输入测量标actual。认证、系统CA、取消、超时、无重定向、无自动重试、16KiB结果限制和已知凭据过滤保持。失败错误只含受限类型／状态，不保存原始错误正文或密钥。
3. 仅明确HTTP404／405／501允许使用保守上界。每个opaque项必须逐字匹配唯一的已完成Responses来源outcome，ID唯一；每个来源call只计一次，其usage必须具有实际total output。可见请求保留全部非cipher元数据，采用既有UTF-8字节上界加4096封装余量，再加来源完整output总量，因output已包含reasoning而覆盖其加密子集。该值标estimated，事件另记`actualInputCount=unknown`，不把它当实际计数或把缺失当0。
4. 缺来源／usage、歧义／重复ID、超过预算、非支持以外HTTP错误、格式错误、0、重定向或timeout均停止新生成。固定输出预留、用户总预算、已知模型窗口上限与共享`beforeCall`预算仍逐轮执行。取消计数保留已完成模型／工具历史，不继续生成。

预算只对副本去除cipher字符进行估算；真实发送的encrypted内容不改动，来源call／完整结果仍持久化。skill正文和导入会话继续作为来源数据，不成为额外工具权限或命令执行授权。

官方依据：[输入Token计数](https://developers.openai.com/api/docs/guides/token-counting)定义同请求预检接口及output包括不可见生成Token；[Reasoning状态](https://developers.openai.com/api/docs/guides/reasoning)说明无状态回合保留encrypted reasoning。第三方兼容渠道是否实现计数或完整usage以实际结果为准，不假定全部可用。

实现：`packages/providers/src/openai/count.ts`、`packages/agent-runtime/src/context-budget.ts`及AgentRuntime预算入口。新增导出沿用providers/openai入口和现有凭据，不新增用户设置或会话schema迁移；现有actual／estimated／unknown测量类型沿用。

冻结验证：[2026-10-26T09:17轮](../../artifacts/evidence/current/responses-context-budget/2026-10-26T09-17-19-135Z/verification.json)，两包定向tsc／lint退出0、37／37原Agent／固定上下文／skills消费者与新增HTTP场景通过，0失败／取消／跳过，五份源码前后hash一致。覆盖连续两工具回合、完整cipher／tools回传、来源去重与伪造拒绝、已知高计数与高上界、缺usage、401／429／500／格式／0／redirect／timeout失败关闭，以及取消不发送下一生成。

这些是实际本机HTTP／SQLite／文件／工具协议与消费者验证，不冒充外部模型验收。Heju默认渠道及第五来源真实skill由主执行最新专项；未得到其真实通过证据前不将该外验记为passed。正式发布和Windows候选重新校准仍由T045／T066／T044当前门禁处理。
