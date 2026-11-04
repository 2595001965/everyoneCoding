# React Web 工程生成与局部回写

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

入口：`pnpm dev:desktop` → 项目控制台创建/绑定源码目录 → 设计模型创建 Web 设计 → 保存设计事务 → 预检 Web 生成差异 → 审核文件 → 应用 Web 源码。生成只读设计的已保存版本。源码包含常规 package.json、固定 pnpm 锁、tsconfig、Vite 入口、页面路由、状态与节点 TSX 模块，可独立 `pnpm install --frozen-lockfile --ignore-scripts`、`pnpm build`、`pnpm dev`。

桌面同一入口提供“准备安装 Web 依赖 / 准备 Web 构建 / 准备 Web 运行”。显示真实 executable/argv/cwd，授权后复用 T004 JobRunner 的 Windows 进程包含器、持久 JobEvent、退出码、日志及取消。安装固定 pnpm 12.6.0，禁用 lifecycle 安装脚本；构建实际执行 tsc 和 Vite，运行绑定 127.0.0.1、严格检查指定端口。脚本源属于用户项目，执行边界仍为 policy_only_no_os_sandbox。安装/构建最多 5 分钟，运行最多 1 小时；中断不自动重新授权或重跑。

## 数据和支持范围

沿用 DesignDocument schemaVersion=2、EntityRef、StableId、SourceLocation、Command/CommandResult、ChangeSet 和 JobPlan/JobEvent；没有第二套项目或 Provider 身份，没有新增 SQLite 迁移。浏览器只导入 codegen-web/protocol，Node 服务在既有 runtime worker 中与 ProjectService 共用范围及源码租约，renderer 不接收 root/任意文件补丁。main 同时验证注册窗口、主 frame、精确产品 URL 和当前身份/项目。

支持 container、text、button、input、list、instance；共享模板生成一次，实例传入 props 覆盖及实例路径。支持 flow/grid/absolute、声明式样式、三个响应式方向断点、form/dialog、输入必填/长度、精确 hash 路由、JSON 字段状态绑定及列表 itemPath。注释保留在设计，不注入运行脚本。自定义节点/布局、未知属性/扩展、动态脚本、参数路由、实例结构/样式及平台扩展覆盖带节点/字段诊断并阻止生成；原设计完整保留。

旧“转换前预检”保留 design-contract-1 的基础协议边界；“预检 Web 生成差异”才是 react-web-1 的实际生成/回写检查。任何预检通过都不表示已经 build/run。

Web 接口在 `design.platformExtensions.web.api` 显式配置，不从模拟数据猜测接口。结构如下（ID 使用现有稳定 ID，状态/事件指向实际声明）：

```json
{
  "baseUrl": "http://127.0.0.1:4311/",
  "endpoints": [{
    "id": "稳定接口ID", "name": "读取事项", "method": "GET", "path": "/items",
    "resultStateId": "设计状态ID", "onLoad": true
  }]
}
```

接口支持 GET/POST/PUT/PATCH/DELETE。HTTPS 或本机 HTTP；地址不含凭据，路径不允许跨源/越界。onLoad 仅允许 GET。事件 `action=submit,targetId=endpoint.id` 发起真实 fetch；写请求采用 bodyStateId 或实际表单 FormData，JSON 响应写入 resultStateId。输入 value 状态绑定可写入存在的 JSON 字段；list.items 绑定数组，文字节点的 `platformExtensions.web.itemPath` 读取当前真实列表行。运行界面显示 loading/completed/failed/cancelled、HTTP 权限错误、重试和取消。取消写请求提示远端结果须核对；不会自动重发。无接口配置的工程运行本地状态，不伪装动态后端。

## 局部编辑与基线

每个定义节点生成 `src/generated/nodes/N_<稳定ID>.tsx`，唯一 `data-ec-node` 经 TypeScript 6.0.3 TSX AST 检查。源码映射保存项目相对路径、同一节点 symbolId、anchor、真实文件 SHA256 和展示行；列表/共享组件的运行实例与定义节点分开，DOM 调试映射由 T027 继续实现。

`.everyonecode/web-codegen.json` 保存版本化设计与生成基线。下一轮重新读取真实磁盘，将基线、当前源码、目标源码比较。单节点按 AST 属性、标签、子内容及生成子组件 import 的范围编辑；没有全文件格式化或全仓字符串替换。无关手工函数、import、属性、注释及其他文件保持原字节；同属性/子区域双向变化、复杂表达式、spread、重复/丢失锚点、已删除源码或公共文件冲突均拒绝应用并返回节点/文件/行。新增路径已有用户文件且无生成基线时拒绝覆盖。

应用使用服务内保存的计划 ID，客户端不能伪造补丁。再次检查身份/项目、绑定路径、设计 CAS、全部已读取文件和普通文件/链接边界。源码操作使用同一 ProjectService 租约；项目运行时不应用生成代码。文件原子替换前再次核对，首次创建用 wx；同步文件后保存 SQLite 映射。外部编辑器不参与产品租约，因此任何操作仍可能与外部作者发生竞态，变化时优先保留文件并显示冲突。

## 失败与恢复

`.everyonecode/web-codegen-journal.json` 在文件修改前保存 ChangeSet、基线与恢复内容，状态为 applying/completed/failed/recovered。文件与 SQLite 由日志协调，不能宣称单一原子事务。失败或取消尝试逐文件恢复，只有文件等于预期已应用内容才回滚；后来被外部作者修改的文件保留并标 failed。可在界面读取状态、恢复中断生成；已完成生成不会被“恢复中断”撤销。后来已修改的设计保留并将映射标 stale。通用跨源码/文档/记忆的一次撤销仍属 T037。

后台断连、响应超时或取消等待后，先读持久日志并核对保存状态，不能盲目重发。待审核源码计划和运行计划在内存中，重启后重新预检/准备；历史文件和进程日志保留。恢复冲突需要先人工核对具体文件，使其回到日志中可识别的状态，再重试恢复。

单个源码文件/生成基线最大 1 MB、读取源码合计 16 MB、恢复日志读取最大 32 MB；只接受有效 UTF-8。设计沿用原 100 页面/2000 节点/深度 30 限制，内存计划各最多 50。超限拒绝，不截断后冒充成功。

## 验证与后续边界

复现：`pnpm verify:task -- T023`；证据写入 T023，前置回归写入独立子目录。实际样本见 tests/fixtures/web；桌面受控安装/构建、Edge 中真实 HTTP 表单/列表/路由/共享组件、局部回写及冲突均须以命令与结果核对。协议失败注入仅证明恢复行为，不能替代外部模型、账户或原生移动功能验收。

普通已有 React 源码识别/导入、预览 DOM 选择、AI 工作流、接口索引和全资料变更集分别归 T025/T027/T035/T033/T037。Android/iOS 生成与原生运行、真实 PostgreSQL/OAuth/邮件/Provider、远程 Apple Runner、Windows 签名和发布等未通过项继续继承。Web、Android、iOS 同期首发及 T045/T066 的全部前置 done 门槛保持。

实现时复核的官方资料：[TypeScript Compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API)、[React Effect 的连接与清理](https://react.dev/reference/react/useEffect)、[Vite 构建与本机预览](https://vite.dev/guide/static-deploy.html)。具体运行组合仍以 ADR-0001 固定版本和本地证据为准。
