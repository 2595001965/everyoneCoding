import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const root = process.cwd();
const evidence = resolve(root, 'artifacts/evidence/release-scope-docs-2026-10-26');
const snapshot = resolve(evidence, 'before');
const changes = [];
const tasks = JSON.parse(await readFile('docs/coding/tasks.json', 'utf8')).tasks;
const scopeLink = '[本次发布范围](../releases/windows-web-android-scope.md)';
async function update(path, transform) {
  const before = await readFile(path, 'utf8');
  const after = transform(before);
  if (after === before) return;
  const dest = resolve(snapshot, path);
  await mkdir(dirname(dest), { recursive: true });
  await copyFile(path, dest);
  await writeFile(path, after, 'utf8');
  changes.push({ path, beforeSha256: sha(before), afterSha256: sha(after), original: `artifacts/evidence/release-scope-docs-2026-10-26/before/${path}` });
}
function sha(value) { return createHash('sha256').update(value).digest('hex'); }
async function create(path, value) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, value); changes.push({ path, afterSha256: sha(value), created: true }); }
const banner = `> 当前执行范围为 **windows-web-android-v1（2026-10-26）**：Windows 客户端、React Web、Flutter Android、平台 API／门户及全部其他非 Apple 功能。Apple 专属开发、预览、设备运行、构建、签名与验收暂停；已有资料、契约与证据保留。以${scopeLink}及[机器清单](../releases/windows-web-android-scope.json)为准；旧三端正文保留其历史语义，不代表本次必须恢复 Apple 环境。\n\n`;

await update('docs/软件需求文档.md', text => text.replace('## 1. 文档说明与需求裁决', `## 2026-10-26 发布范围变更记录\n\n- 范围版本：**windows-web-android-v1**；用户已明确授权。当前源码产品版本为 **0.1.0**，该版本号不表示已发布。\n- 本次交付 Windows 桌面客户端、React Web、Flutter Android、共享能力、平台 API、用户门户／运营后台，以及本文件其他全部非 Apple 要求。\n- 用户没有 iOS／Mac 设备，当前不安排 Apple 环境。暂停 iOS、远程 macOS／Xcode Runner 及仅服务 Apple 的开发、联调、预览、设备运行、构建、签名和验收。恢复须用户明确恢复范围，且所需授权环境就绪；不会自动恢复或反复要求采购设备。\n- 本决定覆盖本文件原“Web／Android／iOS 同期首发、不得延后 iOS”和旧任务包“只完成一个任务”的冲突约束；原需求正文、任务责任及历史报告继续保留。暂停不等于 passed，也不删除已有 Apple 项目的源码、资料、导出恢复或共享契约。\n- T045 改为 Windows 客户端中 Web／Android 联合验收；T066 改为所有非 Apple 功能完整回归与交付验收。所有纳入子项必须有真实通过证据，未验或失败仍阻止发布；Apple 专属子项单独可见并排除本次必验集合。\n- 完整需求、任务、平台、原验收项与证据映射见[统一范围依据](releases/windows-web-android-scope.md)及[机器可读清单](releases/windows-web-android-scope.json)。四种真实登录、模型、Git、五来源导入／skill、Android 原生运行、Windows 安装／更新／回退／签名、生产运维不获豁免。\n\n以下 V1.1 正文保留原评审基线；出现三端同期表述时，当前发布边界按上述已确认变更执行。只有当前范围必验项通过、实际分发／部署及发布后检查成功，才可记“已发布”。\n\n## 1. 文档说明与需求裁决`));

await update('docs/coding/README.md', text => text
  .replace('基于 [软件需求文档 V1.1](../软件需求文档.md)，编制日期：2026-10-11。', '基于 [软件需求文档 V1.1 及 2026-10-26 范围变更](../软件需求文档.md)，原编制日期：2026-10-11。\n\n' + banner)
  .replace('当前仅完成任务拆解，产品代码尚未开发，所有任务初始为 todo。', '初始任务包于 2026-10-11 编制；当前已有产品实现与验收记录。实际进度以 tasks.json、最新追加报告和有效证据共同判断，不能沿用初始 todo 或只相信 done。')
  .replace('它会读取任务包，先执行 [T000：验证工程基线](tasks/T000.md)。', '它会读取当前范围、实际代码和最新报告，从可执行欠项持续推进；T000 已有工程决策，除有新证据表明失效外不重做。')
  .replace('依赖顺序、三端首发门槛和21个验收场景', '依赖顺序、当前子项发布门禁和21个验收场景')
  .replace('建议基线为 Electron/React 桌面客户端、React Web、Flutter Android/iOS、Fastify 平台API及业务后端模板，T000负责实际验证和锁定。该建议并非已经通过技术验证，具体依赖版本不在任务包中虚构。', '已锁定技术栈和版本见 ADR-0001、锁文件及工程版本清单。本次执行 Electron／React Windows 客户端、React Web、Flutter Android、Fastify 平台 API 与业务模板；iOS 契约、代码、历史证据保留，Apple 专属操作暂停。')
  .replace('工程基线、三端支持矩阵和环境清单', '工程基线、支持矩阵和环境清单（保留原三端历史）')
  .replace('Windows客户端中的三端核心开发闭环，T045联合验收通过后才具备首发条件', 'Windows 客户端中的 Web／Android 核心开发闭环，T045 为当前范围联合验收')
  .replace('阶段延续需求文档的建议，**Web、Android、iOS 同期首发是已确认约束**。任务号便于引用，执行时必须遵守依赖，而不能简单按数字排序。', '原三端同期基线现由 windows-web-android-v1 用户决定覆盖。T029／T030 Apple 专属子项暂停；混合任务逐子项验收，不能因传递依赖含 Apple 就暂停整项。S2～S4 全部非 Apple 功能仍属于本次完整交付；T045 通过不是终点，还必须完成 T066、实际发布和发布后验证。任务号便于引用，执行按当前范围依赖、可用契约和有效证据选择。\n\n任务选择须包含 todo、in_progress、implemented、可解除的 blocked，以及证据失效的 done。任务状态仍只有 todo／in_progress／implemented／blocked／done；暂停记录在独立范围清单。done 仅表示任务所引用范围全部验收通过，不把 implemented 父项自动当通过，也不机械要求含暂停 Apple 的旧父项全部 done。\n\n发布入口：`node tooling/verify-release.mjs s1` 与 `node tooling/verify-release.mjs full`（对应 `pnpm verify:release -- s1|full`）；`--strict-external` 保持有效，本次纳入项 failed／not_run／缺少有效证据均须非零退出。')
  .replace('执行三端首发联合验收与交付清单', '执行 Windows 客户端中 Web／Android 联合验收与交付清单')
  .replace('执行完整产品回归、需求覆盖与最终验收', '执行全部非 Apple 功能回归、需求覆盖与交付验收'));

await update('docs/coding/00-通用执行指令.md', text => text
  .replace('版本：1.0；需求基线：软件需求文档 V1.1；编制日期：2026-10-11。', '版本：2.0；需求基线：软件需求文档 V1.1 + windows-web-android-v1；更新日期：2026-10-26。\n\n' + banner)
  .replace('本文件与指定任务卡一起交给 coding AI 使用。任务包是开发指令，当前没有任何产品功能被声明为已实现。所有任务初始状态均为 todo。', '本文件与当前范围清单、任务卡、tasks.json 和最新执行报告共同使用。任务卡是要求，不是实现证明；当前已有代码与证据，须核实后续作。')
  .replace('只完成本次指定任务及必要集成修复。', '按用户本轮完整发布授权连续完成当前范围任务和必要集成修复，不在一张任务卡后停止。')
  .replace('开发软件是 Windows 桌面客户端；首个可发布版本同时支持 Web、Android、iOS 项目。', '开发软件是 Windows 桌面客户端；本次交付 React Web、Flutter Android 和所有其他非 Apple 功能；Apple 专属子项按当前范围暂停。')
  .replace('三端都要完成约定的界面、选择备注、上下文、代码、真实联调、局部修改与构建验收。移动端不能以静态图或 Flutter Web 运行结果替代。', 'Web、Android 都要完成约定的界面、选择备注、上下文、代码、真实联调、局部修改、构建和资料恢复验收。Android 必须使用真实设备或原生模拟器，不能以静态图或 Flutter Web 替代。Apple 原始待验项保持可追溯，不写 passed。')
  .replace('T045 和 T066 是发布/完整产品验收任务，其前置任务必须全部 done；implemented、blocked 或 skipped 都不能当作通过。T000 的验收范围是工程决策及可用环境验证，可明确列出未来所需外部环境；这不等于相关三端功能已验证。', 'T045 和 T066 分别按当前范围执行 Web／Android 联合验收和全部非 Apple 功能完整验收。前置门槛为范围清单中所有纳入的独立子项真实通过，并有适用源码／制品与有效证据映射；旧父任务状态不替代子项证据。暂停 Apple 子项单列且不计本次阻塞；混合任务非 Apple 子项不得被误排除。任一纳入项 failed／not_run／缺证／证据过期均阻止发布。普通实现可继续复用已实现且契约通过的能力，但真实外验欠项必须保留到最终清零。T000 的工程决策通过不表示产品平台验收通过。')
  .replace('未经指派不要自动启动额外任务或额外 Agent。', '本轮用户已授权连续完成全部非 Apple 发布工作，并允许并行独立任务；共享契约、状态索引和最终集成须保持一致。无可执行 todo 不表示完成，选择器同时检查 implemented、可解除 blocked 和失效证据。')
  .replace('不自动发布生产服务、上架商店、推送远端或执行破坏性数据迁移；按已有用户授权及具体任务目标处理这些动作。', '沿用已有且已授权的渠道、账户和环境，在门禁通过后完成实际发布和发布后验证；本轮用户已明确授权验收并发布，不重复索要笼统批准。缺少具体目标／凭据／权限时准确列出所缺输入并继续独立工作；不购买资源、注册账户、猜测地址或执行破坏性数据迁移。')
  .replace('tasks.json 中只更新本任务状态、contractReady 与 report；任务依赖和需求分配如有变化必须同步任务卡及覆盖表。', '逐任务更新 tasks.json 的状态、contractReady、report 和当前范围引用；范围迁移同步任务卡、索引、依赖、覆盖表、选择器及门禁消费者。暂停不新增不受支持的任务状态；保留旧父范围及历史结果。')
  .replace('报告本任务完成情况、主要文件、实际执行的验证与结果，以及任何未通过/未执行项。', '报告本轮实际完成的功能、当前范围版本、Apple 暂停项、实际验证与证据、发布版本／制品哈希／真实地址、发布后检查和回滚方法，以及未通过／未执行的具体项。'));

await update('docs/coding/01-工程基线与契约.md', text => text
  .replace('这是一套供 T000 验证和落地的工程建议，尚不是已经实现的技术架构。它用于让后续任务能直接开工；T000 可以根据实际证据调整，并同步 ADR、目录映射、任务卡和依赖。不得以技术选型调整为由取消三端同期首发。', banner + '本文件保留原工程建议与契约，实际版本以 ADR-0001、锁文件、工程版本清单及后续有效证据为准。2026-10-26 用户明确范围变更另见 ADR-0002；这不是技术选型自行删减需求。')
  .replace('| 生成移动端 | Flutter + Dart，同时配置 Android/iOS | 首发移动工程与同类源码适配 |', '| 生成移动端 | Flutter + Dart；本次 Android，保留已有 iOS 契约／资料 | Android 工程与同类源码适配，Apple 专属生成／运行／构建暂停 |')
  .replace('| iOS 环境 | 受认证的远程 macOS/Xcode Runner | 构建、运行调试、日志与制品 |', '| iOS 环境（暂停） | 保留受认证远程 macOS／Xcode Runner 设计 | 仅在用户明确恢复范围且环境就绪后继续 |')
  .replace('Flutter 的 iOS 构建发布依赖 macOS/Xcode，应在首发前验证远程链路。', 'Flutter 的 iOS 构建发布依赖 macOS／Xcode；本次该链路暂停，原待验项保留至明确恢复。')
  .replace('Web 至少验证 React/TypeScript 工程；移动端至少验证 Flutter/Dart 工程的 Android 与 iOS 目标。三端既有从零生成样本，也有源码导入样本。', '本次 Web 验证 React／TypeScript、Android 验证 Flutter／Dart 原生目标，分别包含从零生成与普通源码导入。iOS 原样本、代码和契约保留；不执行 Apple 专属验收，不将 Android 结果当 iOS 结果。')
  .replace('同一业务的三端验收样本建议采用', '同一业务的 Web／Android 当前验收样本沿用')
  .replace('三端可以是独立工程；不额外要求一个设计文件无差别适配所有平台视觉。', '两端可以是独立工程；保留未来 iOS 对应关系，不额外要求一个设计文件无差别适配所有平台视觉。')
  .replace('运行三端首发验收聚合，未知或跳过项阻止通过', '运行 T045 当前 Web／Android 联合聚合；纳入项 failed／not_run 阻止通过，Apple 暂停单列')
  .replace('运行完整需求验证聚合', '运行 T066 全部非 Apple 需求、AC／NFR 及交付聚合')
  .replace('| macOS、Xcode、Runner连接；需要时签名 | T029、T030、T045 | 协议、配置、模拟异常，签名无关检查 |', '| macOS、Xcode、Runner／iOS 签名（暂停） | T029、T030 及混合任务 Apple 子项 | 保留历史，不自动继续；共享执行／认证／取消／恢复由非 Apple 消费者继续验证 |')
  .replace('没有真实环境时应完成不依赖它的实现，状态为 implemented 或 blocked；只有任务本身所有验收通过才能 done。', '当前范围缺真实环境时继续独立实现，保留 implemented／blocked 及准确缺失输入；只有任务所引用范围全部验收通过才 done。旧父任务范围未验完不直接改 done，当前子项结果由范围清单和证据独立汇总。Apple 暂停不算缺少本次环境，也不豁免其他真实外验。'));

await update('docs/coding/02-执行顺序与验收.md', text => {
  text = text.replace('## 1. 可直接采用的串行顺序', banner + '## 1. 按当前证据持续选择任务')
    .replace('下面是当前依赖图的一条有效拓扑顺序；不代表需要一次性执行全部任务。', '下面保留原依赖图的一条拓扑顺序，用于追溯完整需求。当前选择按 windows-web-android-v1 的子项依赖执行，T029／T030 Apple 专属项暂停；不按编号机械执行，也不重做有效 T000。必须持续清理 todo、in_progress、implemented、可解除 blocked 及证据失效的 done。')
    .replace('T045 三端首发联合验收', 'T045 Web／Android 联合验收')
    .replace('T066 完整产品验收', 'T066 全部非 Apple 交付验收')
    .replace('本包没有创建或派发任何 Agent。', '本轮用户允许并行处理独立工作；共享契约、状态索引和最终集成保持一致。')
    .replace('## 3. 三端首发门槛', '## 3. 当前范围联合验收与发布门槛')
    .replace('T045 之前的 T000～T044 必须全部 done。三个平台分别使用真实环境，不得只用一端结果代表其他两端。', 'T045 聚合 T000～T044 的当前纳入子项以及 Windows 中 Web／Android 联合场景；T066 聚合 T000～T065 的全部非 Apple 功能、171 项需求、AC-01～AC-21、非功能要求及交付证据。原三端父范围仍可追溯，Apple 子项单列暂停。门槛依据每个当前子项的真实结果、源码／制品版本和证据，而不是旧父任务机械 all_done 或 implemented 即通过。')
    .replace('| 构建 | Web构建、Android设备/模拟器、iOS对应Apple环境 |', '| 构建 | Web 构建、Android 真实设备／原生模拟器运行与构建，Windows 安装／升级／失败回退／退出恢复 |')
    .replace('四种登录和两类兼容模型适配也要有真实测试记录。没有第三方凭据、设备、macOS/Xcode时，可以继续其他实现，但首发门槛保持未通过。', '四种登录、两类兼容模型、Git、五来源导入与 skill 调用、Android 原生、Windows 安装／签名／更新／回退和生产运维都须按本次原要求真实验收。当前纳入项 failed／not_run／缺有效证据继续阻止发布；缺具体输入时准确提出并继续独立工作。只有明确映射为 Apple 专属的子项排除本次必验集合，不能沿依赖链排除整个混合任务。')
    .replace('iOS 模拟器与签名设备产物分别记录；若首发矩阵声明可生成签名设备产物，则对应签名验证也必须完成。准备发布材料不自动授权对外发布。', '原 iOS 模拟器、签名设备、Runner 认证／连接／取消／故障／恢复等 Apple 验收保留原 not_run／failed，不回填 passed；恢复须用户明确决定且环境就绪。已有共享执行／认证／取消／恢复若被非 Apple 消费者使用，继续验证。用户本轮已授权完成验收并实际发布；只有上传／分发或部署成功且下载、安装／服务访问和发布后检查通过才写“已发布”，本地包、localhost 或发布草稿均不满足。\n\n执行入口：`node tooling/verify-release.mjs s1`、`node tooling/verify-release.mjs full`（或 `pnpm verify:release -- s1|full`）。T045／T066 的 `verify:task` 入口必须运行可执行聚合，不把“不支持该任务”的退出结果当验收。`--strict-external` 不关闭；范围逻辑必须证明 Apple 暂停不阻断、任何纳入项 failed／not_run 仍阻断、混合项非 Apple 不能被误排除。')
    .replace('| AC-09 | 真实动态预览 | T027～T030、T038 | 真实数据/请求/错误与模拟状态区分 |', '| AC-09 | 真实动态预览 | T027／T028／T038；T029／T030 Apple 暂停 | Web／Android 真实数据／请求／错误；Apple 原子项另列 |')
    .replace('| AC-20 | 中断恢复 | T003、T004、T016、T029、T037、T044 | 数据/任务恢复、未知远程结果不盲重试 |', '| AC-20 | 中断恢复 | T003／T004／T016／T037／T044；T029 Apple 专属暂停 | 所有非 Apple 数据／任务恢复、未知远程结果不盲重试，共享恢复逻辑仍验 |')
    .replace('| AC-21 | 三端首发联合验收 | T023～T030、T038、T045 | Web/Android/iOS分别真实运行、修改和构建 |', '| AC-21 | 当前 Web／Android 联合验收（保留原三端对应） | T023～T028／T038／T045；T029／T030 Apple 暂停 | Web／Android 分别从零／导入、真实运行／修改／构建／恢复；iOS 待恢复 |')
    .replace('T066 最终重新核对全部 AC 及需求清单，不能用上表替代实际执行。', 'AC-01～AC-21 全部保留编号；混合场景只排除明确 Apple 专属操作，其他要点完整执行。T066 逐项重新核对全部需求与 AC／NFR，不能用本表、任务状态或历史协议 mock 替代真实执行；版本、命令、退出码、passed／failed／not_run、日志／截图、请求和制品哈希须可追溯。')
    .replace('三端运行适配器提供测量', 'Web／Android 运行适配器提供测量')
    .replace('若一个任务实际过大，可拆为 Txxx-A/Txxx-B 等子任务，保留父任务的全部要求；更新依赖与汇总状态，父任务只有全部子任务验收通过才 done。不要以拆分名义把移动端移到首发之后。', '混合任务按机器清单的独立检查项、原验收条目与证据映射汇总；当前暂停范围另存，任务状态仍仅 todo／in_progress／implemented／blocked／done。旧父任务未完成全部旧范围时不直接改 done；迁移范围时同步任务卡、索引、依赖、汇总和全部消费者，done 仅表示所引用范围的全部验收通过。Android 不因 Apple 暂停而延后，其他非 Apple 要求不获得豁免。');
  return text;
});

await update('docs/coding/03-需求覆盖表.md', text => text
  .replace('下表将 **171 项编号需求**分配给实际实现任务。T066 是最终复核，不计入用于证明覆盖完整性的实现任务集合。表格只代表开发责任，当前尚未实现。', banner + '下表将 **171 项编号需求**分配给实际实现任务。T066 是最终复核，不计入用于证明覆盖完整性的实现任务集合。原 V1.1 SHA256 为历史基线，当前 PRD 新增范围变更后不得继续声称整文件摘要未变。表格只代表开发责任；实现和验收以当前代码、最新报告和有效证据为准。\n\n所有171项均保留，未整条删除需求。DESIGN-07／DESIGN-09／IMPORT-11／DEBUG-11 的 Apple 子句，以及其他混合场景的 Apple 专属操作单独暂停；Web／Android 和共享部分完整执行。WIN-04／GEN-08 虽原分配含 T029，仍通过 T004／T006／T016／T037 等实际消费者完整验收，不能整条排除。逐任务／平台／原验收项／证据映射见[范围清单](../releases/windows-web-android-scope.json)。'));

const taskCurrent = {
 T000: '沿用已验证工程决策、版本和非 Apple 环境证据；不默认重做 T000。Apple 元数据／旧环境结论保留，真实 Apple 环境补验暂停。',
 T021: '共享 DesignDocument／稳定 ID／历史和 Web／Android 设计能力继续验证；iOS 专属设计操作暂停，已有 iOS 设计可读、可导出及恢复。',
 T022: 'Web／Android 画布、选择、属性和交互完整验收；iOS 专属画布开发与操作暂停，保留历史资料读取。',
 T024: 'Flutter Android 工程生成、Dart 分析／组件测试、增量回写和 Android 原生消费者继续验收；iOS 专属生成／运行／构建暂停，已有 iOS 目录与契约保留。',
 T026: '普通 Flutter 源码导入、Dart 分析、Android 能力报告／运行计划继续验收；已有 ios 目录作为源码和资料保留，不启动 Apple 运行／构建计划。',
 T028: 'Android 真实设备或原生模拟器的生成／导入样本、选择定位、真实请求、故障恢复及构建全部纳入；不以 Flutter Web／Tester 代替原生验收。',
 T029: '本任务 Apple 专属 macOS／Xcode Runner 开发、部署、连接、构建、签名与真实验收全部暂停，不属于本次必过集合。保留源码／协议／历史报告及 not_run／failed；共享进程执行、认证、取消、unknown／恢复若被非 Apple 消费者使用，仍由当前消费者与 T004 等验证，不整块豁免共享逻辑。',
 T030: '本任务 Apple 专属 iOS 运行／预览／选择／构建／签名和验收全部暂停，不属于本次必过集合。原 Android 共享桥／Dart 映射及认证／取消／恢复继续由非 Apple 消费者验证。原 iOS 项目资料、日志、历史及导出恢复保留可读。',
 T031: '分别执行 Web／Android 真实元素备注、重命名关联及上下文；iOS 原生选择部分暂停。T030 依赖只对 Apple 子项成立，不阻断 Web／Android。',
 T032: 'Web／Flutter Android 的结构提取、增量更新和资料关联完整纳入；iOS 专属运行验证暂停，共享 Dart／数据契约继续维护。',
 T033: 'Fastify／React／Dart HTTP 调用提取、接口依赖与 Web／Android 真实联调全部纳入；仅 iOS 原生执行证据暂停。',
 T034: 'Web／Android 接口中心、Ctrl 后端跳转、多候选和失效映射全部纳入；仅 iOS 运行视图操作暂停。',
 T035: '真实模型驱动的需求→Web／Android 界面→技术方案三节点确认、资料版本和取消／恢复全部纳入；原三端操作中的 iOS 专属部分另列暂停。',
 T036: '所有非 Apple 功能计划、依赖、进度和恢复完整纳入；计划不得误触发暂停 Apple 工作，也不得沿 T029／T030 依赖链阻断非 Apple 子项。',
 T037: '代码／文档／记忆／设计／关联的原子变更、快照和恢复全部纳入，含已有 iOS 历史资料的数据完整性；只暂停 Apple 专属运行／构建。',
 T038: '真实模型生成／修改 Web 与 Android 前后端、真实业务提交、局部修改、失败恢复及资料回写全部纳入；iOS 真实提交／构建子项暂停。',
 T039: 'Web／Android 页面／功能／元素真实复现、修复、失败方案、回归和问题记忆全部纳入；iOS 原生复现暂停。',
 T040: '重复 Debug 与问题记忆完整纳入，须与 Web／Android 实际排查联动；不因上游 Apple 暂停整项。',
 T043: '完整源码／资料导出恢复全部纳入，包括既有 iOS 设计／历史／关联可读与公开格式保留；不得为暂停开关丢弃资料。',
 T044: 'Windows 安装后正常入口、签名、升级交接、失败回退、退出／崩溃恢复和资料保护完整纳入；仅 Apple 专属制品／签名验收暂停。',
 T046: 'TypeScript／共享 Dart 语义引用、改名、不误改与 Web／Android 构建／运行回归纳入；iOS 原生运行／构建暂停。',
 T047: '非 Apple 项目全局一致性、代码与全部资料恢复、共享 Dart 和历史 iOS 资料保留纳入；iOS 专属开发／原生运行暂停。',
 T048: 'Web／Android 接口增删、绑定和真实请求回归全部纳入；iOS 专属联调暂停。',
 T049: '所有非 Apple 范围全局问题排查、日志／请求／回归和问题记忆完整纳入；仅 iOS 原生证据暂停。',
 T050: '真实模型多 Agent、非 Apple 工作区隔离、取消／恢复、预算与真实 Git 协同全部纳入；禁止调度暂停 Apple 操作。',
 T051: '非 Apple 多 Agent 合并、语义／资料冲突、联合验证、真实模型／Git 与费用去重全部纳入；iOS 原生联合运行暂停。',
 T065: 'Windows、平台 API／门户／PostgreSQL 真实部署、密钥注入、健康检查、备份／恢复和生产运维全部纳入；macOS Runner／launchd／Apple 签名／备份恢复专属操作暂停，原说明保留供明确恢复后使用。'
};
for (const task of tasks) {
  if (['T045','T066'].includes(task.id)) continue;
  const path = `docs/coding/tasks/${task.id}.md`;
  const current = taskCurrent[task.id] ?? '本卡所有非 Apple 功能与验收继续纳入，真实外验、UI／错误／取消／恢复、集成及数据保护要求完整保留；若通过传递依赖涉及 Apple，只暂停明确的 Apple 专属执行子项，不暂停本任务或共享能力。';
  await update(path, text => {
    const split = text.indexOf('\n');
    return text.slice(0, split+1) + `\n## 当前发布范围：windows-web-android-v1\n\n日期：2026-10-26；依据[用户已确认范围](../../releases/windows-web-android-scope.md)及[逐子项机器清单](../../releases/windows-web-android-scope.json)。${current}\n\n原卡下列要求保留完整父范围历史语义；本次以清单的原验收条目／平台／证据映射独立汇总。暂停不是 passed，不新增 paused／skipped 任务状态；旧父范围未验完不直接标 done。任一当前纳入子项 failed／not_run／证据过期仍阻止发布。用户已授权连续完成其他可执行任务，不在本卡结束后自动停止。\n\n` + text.slice(split+1);
  });
}

await update('docs/coding/tasks/T045.md', text => text
  .replace('# T045：执行三端首发联合验收与交付清单', '# T045：执行 Windows 客户端中 Web／Android 联合验收与交付清单\n\n范围：**windows-web-android-v1**；日期：2026-10-26。原“三端首发联合验收”对应关系保留于[统一范围依据](../../releases/windows-web-android-scope.md)和[机器清单](../../releases/windows-web-android-scope.json)，Apple 专属待验子项暂停、结果不回填。')
  .replace('- 默认依赖政策：全部前置任务 done', '- 当前依赖政策：全部纳入的前置验收子项真实 passed，检查对应源码／制品与有效证据；历史父任务状态不代替当前子项')
  .replace('Web、Android、iOS 的从零生成', 'Web、Android 的从零生成')
  .replace('所有前置验证阻塞必须清零。', '当前范围所有前置子项阻塞必须清零；暂停 Apple 独立列示，不算通过也不计本次阻塞。')
  .replace('Web 浏览器、Android 设备/模拟器、iOS Apple 环境均有本版本实际运行与构建记录。', 'Windows 安装后客户端中，Web 浏览器和 Android 真实设备／原生模拟器均有本版本从零／源码导入、真实运行／后端联调、选择备注、局部修改、问题修复、构建及资料恢复记录。')
  .replace('无 mock 替代 OAuth/模型/iOS；任一端缺关键证据就标记发布未通过。', '无 mock 替代 OAuth／邮件／模型／Android／Windows 安装；任一纳入项 failed／not_run／缺关键有效证据就标发布未通过。')
  .replace('交付报告清楚区分首发已实现与 S2～S4 增强，验证所有首发任务实际完成。', '报告标题和内容明确 windows-web-android-v1，区分当前通过项与 Apple 暂停；S2～S4 全部非 Apple 功能仍需继续 T066 验收，不能以一个演示闭环结束。')
  .replace('此任务只准备并验证发布材料；对外发布/上架是单独动作，不能将完成文档等同于已经发布。', '执行 `node tooling/verify-release.mjs s1`（或 `pnpm verify:release -- s1`），并经 `verify:task -- T045` 可执行聚合记录结果。用户本轮已授权验收通过后沿已有渠道实际发布；仍须完成 T066 和非 Apple 外验，不把材料、本地安装包或草稿当“已发布”。')
  .replace('这是验收门槛任务：所有前置任务必须为 done。implemented、blocked、mock成功、跳过检查均不满足门槛；在缺少证据时记录未通过及待办，不宣称已发布或全功能完成。', '这是当前范围验收门槛：所有纳入前置子项必须真实通过；不能机械要求含暂停 Apple 的历史父任务全部 done，也不能把 implemented 父任务当通过。`--strict-external` 保持启用；范围测试须证明 Apple 暂停不阻断、任一纳入失败／未验仍阻断、混合任务非 Apple 不被误排除。原三端 Apple 恢复条件及待验记录保留。')
  .replace('完成本任务后报告变更、验证和待办。不要提前批量实现无依赖的后续任务，不要以只写计划或固定假数据替代本任务交付。', '完成本任务后保存证据并继续所有可执行非 Apple 任务、T066 和实际发布；遇到具体外部输入阻塞仍继续其他独立工作。不要以只写计划、固定假数据或“不支持该任务”的退出代替验收。'));

await update('docs/coding/tasks/T066.md', text => text
  .replace('# T066：执行完整产品回归、需求覆盖与最终验收', '# T066：执行全部非 Apple 功能回归、需求覆盖与交付验收\n\n范围：**windows-web-android-v1**；日期：2026-10-26。保留原完整三端验收与 Apple 待恢复映射，依据[统一范围](../../releases/windows-web-android-scope.md)及[逐子项清单](../../releases/windows-web-android-scope.json)。')
  .replace('- 默认依赖政策：全部前置任务 done', '- 当前依赖政策：全部纳入的前置验收子项真实 passed，并有适用源码／制品及有效证据；历史父任务状态不代替子项')
  .replace('执行 PRD 全部 AC-01～AC-21，逐项核对需求到实现、测试与真实环境证据，覆盖171项编号需求及非功能要求。', '执行 PRD AC-01～AC-21 的全部非 Apple 部分，逐项核对171项编号需求及非功能要求到实现、UI入口、测试、真实环境与版本／哈希证据。仅明确 Apple 专属子项暂停，其余混合场景完整验收。')
  .replace('重点回归三端、全局改名', '重点回归 Windows 客户端中 Web／Android、共享契约与历史 Apple 资料可读／导出、全局改名')
  .replace('全部关键外部验证通过，无用跳过/假数据掩盖的功能缺口。', '全部当前纳入外验通过，包含四种登录／邮件、真实模型、Git、五来源导入与 skill 调用、Android 原生、Windows 安装／更新／回退／签名和生产运维；无跳过／假数据掩盖的缺口。')
  .replace('完整交付报告能在新环境复现核心流程；任何未达标要求阻止宣称全功能完成。', '完整交付报告能在要求的新环境复现当前全部功能；实际上传／分发或部署成功，验证下载／安装／服务访问及发布后健康检查，提供真实地址、制品哈希和回滚方法。任何纳入未达标要求阻止宣称当前范围完成或已发布。')
  .replace('该任务负责查漏、回归和修复必要缺陷，不允许通过删减需求或修改验收条件让结果变绿。', '执行 `node tooling/verify-release.mjs full`（或 `pnpm verify:release -- full`），`verify:task -- T066` 必须进入同一可执行聚合。该任务负责查漏、回归、修复和用户已授权的实际发布；本次 Apple 暂停为已确认范围变更，不允许借此删减其他需求或伪造验收。')
  .replace('这是验收门槛任务：所有前置任务必须为 done。implemented、blocked、mock成功、跳过检查均不满足门槛；在缺少证据时记录未通过及待办，不宣称已发布或全功能完成。', '当前范围门槛依据全部纳入子项真实通过及有效证据，不能机械要求含暂停 Apple 的旧父项全部 done，也不把 implemented 父项整体视为 passed。failed／not_run／缺证／证据过期仍阻止发布，`--strict-external` 不关闭。暂停 Apple 单列保留恢复条件和原始结果，不进入本次未关闭阻塞数。只有已引用范围全部验收通过才 done；原三端父范围不冒称全过。')
  .replace('完成本任务后报告变更、验证和待办。不要提前批量实现无依赖的后续任务，不要以只写计划或固定假数据替代本任务交付。', '持续完成仍可独立推进的非 Apple 实现、验收与发布，逐项保存报告和任务状态。若需交接，保存准确阻塞、剩余子项、下一条可执行命令和证据位置；不能以计划／固定假数据／本地包替代真实发布。'));

await update('docs/architecture/ADR-0001.md', text => { const i = text.indexOf('\n'); return text.slice(0,i+1) + '\n> 2026-10-26 用户范围变更已由 [ADR-0002](ADR-0002-release-scope.md) 记录。以下为原工程决策及历史证据；版本／安全／数据契约继续有效，旧“三端同期／缺设备不削减”语句不覆盖本次明确 Apple 暂停决定。\n' + text.slice(i+1); });
await create('docs/architecture/ADR-0002-release-scope.md', `# ADR-0002：Windows／Web／Android 本次发布范围\n\n日期：2026-10-26；状态：用户已确认；范围：windows-web-android-v1；对应源码版本：0.1.0（非发布声明）。\n\n用户没有 iOS／Mac 设备，当前不安排 Apple 环境，已明确授权暂停 iOS、远程 macOS／Xcode Runner 及仅服务 Apple 的开发／联调／预览／运行／构建／签名／验收，同时完整交付 Windows 客户端、React Web、Flutter Android、共享能力、平台 API／门户／运营及全部其他非 Apple 功能。此决定覆盖 ADR-0001／PRD 原三端同期限制。技术栈、安全、数据保护、真实性和证据要求不变。\n\n统一范围、全需求／任务／平台映射、原证据和恢复条件见[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)。Apple 历史源码／契约／资料／报告不删除，不将未验改 passed；恢复须用户明确恢复且授权环境就绪。已有 iOS 资料仍可读、可完整导出和恢复。\n\nT029／T030 Apple 专属子项不进入本次必验集合；共享执行／认证／取消／unknown／恢复由所有非 Apple 消费者继续验证。混合任务按原验收条目和独立子项、平台、证据汇总，不因传递依赖含 Apple 就排除整项。T045 改为 Windows 中 Web／Android 联合验收，T066 改为所有非 Apple 完整回归与交付验收。任务状态仍只有既有五种；旧父任务未完成全部旧范围不得直接 done。\n\n验收聚合和选择器读取当前范围，任何纳入项 failed／not_run／无有效证据仍阻止发布。选择范围包括 implemented／可解除 blocked／失效证据的 done。真实登录、邮件、模型、Git、五来源／skill、Android 原生、Windows 安装／升级／失败回退／签名、生产运维不获豁免。用户已授权使用已有合法渠道完成实际发布，缺具体资源只请求所缺输入并继续独立工作；不得把本地包、草稿或 localhost 当已发布。\n`);

await update('docs/engineering/support-matrix.md', text => text
  .replace('# 三端首发支持矩阵（T000）', '# 当前发布支持矩阵：Windows／Web／Android\n\n' + banner + '## 当前范围与证据解释\n\n- Windows 11 x64 客户端、React Web、Flutter Android 纳入本次；平台 API、用户门户／运营、全部共享及其他非 Apple 功能亦纳入。\n- Android 已存在真实 API 36 原生模拟器、生成／导入、选择定位、业务请求、故障与 APK 证据，见 [T028 最新报告](../coding/reports/T028.md)。Flutter／Dart 和本机 PostgreSQL 后续已验证，不能把下方 T000 早期未安装状态当现状。\n- Web／Android 各能力是否已通过以当前实现、最新追加报告和适用源码／制品指纹核对；任务 done 本身不替代证据。Windows 安装／更新与恢复采用 [T044 最新追加记录](../coding/reports/T044.md)，不沿用已被修复的早期失败。\n- iOS／macOS／Xcode／Runner 专属能力为**暂停**；UI／能力报告应隐藏或禁用开发操作并简述原因，后台拒绝误触发。保留已有源码、设计、文档、日志及导出恢复。\n- 当前逐子项能力与证据见[机器清单](../releases/windows-web-android-scope.json)及 T045／T066 聚合；只有实际验收通过的能力可以进入公开发布声明。\n\n## T000 原始三端规划与历史环境证据\n\n以下表格保留 2026-10-11／10-14 历史含义，其中 planned／not_run 不代表当前全部进度。旧“同期首发”由上方用户决定覆盖。')
  .replace('**必须同期首发**。此表公开首发范围、当前进度和环境门槛', '**原基线要求同期首发，当前范围已按用户决定调整**。此历史表保存原范围、当时进度和环境门槛')
  .replace('## 联合首发门槛', '## 当前联合验收门槛')
  .replace('T045/T066 保持 `all_done` 依赖政策。每端分别执行', 'T045／T066 读取当前独立子项、原验收／平台／证据映射；所有纳入前置真实通过，含暂停 Apple 的历史父项不机械 all_done。Web／Android 分别执行')
  .replace('iOS 还要验证 Windows 到 Runner 的认证连接、结果获取与失败诊断（DEBUG-11）。', '原 iOS 的 Windows 到 Runner 认证／结果获取／失败诊断（DEBUG-11）另列暂停，非 Apple 共享认证／执行／取消／恢复仍验。')
  .replace('Android/iOS 缺环境不会改变三端发布门槛。', 'Apple 暂停不阻断本次；Android 原生和其他纳入项缺失／失败仍阻断。'));

await update('docs/engineering/environment-dependencies.md', text => { const i=text.indexOf('\n'); return text.slice(0,i+1) + '\n' + banner + '## 当前环境判定规则（2026-10-26）\n\n下方 10-11／10-14 清单为历史探测，不能作为本轮缺失输入清单。后续 T024／T026／T028 已实际使用 Flutter／Dart／Java／Android SDK 与 API36 原生模拟器，T007／T054～T056／T065 已有本机原生 PostgreSQL，模型／工具也有后续真实证据；须按最新报告和当前安全配置再次核对。Windows 安装升级采用 T044 最新追加记录，不把早期已修复失败当现状。只有当前确实缺失的非 Apple 输入才提出最少补充要求；凭据使用安全注入，不输出其值。\n\nApple 专属环境不属于本次待索取输入；原 macOS／Xcode／iOS／签名清单仅供用户明确恢复范围且环境就绪后使用，不自动恢复或要求购买设备。真实邮件、Google／GitHub／微信授权、模型、Git／五来源 skill、Android 原生、Windows 签名／干净环境、生产目标等仍须按当前事实核查，未验继续阻止发布。\n\n## 历史探测与原依赖要求\n\n' + text.slice(i+1); });

await update('docs/engineering/commands.md', text => text
  .replace('根目录目前没有 package.json 或 pnpm 工作区；下方未来接口只有 T001 实现后才存在，本次不使用 echo/固定成功命令代替它们。', '这是原 T000 时点的命令说明；根目录现在已有 package.json／pnpm 工作区。当前命令以 package.json 及实现为准，不沿用“尚未建立”的旧结论。\n\n' + banner)
  .replace('macOS Runner 上的实际原生命令（本次未运行）：', 'macOS Runner 原生命令（当前暂停；仅明确恢复范围且环境就绪后使用）：')
  .replace('T045 三端、四种登录、真实模型协议与所有前置 done；任何 failed/not_run/缺证据均非零', 'T045 当前 Windows 中 Web／Android、四种登录、真实模型及全部纳入前置子项；failed／not_run／缺有效证据均非零')
  .replace('T066 全部需求和前置 done、真实导入/账本/三端证据；未覆盖项阻止通过', 'T066 全部非 Apple 需求／AC／NFR与纳入前置子项，真实导入／skill／账本／生产交付；缺有效证据阻止通过')
  .replace('三端联合与完整验收。', '当前 Web／Android 联合与全部非 Apple 完整验收。')
  .replace('## T030 iOS 运行验证', '## T030 iOS 原验证入口（当前暂停）')
  .replace('`pnpm verify:task -- T030` 通过专用验证器', '当前范围不会启动 T030 Apple 专属执行；暂停单列，不算 passed，正常发布聚合排除该专属集合。下述为原验收机制历史说明，只在用户明确恢复范围且环境就绪后使用。`pnpm verify:task -- T030` 原机制通过专用验证器'));

await update('docs/operations/README.md', text => text
  .replace('真实生产环境、Apple Runner、正式签名及跨机器灾备仍须独立演练；本说明和健康检查不构成发布批准。Web、Android、iOS 同期首发，T045/T066 的全部前置 done 门槛不变。', '生产环境、正式 Windows 签名及跨机器灾备须依当前有效证据独立验收。用户本轮已授权完成验收后实际发布；只完成本机健康检查不表示发布。\n\n' + banner + 'T045／T066 按当前子项有效证据聚合，所有纳入外验须清零；暂停 Apple 不算通过、不计本次阻塞。平台部署、门户、数据库恢复与发布后服务访问全部属于本次，不因缺 Mac 而免验。')
  .replace('可选认证 Apple 能力探测', '按当前范围排除暂停 Apple 探测；保留原恢复入口')
  .replace('未配置 Apple Runner 的测试配置会明确返回 incomplete/退出 2，不能写成全环境通过。', 'Apple Runner 已在当前清单明确暂停，健康聚合须单列暂停并排除本次必验；平台／代理／迁移／账本等纳入项失败或未验仍非零。旧验证器若仍机械因 Runner 未配置阻断，应先同步范围消费者，不能关闭整个严格外验。')
  .replace('Runner block 安装在 Apple 主机或已授权私网隧道端。', 'Runner block 属保留模板，本次不安装／启用；只有明确恢复 Apple 范围后才配置。')
  .replace('## macOS Runner', '## macOS Runner（当前暂停，保留恢复说明）\n\n以下部署、launchd、能力探测、设备运行、构建和签名步骤本次不执行，也不要求提供 Apple 设备。仅在用户明确恢复范围并且授权环境就绪后使用；已有根目录、日志、任务及制品保留，unknown 不重放。')
  .replace('服务升级先停止入口新调用、等待/核对在途网关及邮件/Runner任务', '服务升级先停止入口新调用、等待／核对在途网关和邮件；暂停 Runner 的旧任务只按原 ID 核对，不触发新 Apple 执行'));

await update('docs/operations/windows-client.md', text => { const i=text.indexOf('\n'); return (text.slice(0,i+1) + '\n' + banner + 'Windows 客户端安装后的正常入口、正式签名、升级交接、失败回退与退出恢复仍为本次必验。以下历史轮次按记录时点理解；当前结论采用 T044 最新追加记录和实际制品／源码指纹，不能以早期已修复失败或开发态运行代替当前安装验收。发布矩阵只声明当前已验收能力，iOS／Apple 操作禁用并说明暂停，已有资料可读／导出保留。\n' + text.slice(i+1)).replace('Apple/三端验证未通过时', '本次纳入的 Web／Android、登录、Provider、Git、Windows／生产验证未通过时'); });
await update('docs/operations/recovery.md', text => { const i=text.indexOf('\n'); return (text.slice(0,i+1)+'\n'+banner+'本次仍完整验证平台备份／恢复、账本核对、Windows 升级／失败回退／退出恢复、源码与全部资料的导出恢复。已有 iOS 资料属于受保护数据，暂停开关不能使其不可读、丢弃或不能导出。下方 Runner 恢复段保留原说明，仅用户明确恢复范围且授权环境就绪后执行；本次不新建或运行 Apple 任务。\n'+text.slice(i+1)).replace('- Runner先停止接收构建/设备任务', '- Runner（Apple 当前暂停，仅恢复范围后使用）先停止接收构建/设备任务'); });

await update('docs/releases/environment-handoff.md', text => text
  .replace('首发支持仍为 Windows 11 x64 客户端开发 React Web、Flutter Android/iOS，三端同期验收。', '本次范围为 **windows-web-android-v1**：Windows 11 x64 客户端开发 React Web、Flutter Android，平台 API／门户和全部其他非 Apple 功能；Apple 专属工作暂停。以[统一范围](windows-web-android-scope.md)及[机器清单](windows-web-android-scope.json)为准。')
  .replace('| Apple构建负责人 | 认证macOS/Xcode/Flutter环境、专属开发账户、Runner HTTPS origin/token、设备/模拟器、签名Keychain及授权源码 | T029/T030真实Apple、launchd、设备、构建、签名和故障待验，不能用协议样本替代 |', '| Apple 恢复条件（本次不索取） | 用户明确恢复范围，并已有获授权 macOS／Xcode／Runner／设备及所需签名环境 | T029／T030 及混合 Apple 子项暂停，原 not_run／failed 与协议证据保留，不能回填 passed |')
  .replace('最终安装的注册/原路径启动仍有失败，未解决；正式签名、干净/跨机及物理断电待验', '以 T044 最新追加记录和安装制品指纹核对注册／原路径启动／升级交接，不沿用已被修复的早期失败；正式签名、干净／跨机及物理故障范围按当前证据判定')
  .replace('包括真实模型并发、旧unknown费用/失败、登录、Apple、Git、Windows、云CI、部署灾备/支付与工具兼容调用。', '包括本次真实模型并发、旧 unknown 费用／失败、登录、Git、Windows、云 CI、生产部署灾备及工具兼容调用；Apple 专属外验移入单独暂停清单，不计本次阻塞。支付依原 PRD 已定义范围验收，不把未定义商业方案伪造成已接通。')
  .replace('T045必须等T000～T044全done；T066必须等T000～T065全done，implemented/skipped/blocked均不充当done。此任务不会修改其他任务状态，不实现T045/T066聚合器或绕过其门槛，`releaseReady=false`。', 'T045／T066 改为读取当前范围全部纳入子项及有效证据，不机械要求含暂停 Apple 的旧父任务全部 done，也不把 implemented 父任务直接当 passed。执行 `node tooling/verify-release.mjs s1|full`（或 `pnpm verify:release -- s1|full`）；任何纳入 failed／not_run／缺证／过期证据仍阻止发布。本清单不是生产成功声明；必须真实上传／分发或部署并验证下载／安装／服务访问、发布后健康及回滚资料后才可写已发布。'));

const mixed = new Set(['T000','T006','T021','T022','T024','T026','T029','T030','T031','T032','T033','T034','T035','T036','T037','T038','T039','T040','T043','T044','T045','T046','T047','T048','T049','T050','T051','T065','T066']);
const reqMixed = new Set(['WIN-04','WIN-05','WIN-06','DESIGN-04','DESIGN-06','DESIGN-07','DESIGN-09','CTX-01','CTX-02','CTX-03','STRUCT-03','STRUCT-05','GEN-01','GEN-07','GEN-08','IMPORT-01','IMPORT-02','IMPORT-03','IMPORT-04','IMPORT-10','IMPORT-11','DEBUG-01','DEBUG-02','DEBUG-03','DEBUG-11','SYNC-01','SYNC-04','SYNC-07','SYNC-08','SERVER-08','SERVER-09','EXPORT-07']);
const originalCoverage = await readFile('docs/coding/03-需求覆盖表.md', 'utf8');
const reqRows = originalCoverage.split(/\r?\n/).filter(line => /^\| [A-Z]+-\d+ \|/.test(line));
const taskRows = tasks.map(task => `| [${task.id}](../coding/tasks/${task.id}.md) | ${task.title} | ${['T029','T030'].includes(task.id) ? 'Apple 专属暂停；共享逻辑按非 Apple 消费者验收' : mixed.has(task.id) ? '纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停' : '全部非 Apple 要求纳入'} | [原报告](../coding/reports/${task.id}.md)／[原卡](../coding/tasks/${task.id}.md) |`).join('\n');
const requirementRows = reqRows.map(row => {
 const parts = row.split('|').map(x=>x.trim());
 return `| ${parts[1]} | ${parts[2].replaceAll('(tasks/', '(../coding/tasks/')} | ${reqMixed.has(parts[1]) ? '非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复' : '完整纳入；原跨平台场景仅暂停明确 Apple 专属执行'} |`;
}).join('\n');
await create('docs/releases/windows-web-android-scope.md', `# EveryoneCode 本次发布范围：Windows／Web／Android\n\n范围 ID：**windows-web-android-v1**；范围版本：**1.0**；决定／生效日期：**2026-10-26（Asia/Shanghai）**。源码当前产品版本：**0.1.0**；此处不声明发布完成，实际发布版本以通过门禁的最终制品／更新清单为准。机器依据为[同名 JSON 清单](windows-web-android-scope.json)，决策依据为用户本轮明确授权及[启动提示词 V2](../coding/启动提示词.md)；技术裁决见[ADR-0002](../architecture/ADR-0002-release-scope.md)。\n\n## 决定与纳入边界\n\n用户没有 iOS／Mac 设备，当前不安排 Apple 环境。暂停 iOS、远程 macOS／Xcode Runner 及仅服务 Apple 的开发、联调、预览、设备运行、构建、签名和验收；保留已有代码、契约、资料及历史证据。恢复必须同时具备用户明确恢复范围的指令和所需授权环境；不会自动恢复，也不反复要求采购／提供 Apple 设备。该决定覆盖原 PRD／任务包“三端同期、不得延后 iOS、每轮只做一项”等冲突限制，其他功能／真实验收／数据保护要求继续有效。\n\n本次完整交付 Windows 桌面客户端、React Web、Flutter Android、共享能力、平台 API、用户门户／运营后台；包括账户与四种登录、模型渠道与两类协议、单／多 Agent、文档／五类记忆／上下文、拖拽设计、源码导入、代码生成／修改、调试／问题记忆、接口、Git／冲突、导出恢复、语义同步、价格／账本／预算、五来源导入、skill 和运维。S2～S4 继续纳入，不在演示闭环或 T045 后停止。\n\n暂停不扩大为所有外部环境缺失。真实邮件／Google／GitHub／微信登录、模型调用、Git、五来源导入与 skill 调用、Android 原生、Windows 安装／更新／失败回退／退出恢复／签名、生产部署和健康检查仍按原需求完整验收。先核对现有安全配置、设备／模拟器和最新有效证据，只提出当前确实缺少的准确输入，并继续独立工作。\n\n## 平台与受保护数据\n\n| 平台／域 | 本次行为 | 必验边界 |\n| --- | --- | --- |\n| Windows 11 x64 客户端 | 纳入 | 安装后正常入口、全部功能 UI、更新交接、失败回退、退出恢复、签名、数据保护 |\n| React Web | 纳入 | 从零／普通源码导入、真实运行与后端、元素备注、局部修改／排查、构建、资料恢复 |\n| Flutter Android | 纳入 | 同上，必须真实设备或原生模拟器，不以 Flutter Web／静态图／协议 mock 替代 |\n| 平台 API／门户／运营／PostgreSQL | 纳入 | 真实账户、价格／账本、部署、TLS／域名、备份／恢复、发布后访问与健康 |\n| 共享契约／执行／认证／取消／unknown／恢复 | 纳入 | 所有非 Apple 消费者照常维护／回归，不因原实现位于 T029／T030 而豁免 |\n| iOS／macOS／Xcode／Runner／Apple 签名 | Apple 专属操作暂停 | UI 隐藏或禁用并显示简洁原因；后台拒绝误触发，原结果保持原义 |\n| 已有 Apple 项目源码／设计／文档／日志／历史 | 保护并保留可读／导出恢复 | 不触发 Apple 运行、不丢资料、不重放 unknown；T037／T043 及暂停开关回归覆盖 |\n\n## 子项、任务状态与门禁\n\n机器清单按任务、原验收条目、检查／平台和证据建立独立映射。混合任务拆出当前非 Apple／共享子项和 Apple 待恢复子项；这不是把整个 implemented 父任务当通过。T029／T030 的 Apple 专属执行排除本次必过集合，共享逻辑由 T004 和真实非 Apple 消费者继续验。所有任务都须审计，以下映射不是豁免白名单。\n\n任务状态仍仅 **todo／in_progress／implemented／blocked／done**。暂停记录独立保存，不新增 paused／skipped。旧父范围未验完不得直接 done；引用迁移范围后，done 仅表示该引用范围全部验收通过。选择器覆盖 implemented、可解除 blocked 及证据过期的 done，无可执行 todo 不代表完成。\n\nT045 改为 Windows 客户端中 Web／Android 联合验收；T066 改为全部非 Apple 功能完整回归与交付验收。当前门槛要求所有纳入前置子项真实 passed，且证据适用当前源码／制品版本；不机械要求含暂停 Apple 的旧父项全 done。执行 \`node tooling/verify-release.mjs s1\`／\`full\`（或 \`pnpm verify:release -- s1|full\`），\`verify:task -- T045|T066\` 必须进入实际聚合。严格外验不关闭；任何纳入项 failed／not_run／缺证／过期证据均非零且阻止发布。门禁回归必须证明：Apple 暂停不阻断；任一纳入项失败或未验仍阻断；混合非 Apple 子项不会误排除。\n\n普通任务可复用实现与契约通过能力并继承真实外验欠项；最终发布必须清零当前欠项。证据保存环境、源码／制品版本、命令、退出码、passed／failed／not_run、真实请求／日志／截图及哈希。协议 mock 只证明协议，不冒充登录、邮件、模型、设备或发布成功。\n\n## 重点混合任务的独立验收\n\n| 任务 | 当前完整纳入 | Apple 待恢复／数据边界 |\n| --- | --- | --- |\n| T024／T026 | Flutter Android 生成／导入、Dart 分析、增量回写／映射／运行计划 | iOS 专属生成／执行／构建暂停；旧源码目录／契约保留 |\n| T031～T034 | Web／Android 备注／结构／接口／后端定位 | iOS 原生元素操作暂停；共享 Dart／关系／历史继续验 |\n| T035／T036／T038 | 真实模型三节点确认／计划／前后端生成、Web／Android 实际提交／修改 | iOS 执行暂停，不能整条阻断非 Apple 计划 |\n| T037／T040／T043 | 全部共享变更／问题记忆／完整资料恢复，含旧 iOS 数据 | 只暂停 Apple 操作，不移除历史资料 |\n| T039／T046～T049 | Web／Android 局部／全局排查、TS／共享 Dart 语义同步、接口修改／回归 | iOS 原生运行／构建暂停，共享逻辑不豁免 |\n| T050／T051 | 真实多 Agent／Git／模型／预算／冲突与联合验证 | 不调度 Apple 专属任务，保留跨资料一致性 |\n| T044 | Windows 安装／签名／正常入口／升级／失败回退／退出恢复 | Apple 专属安装／签名子项暂停 |\n| T065 | 平台／门户／数据库／Windows 真实运维、备份恢复、生产健康 | Runner／launchd／Apple 签名／备份恢复专属演练暂停，保留说明 |\n\n## 全任务映射（67 张）\n\n| 任务 | 原责任标题 | 当前处理 | 原范围与证据入口 |\n| --- | --- | --- | --- |\n${taskRows}\n\n## 全需求映射（171 项）\n\n所有编号保留。DESIGN-07／DESIGN-09／IMPORT-11／DEBUG-11 的原 Apple 子句明确暂停；WIN-04／GEN-08 及其他混合要求只分离 Apple 专属操作，非 Apple／共享部分仍完整必验。逐检查项 ID 和实际证据由机器清单保存，下表为责任映射，不表示通过。未编号业务规则及 NFR 同样属于 T066，不能因未列成编号而遗漏。\n\n| 需求 | 原实现责任 | 当前范围 |\n| --- | --- | --- |\n${requirementRows}\n\n## AC-01～AC-21 与非功能要求\n\nAC-01～AC-08、AC-10～AC-19 的全部非 Apple 行为完整纳入。AC-02／03／07 涉及目标端时分别执行 Web／Android；AC-09 动态预览只暂停 iOS／Runner 专属执行；AC-20 的 Apple Runner 故障验收暂停，非 Apple 数据／进程／模型／未知结果恢复继续；AC-21 保留原三端对应，当前执行 Web／Android 两端全部场景，iOS 子项待恢复。各 AC 责任映射见[执行验收说明](../coding/02-执行顺序与验收.md)，机器清单保存独立平台子项与证据。\n\n易用性／所有入口状态与恢复、性能与资源、稳定性／迁移／崩溃、身份隔离／凭据／预览与执行边界、框架／协议兼容、脱敏诊断／可复现运维等非功能要求全部按本次非 Apple 实际消费者验收。Windows 性能样本不冒充 Android 原生性能；本机恢复不冒充跨机／生产灾备。\n\n## 原始证据与历史保留\n\n原 PRD V1.1 SHA256 为 \`672aa39151fdd34789fec44a430f66abc9469578d5148a8578f52c34ea3e41ff\`；原三端启动词保存在[启动提示词 V1](../coding/启动提示词-v1-三端首发.md)。原任务卡／说明在本轮修改前按原字节保存至 \`artifacts/evidence/release-scope-docs-2026-10-26/before/\`，变更摘要见该目录父级 \`changes.json\`。原报告不覆盖，按任务逐条追加当前结果。\n\n[ADR-0001](../architecture/ADR-0001.md)、[T029 报告](../coding/reports/T029.md)、[T030 报告](../coding/reports/T030.md)、[支持矩阵](../engineering/support-matrix.md)保留原 Apple 待验与协议证据。早期 Flutter／Android／PostgreSQL 未安装和后续已修复 Windows 失败不当作当前现状；最新成功也不篡改历史失败。缺失／过期证据须补验，不能复制旧结论充数。当前目录缺 Git 元数据时如实记录，不重建／reset／覆盖用户成果。\n\n## 实际发布与恢复条件\n\n沿用已有且已授权渠道／账户／环境，门禁通过后完成版本、构建、适用签名、更新清单、发布说明、安装／升级／失败回退、平台与门户部署和发布后检查。公开包逐文件审计，不包含 .env、真实凭据、私有数据库 dump／备份、用户数据。发布能力矩阵只声明本次已通过能力，明确 Apple 暂停。\n\n实际上传／分发或部署成功，并验证下载、安装／服务访问和发布后健康后，才可写“已发布”。本地包、发布草稿、localhost 或测试部署各如实记录；缺少具体渠道、主机、域名、签名或权限时完成所有独立工作后仅请求所缺输入，不猜测目标、不购买资源或注册账户。回滚按[Windows 运维](../operations/windows-client.md)、[平台恢复](../operations/recovery.md)使用对应版本及私有一致备份，unknown／费用不盲重放或归零。\n\nApple 恢复须用户明确恢复范围，且授权设备／Runner／工具链／必要签名材料就绪。恢复时建立新的范围版本，重新激活原子项／依赖／UI／后台能力并按原完整场景补验；保留本次范围及发布证据，不追溯把暂停写成 passed。\n`);

await writeFile(resolve(evidence, 'changes.json'), JSON.stringify({ scopeId: 'windows-web-android-v1', recordedAt: new Date().toISOString(), gitMetadata: false, requirementCount: reqRows.length, taskCount: tasks.length, changes }, null, 2)+'\n');
console.log(JSON.stringify({ changedFiles: changes.length, taskCount: tasks.length, requirementCount: reqRows.length, prdSha256: sha(await readFile('docs/软件需求文档.md','utf8')), manifest: 'artifacts/evidence/release-scope-docs-2026-10-26/changes.json' }, null, 2));
