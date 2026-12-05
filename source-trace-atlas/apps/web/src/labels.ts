import type { ErrorCode, PaymentScenario, SourceEdge, SourceNode, TimelineEntry } from '@atlas/contracts';

const demoResultLabels: Record<string, string> = {
  confirmed: '订单已确认', rejected: '库存不足', payment_failed: '支付已拒绝', payment_pending: '支付待确认',
  inventory: '已查询库存', not_found: '库存未找到', invalid_request: '请求无效', error: '服务异常',
};

export function resultLabel(result: string, demoProject: boolean): string {
  if (demoProject && Object.hasOwn(demoResultLabels, result)) return demoResultLabels[result]!;
  return result;
}

export const paymentLabels: Record<PaymentScenario, string> = {
  success: '支付成功', declined: '支付拒绝', timeout: '支付超时', 'retry-success': '重试后成功',
};

const errorLabels: Record<ErrorCode, string> = {
  payment_declined: '支付已拒绝', payment_timeout: '支付超时', payment_not_sent: '首次未发送', internal_error: '业务调用异常',
};

export const nodeLabels: Record<SourceNode['kind'], string> = {
  module: '模块', route: '路由入口', function: '函数', condition: '判断条件', branch_exit: '分支出口', unknown: '未知目标',
};

export function edgeLabel(edge: SourceEdge, target?: SourceNode): string {
  if (edge.kind === 'entry') return '路由入口';
  if (edge.kind === 'branch') return edge.outcome ? '真' : '假';
  return edge.callSiteId.startsWith('callsite-') ? target?.label ?? '调用' : edge.callSiteId;
}

export function shortKey(value: string): string {
  return value.split('.').at(-1) ?? value;
}

export function eventName(event: TimelineEntry): string {
  if (event.kind === 'request') return `${event.method} ${event.route}`;
  if (event.kind === 'call') return event.callSiteId;
  return `${event.branchId} · ${event.outcome ? '真' : '假'}`;
}

export function eventResult(event: TimelineEntry, demoProject: boolean): string {
  if (event.kind === 'request') return `${event.httpStatus} ${resultLabel(event.result, demoProject)}`;
  if (event.kind === 'call') return event.status === 'ok' ? '成功' : event.errorCode ? errorLabels[event.errorCode] : '异常';
  return '已观测';
}

export function elapsed(ms: number): string {
  return `${ms.toLocaleString('zh-CN', { maximumFractionDigits: 2 })} 毫秒`;
}

export function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString('zh-CN', { hour12: false });
}

export function abbreviatedId(id: string): string {
  return id.length <= 19 ? id : `${id.slice(0, 15)}…${id.slice(-4)}`;
}
