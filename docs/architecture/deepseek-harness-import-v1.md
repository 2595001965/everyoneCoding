# DeepSeek Harness 只读导入 v1（T063）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

固定来源：[deepseek-ai/deepseek-harness@22ddee3792402c3e70ec5f86a63c3e3e895a2f60](https://github.com/deepseek-ai/deepseek-harness/tree/22ddee3792402c3e70ec5f86a63c3e3e895a2f60)，源码package版本0.2.1-rc.3。文件协议为 **Session v4**，本机原会话没有记录写入器应用版本，不把当前源码版本推断成历史写入版本。官方文件/哈希在 `artifacts/evidence/T063/official/sources.json`。`capture-deepseek-source.mjs` 经系统TLS/代理只下载固定提交；`--existing`仅重算已有文件哈希。

入口：项目控制台 → 外部会话与 skill 导入 → 读取导入记录 → DeepSeek Harness。通过系统选择器授权文件/目录，再冻结预览、选择资料、提交、查看历史参考/原始资源/逐项报告或撤销。选择取消/扫描取消不写资料；提交应答丢失先读批次；重启未提交预览要重选。

## 根与来源

`resolveHarnessRoots`是无文件访问的纯函数，明确配置高于环境变量，空环境覆盖视为未设置，展开`~`，返回绝对路径。`dshHome`→`DSH_HOME`→`~/.dsh`；`agentsHome`→`DSH_AGENTS_HOME`→`~/.agents`；可指定`sessionRoot`、`customSkillDirs`。原生选择器以Harness home作起点，其余覆盖根手动选择，不把配置中出现的路径视为授权。不会读取/执行原配置文件、插件配置、登录文件或祖先AGENTS.md。

选定资料根只发现sessions/skills，项目根支持`.dsh/skills`及`.agents/skills`；也可直接选择用户/自定义skill根或单个SKILL.md/扁平.md。session目录按规范文件名数字版本选最高代；最高代是未来版本则明确拒绝，不退回v4。纯文本和压缩文件保留共同来源ID；若同一最高代存在两种表示，均预览并按摘要去重，内容不同报告冲突。旧代不自动迁移；只在独立副本用对应原工具升级后重新选择。

## 会话转换

只读`session.v4.jsonl`和`session.v4.jsonl.zstd`。逐帧扫描/独立解压，校验每个Zstandard帧，拒绝尾部截断、坏魔数、保留位、块、校验损坏及展开超限，禁止仅解第一帧后宣称成功。JSONL必须末行完整、seq从0连续、必需毫秒时间有效。格式版本和规范文件名都须为4。

保留完整header、事件、嵌套压缩stream、sourceEventSeqs、surfaceOp、原项目、父ID、seed边界和原始用量。每个事件对应一个顺序记录，system/user/assistant和显式tool/call/result独立；assistant内容中出现tool-call不会再制造第二次工具执行。结束、失败、取消、开放turn和未配对工具反映中断。未知v4事件保留unknown；未来格式整项拒绝。模型混用时不猜单模型；缺用量不补0，usage原快照不相加，不写当前memory/usage/ledger。

不重建原surface/分支/句柄，不读取附件、Spill、URL，不恢复原任务或执行历史命令。作为新会话参考时仍通过T058/T020的数据封套与上下文预算。

## Skill与资源

目录型/扁平Markdown保留原文、严格YAML、name/description、版本（version或metadata.version）、原范围和调用策略。按官方支持布尔别名解析user-invocable/disable-model-invocation，拒绝旧camelCase策略。原工具、插件/MCP、hooks、metadata、动态命令和无法映射能力列为待检查/转换；全部`enabled=false / compatibility=pending-check`，T064负责兼容、启用与受控调用。

目录型复制安全资源；扁平skill只复制正文相对引用资源，不扫描/复制兄弟skill。缺失、越界、隐藏/敏感配置、硬链接和符号链接拒绝或诊断。脚本只当字节复制，不执行。源作用域+绝对路径构成skill来源身份，同名不同来源不覆盖。

## 容量、恢复与证据

沿用T058：50来源文件、单文件512 KiB、来源/元数据共2 MiB、50预览项、单会话1000事件、30资源/项、资源合计64 KiB、归档80万字符及共享JSON节点/深度限制。解压另设2 MiB/1001帧上限。超限拒绝而非截断；选择完整较小会话，不修改原日志。

复用ImportCenter冻结副本、CAS事务、幂等批次、跳过/覆盖历史/并存、重启读取和整批撤销。撤销遇后续修改拒绝整个批次，保留当前数据和历史，通过备份核对恢复；不清库或改摘要。

真实本地4份压缩日志完整脱敏副本覆盖普通表示、父子、工具和失败中断，脱敏只替换私有字符串，不删行/补行/重排seq；测试重编码多帧并逐事件比较，不冒充新模型执行。真实未脱敏来源只在内存解析/预览，不提交原正文；含凭据样式的来源由既有内容门禁拒绝。真实已安装docs-generator正文按数据保存，资源未随样本复制，缺资源必须可见。来源哈希/原文件未变收据及专项/桌面截图位于T063证据目录。

T058继承的Apple、Provider、认证及其他外验继续未完成；真实skill启用调用未执行。Web/Android/iOS同期首发和T045/T066全部前置done门槛不变。
