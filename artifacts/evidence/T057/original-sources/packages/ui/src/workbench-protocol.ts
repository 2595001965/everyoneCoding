// Window preferences and preview control only; all object identities come from storage/contracts.
import { array, boolean, enumeration, integer, literal, object, optional, refine, text, union, fail, type Infer } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
export const tabs = ['资料', '账户设置', '项目控制台', '设计模型', '文档中心', '记忆中心', '逻辑结构', '接口索引', '开发流程', '实施计划', '局部排查', '代码语义改名', '模型与渠道', 'Agent 会话', '并发 Agent', 'Git', '远程构建', '变更集', '运行诊断', '契约检查', '项目预览', '代码视图'] as const;
const tab = enumeration(tabs);
const size = (min: number, max: number) => refine(integer(min), (v, p) => { if (v > max) fail('INVALID_VALUE', p, 'Window layout size exceeds supported bounds'); });
export const layoutSchema = refine(object({ schemaVersion: literal(1), openTabs: array(tab, tabs.length), activeTab: tab, secondaryTab: tab,
  split: boolean, inspector: boolean, terminal: boolean, treeWidth: size(170, 330), inspectorWidth: size(220, 380), logHeight: size(160, 460) }), (v, p) => {
  if (!v.openTabs.length || new Set(v.openTabs).size !== v.openTabs.length || !v.openTabs.includes(v.activeTab) || !v.openTabs.includes(v.secondaryTab)) fail('INVALID_VALUE', p, 'Active panes must reference unique open tabs');
});
export type WorkbenchLayout = Infer<typeof layoutSchema>;
export const defaultLayout = (): WorkbenchLayout => ({ schemaVersion: 1, openTabs: [...tabs], activeTab: '资料', secondaryTab: '运行诊断', split: false, inspector: true, terminal: true, treeWidth: 210, inspectorWidth: 270, logHeight: 270 });
export const previewStatusSchema = object({ state: enumeration(['idle', 'loading', 'ready', 'failed']), message: text(1, 1000), url: optional(text(1, 2000)) });
export type PreviewStatus = Infer<typeof previewStatusSchema>;
export const previewBoundsSchema = object({ x: integer(), y: integer(), width: size(0, 16000), height: size(0, 16000), visible: boolean });
export const workbenchRequestSchema = union(object({ action: literal('read') }), object({ action: literal('save-layout'), layout: layoutSchema }),
  object({ action: literal('open-window'), scope: scopeSchema }), object({ action: literal('open-preview'), url: text(1, 2000) }),
  object({ action: literal('close-preview') }), object({ action: literal('preview-bounds'), bounds: previewBoundsSchema }));
export const workbenchViewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, layout: layoutSchema, preview: previewStatusSchema,
  windowId: integer(1), preferencesError: optional(text(1, 1000)) });
export type WorkbenchView = Infer<typeof workbenchViewSchema>;
