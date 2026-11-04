import ts from 'typescript';
import { fail } from '@everyonecode/contracts';
import type { Route } from '@everyonecode/api-index';
import type { RecordData } from './protocol.js';
export const routeKey = (r: Route) => r.key;
export function routeText(r: Route, files: {
    path: string;
    content: string;
}[]) { const m = /^ast:(\d+):(\d+)$/.exec(r.source.anchor ?? ''); const f = files.find(f => f.path === r.source.path); if (!m || !f)
    fail('CONFLICT', '$.anchor', '接口缺少可靠 AST 锚点'); return f!.content.slice(Number(m![1]), Number(m![2])); }
export function statement(r: Route, files: {
    path: string;
    content: string;
}[]) { const f = files.find(f => f.path === r.source.path); if (!f)
    fail('CONFLICT', '$.anchor', '锚点文件不在冻结范围'); const ast = ts.createSourceFile(f!.path, f!.content, ts.ScriptTarget.Latest, true); const m = /^ast:(\d+):(\d+)$/.exec(r.source.anchor ?? ''); let found: ts.ExpressionStatement | undefined; function visit(n: ts.Node) { if (ts.isCallExpression(n) && n.getStart(ast) === Number(m?.[1]) && n.end === Number(m?.[2]) && ts.isExpressionStatement(n.parent))
    found = n.parent; ts.forEachChild(n, visit); } visit(ast); if (!found)
    fail('UNSUPPORTED_FEATURE', '$.anchor', '只支持独立直接路由语句；链式、条件、动态插件需保留拟变更并人工适配');
    let enclosing = 'module';
    for (let parent: ts.Node | undefined = found!.parent; parent; parent = parent.parent) {
        if (ts.isIfStatement(parent) || ts.isSwitchStatement(parent) || ts.isForStatement(parent) || ts.isForInStatement(parent) || ts.isForOfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent) || ts.isTryStatement(parent))
            fail('UNSUPPORTED_FEATURE', '$.anchor', '条件、循环或异常控制流中的路由不能证明直接注册；保留拟变更并适配');
        if (ts.isFunctionLike(parent)) {
            enclosing = 'name' in parent && parent.name ? parent.name.getText() : ts.isVariableDeclaration(parent.parent) ? parent.parent.name.getText() : 'anonymous';
            break;
        }
    }
    if (enclosing !== r.server.slice(r.server.indexOf('#') + 1, r.server.lastIndexOf(':')))
        fail('UNSUPPORTED_FEATURE', '$.anchor', '路由位于不同的延迟执行函数中；不能把静态声明当作已注册');
    return found!; }
const normalized = (p: string) => p.split('/').map(s => s.startsWith(':') ? ':' : s).join('/');
export function validateRoutes(r: RecordData, before: Route[], after: Route[], files: {
    path: string;
    content: string;
}[], beforeFiles: {
    path: string;
    content: string;
}[], selected: Route) {
    const intent = r.intent;
    // The owner service resolves the stable interface anchor independently of listing order.
    if (!selected)
        fail('CONFLICT', '$.anchor', '原接口已移除');
    const old = before, newRoutes = after.filter(a => !old.some(b => b.key === a.key)), removed = old.filter(a => !after.some(b => b.key === a.key));
    const chosen = (e: Route) => e.server === selected.server && e.method === intent.method && e.route === intent.route;
    if (intent.operation === 'add' && (newRoutes.length !== 1 || !chosen(newRoutes[0]!) || removed.length))
        fail('CONFLICT', '$.routes', '新增必须恰好在指定文件/服务增加一个审核路由');
    if (intent.operation === 'delete' && (removed.length !== 1 || removed[0]!.key !== selected.key || newRoutes.length))
        fail('CONFLICT', '$.routes', '删除必须仅移除所选接口；替代接口应先单独创建并验证');
    if (['extend', 'client'].includes(intent.operation) && (newRoutes.length || removed.length))
        fail('CONFLICT', '$.routes', '扩展/调用界面不能改变接口地址或移除其他接口');
    for (const e of old) {
        const n = after.find(a => a.key === e.key);
        if (!n)
            continue;
        if (!(intent.operation === 'extend' && e.key === selected.key) && routeText(e, beforeFiles) !== routeText(n, files))
            fail('CONFLICT', '$.routes', '无关路由声明被改动：' + e.method + ' ' + e.route);
    }
    for (const e of newRoutes) {
        if (!/^\/(?:[A-Za-z0-9_-]+|:[A-Za-z_][A-Za-z0-9_]*)(?:\/(?:[A-Za-z0-9_-]+|:[A-Za-z_][A-Za-z0-9_]*))*$/.test(e.route) || !e.route.startsWith(intent.prefix.endsWith('/') ? intent.prefix : intent.prefix + '/') && e.route !== intent.prefix)
            fail('UNSUPPORTED_FEATURE', '$.route', '仅支持审核路由组中的普通静态/单参数路径；通配符、正则、编码及组外路径需另行适配');
        if (after.some(n => n.key !== e.key && n.server === e.server && n.method === e.method && normalized(n.route) === normalized(e.route)))
            fail('CONFLICT', '$.route', '参数同构路由会抢占已有匹配');
    }
    // Listing order is absent from this comparison. Preserve registration order per receiver.
    for (const server of new Set(old.map(e => e.server))) {
        const surviving = old.filter(e => e.server === server && after.some(n => n.key === e.key)).slice().sort((a, b) => Number(/^ast:(\d+)/.exec(a.source.anchor ?? '')?.[1]) - Number(/^ast:(\d+)/.exec(b.source.anchor ?? '')?.[1])).map(routeKey), next = after.filter(e => e.server === server && old.some(n => n.key === e.key)).slice().sort((a, b) => Number(/^ast:(\d+)/.exec(a.source.anchor ?? '')?.[1]) - Number(/^ast:(\d+)/.exec(b.source.anchor ?? '')?.[1])).map(routeKey);
        if (JSON.stringify(surviving) !== JSON.stringify(next))
            fail('CONFLICT', '$.order', '实际路由注册顺序变化；接口清单排序不能修改匹配顺序');
    }
    if (intent.operation === 'add') {
        const added = newRoutes[0]!, nextAnchor = after.find(e => e.key === selected.key)!;
        const a = statement(added, files), b = statement(nextAnchor, files);
        if (a.parent !== b.parent && a.parent.getText() !== b.parent.getText())
            fail('CONFLICT', '$.group', '新增与锚点不在同一源码语句块');
        const ma = Number(/^ast:(\d+)/.exec(added.source.anchor ?? '')?.[1]), mb = Number(/^ast:(\d+)/.exec(nextAnchor.source.anchor ?? '')?.[1]);
        if ((intent.position === 'before') !== (ma < mb))
            fail('CONFLICT', '$.position', '新增未落在用户指定锚点之前/之后');
    }
}
