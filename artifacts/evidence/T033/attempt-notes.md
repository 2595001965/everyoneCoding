# T033 验证过程

所有轮次使用独立 artifacts/runtime 下的真实源码、SQLite、Electron profile、Fastify 服务和 Git 仓库。失败记录保留，不改通过断言或替换真实产品路径。

- contracts-attempt-1：8项中5通过、3失败。Dart新增action使用了固定analyzer中不存在的SimpleFormalParameter，且Argument需取argumentExpression；原桥进程未产生JSON，产品返回失败。另Git `%cI` 带时区偏移，公共timestamp要求UTC Z。修正AST参数类型/表达式访问，并将真实提交时间转为ISO UTC。
- Dart实际analyze指出上述3项错误。一次分析命令错误地把cwd拼进SDK路径，在启动前退出，未计为analyzer通过。改绝对SDK路径后真实analyze无问题。
- 首次native bridge compile因系统TEMP目录拒绝创建失败。该命令后续PowerShell语句错误地写了新source hash；立即标为invalid，改用本任务隔离TEMP/TMP，要求compile退出0后才写hash。最终真实编译通过，见dart-compile.log。此前错误不作为编译成功；没有修改全局用户环境或升级工具链。
- contracts-attempt-2：修正后8/8 passed，0 failed/skipped/cancelled。
- UI首次实际运行：6/6 passed。随后仅增加可见进度轮询、CSS换行和完整兼容测试，需在后续冻结轮验证当前源码。
- contracts-attempt-3：增加T025接口种子UUID/首次发现沿用及T032元素/页面/功能传播，10/10 passed。
- 最终聚合前lint发现新UI测试未使用的readFile导入，删除无用导入；保留真实失败输出，不改功能断言。
- 在第一个完整冻结轮运行期间，额外审查发现safeUrl会把`//external.invalid/api/items`误变成根相对路径；失败记录是protocol-relative-audit-before.json。该轮测试没有覆盖此形状，不能据此声称边界完整。保持该轮源文件不变，轮次结束后修复并添加反例回归。
- 同次审查发现Git核验应使用既有findTools发现的绝对工具路径，并拒绝位于用户源码目录的可执行文件，避免cwd搜索；一并补充验证。

最终结论以报告和独立verification.json为准；本说明不把未执行的原生移动或外部验收算作成功。
