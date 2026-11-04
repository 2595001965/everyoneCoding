# 真实 Debug 验收入口

当前范围 `windows-web-android-v1`，入口 `node tooling/verify-debug-external.mjs`。仅通过安全wrapper注入 `T039_BASE_URL`、`T039_MODEL`、`T039_ENDPOINT`、`T039_MODEL_KEY`；支持已配置的 Chat／Responses／Messages，必须是明确授权HTTPS渠道。密钥进入当前控制器内存后从进程环境删除；Electron经现有Vault写入／读取，普通生成命令及Android工具只接收公共OS／SDK白名单。脚本不寻找其他账户或私有配置。

输出 `debug-external.json`，`format=everyonecode.real-debug-acceptance`、`schemaVersion=1`。`results`与`scenarios`精确对应：`page-fix`、`feature-fix`、`global-fix`、`failed-attempt-memory`、`real-regression-and-recovery`。每项有实际JSON证据路径，真实Provider记录、固定ModelRef、原复现／回归Job与ChangeSet关联。`realRepairs`保留每个模型调用的原记录及最终排查收据，`modelIntents`保留请求意图与实际attempt状态。未知结果不重放，不手改模型JSON补成通过。

## 行为与边界

- 页面：真实Edge表单、HTTP／SQLite复现错误最小长度，所选page经实际模型产生受限源码补丁，原命令与独立回归全部通过后才解决。
- 功能：真实后端500经所选feature分析修复。实际ChangeSet持久写入后，在可信服务依赖边界注入明确的“确认丢失”负例；保留unknown和原产物，按同ID reconcile／apply／verify，不重放模型。它不冒充真实网络故障。
- 全局：既有真实页面／404接口／负端口配置样本先扫描。可靠对象／文件的局部真实模型排查关联回global finding，重扫依据实际回归关闭。配置修复明确为作者审阅人工补丁；无可用环境区域仍是未检查，不宣传全部区域健康。
- 问题记忆：独立项目的3个负例是明确人工审阅、实际Runtime执行后非零的候选，模型调用0。达到阈值不自动建记忆，通过真实界面明确选择建立后，下一真实模型请求的冻结上下文实际包含这些失败方案及原因。新补丁修复后经原断言和独立注册回归，再保存依据验证确认的根因。不把负例改称真实模型失败。

固定源码样本仅允许审阅的literal替换；模型扩大范围、修改脚本、插入其他代码或需要人工改写时立即失败并保留原输出。脚本使用单一独立Electron资料目录、多项目scope，凭据保存后读取真正ModelRef，等后台索引空闲再刷新；只接受精确“接口扫描已在运行”的竞争并等待同一扫描，不吞其他错误。所有新上下文、排查、原调用和制品保留独立身份。

## Android 必须项

设置 `EVERYONECODE_DEBUG_NATIVE=1` 才调度新模型Android场景；可显式设置 `EVERYONECODE_DEBUG_AVD`（默认已有`EveryoneCode_API36`）及未占用偶数 `EVERYONECODE_DEBUG_ANDROID_PORT`（默认5564）。启动前拒绝占用已有同serial设备；仅启动自有read-only AVD，不保存快照，结束停止该自有进程。

复用旧原生`debug-native.dart`样本的原字节，在新的隔离项目／applicationId中实际复现 `/item` 404；新的真实模型仅修复`network.dart`。同一原生Flutter测试重跑须见Android OS、`/items` 201、400拒绝、真实SQLite中文记录，另有不同命令的独立HTTP／SQLite回归。辅助脚本／原生测试摘要必须前后相同，并记录实际测试APK大小与SHA256。它不是Web替代，不把旧人工APK记为新模型通过，也不是生产签名发布。

Android未执行时，五项Web／服务场景即便全部通过，顶层仍为 `not_run`／`partial=true`、退出2；实际失败退出1。只有五场景、当轮真实模型Android、凭据清除及严格独立证明全部通过才退出0。缺模型配置生成not_run退出2。已有报告和attempt拒绝覆盖。

## 门禁接口

供主统一接入的command为 `tooling/verify-debug-external.mjs`，report `{file:"debug-external.json",array:"results"}`。严格normalizer调用 `validateDebugModelReport(report)`（导出自`debug-external-support.mjs`），不能根据5个标签自行补passed或忽略`nativeAndroid`。验证器检查真实完成HTTP／流身份、所选最终文本与原模型输出、独立模型请求ID、页面／功能／原生平台、非零原复现与独立回归、global关联、正式问题记忆、同产物恢复及当前APK摘要。

本次实现期只执行静态／纯证明逻辑／缺配置检查，没有启动UI、设备或真实模型；实际完整执行由安全wrapper统一安排。功能验收不代替供应商现金账单、Windows安装、其他模块或发布验收。
