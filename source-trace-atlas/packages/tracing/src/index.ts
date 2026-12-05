import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { types } from 'node:util';
import { ROOT_CONTEXT, trace } from '@opentelemetry/api';
import type { Context, Span } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider } from '@opentelemetry/sdk-trace-base';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { errorCodes, isRunResult, routeKey, validateManifest } from '@atlas/contracts';
import type { ErrorCode, EventBatch, RuntimeEvent, RuntimeManifest, RunResult } from '@atlas/contracts';
import { runWithProbeRecorder } from '@atlas/probes';
import type { ProbeRecorder } from '@atlas/probes';
import { DeliveryError } from './sender.js';
import type { EventSender } from './sender.js';

export { createHttpEventSender } from './sender.js';
export type { EventSender } from './sender.js';

export interface TracingOptions {
  manifest: RuntimeManifest;
  send: EventSender;
  required?: { entries?: readonly string[]; callSiteIds?: readonly string[]; branchIds?: readonly string[] };
  classifyResult?: (summary: { method: string; route: string; httpStatus: number }, request: FastifyRequest) => RunResult | undefined;
  classifyError?: (error: unknown) => ErrorCode | undefined;
  onFailure?: (message: string) => void;
}

export interface Tracing {
  configure(app: FastifyInstance): void;
  flush(): Promise<void>;
  close(): Promise<void>;
}

interface RequestCapture {
  span: Span;
  entryEdgeId: string;
  method: string;
  route: string;
  startMs: number;
  events: RuntimeEvent[];
  completed: boolean;
}

function now(): number {
  return performance.timeOrigin + performance.now();
}

export function createTracing(options: TracingOptions): Tracing {
  const manifest = validateManifest(options.manifest);
  const calls = new Set(manifest.callSiteIds);
  const branches = new Set(manifest.branchIds);
  const missing = [
    ...(options.required?.entries?.filter(key => !Object.hasOwn(manifest.entries, key)) ?? []),
    ...(options.required?.callSiteIds?.filter(key => !calls.has(key)) ?? []),
    ...(options.required?.branchIds?.filter(key => !branches.has(key)) ?? []),
  ];
  if (missing.length) throw new Error(`运行清单缺少示例所需标记 ${missing.join('、')}`);

  const provider = new BasicTracerProvider();
  const tracer = provider.getTracer('source-trace-atlas');
  const context = new AsyncLocalStorageContextManager().enable();
  const captures = new WeakMap<FastifyRequest, RequestCapture>();
  const pending = new Set<Promise<void>>();
  let closing: Promise<void> | undefined;

  function diagnose(message: string): void {
    try {
      (options.onFailure ?? console.error)(message);
    } catch {
      // 诊断回调不会进入请求的业务流程。
    }
  }

  function dispatch(batch: EventBatch): void {
    const transfer = Promise.resolve().then(() => options.send(batch)).catch((error: unknown) => {
      const reason = error instanceof DeliveryError ? `，${error.message}` : '';
      diagnose(`运行事件导出失败，构建 ${batch.buildId}，请求 ${batch.traceId}${reason}`);
    });
    pending.add(transfer);
    void transfer.then(() => pending.delete(transfer));
  }

  function resultFor(request: FastifyRequest, capture: RequestCapture, httpStatus: number): RunResult {
    try {
      const result = options.classifyResult?.({ method: capture.method, route: capture.route, httpStatus }, request);
      if (isRunResult(result)) return result;
      if (result !== undefined) diagnose('业务结果标识无效，已记录 HTTP 状态');
    } catch {
      diagnose('无法分类业务结果，已记录 HTTP 状态');
    }
    return `http_${httpStatus}`;
  }

  async function flush(): Promise<void> {
    while (pending.size) await Promise.all([...pending]);
  }

  function close(): Promise<void> {
    closing ??= flush().finally(() => {
      context.disable();
      return provider.shutdown();
    });
    return closing;
  }

  function recorderFor(capture: RequestCapture): ProbeRecorder {
    return {
      at<T>(key: string, thunk: () => T): T {
        if (capture.completed || !calls.has(key)) return thunk();
        const parentContext = context.active();
        const parent = trace.getSpanContext(parentContext);
        if (!parent) return thunk();
        const parentSpanId = parent.spanId;
        const startMs = now();
        let span: Span;
        let childContext: Context;
        try {
          span = tracer.startSpan(key, { startTime: startMs }, parentContext);
          childContext = trace.setSpan(parentContext, span);
        } catch {
          diagnose('无法建立调用记录');
          return thunk();
        }

        function finish(status?: 'ok' | 'error', error?: unknown): void {
          const endMs = now();
          try {
            if (status && !capture.completed) {
              let errorCode: ErrorCode | undefined;
              if (status === 'error') {
                errorCode = 'internal_error';
                try {
                  const classified = options.classifyError?.(error);
                  if (classified && errorCodes.includes(classified)) errorCode = classified;
                } catch {
                  diagnose('无法分类调用错误');
                }
              }
              capture.events.push({
                kind: 'call', eventId: randomUUID(), spanId: span.spanContext().spanId, parentSpanId,
                callSiteId: key, startMs, endMs, status, ...(errorCode && { errorCode }),
              });
            }
            span.end(endMs);
          } catch {
            diagnose('无法写入调用记录');
          }
        }

        return context.with(childContext, () => {
          let output: T;
          try {
            output = thunk();
          } catch (error) {
            finish('error', error);
            throw error;
          }
          if (types.isPromise(output)) {
            try {
              void Promise.prototype.then.call(output, () => finish('ok'), error => finish('error', error));
            } catch {
              diagnose('无法跟踪异步调用的结束状态');
              finish();
            }
          } else {
            finish('ok');
          }
          return output;
        });
      },
      decision(key, outcome) {
        if (capture.completed || !branches.has(key)) return;
        try {
          const parent = trace.getSpanContext(context.active());
          if (!parent) return;
          capture.events.push({
            kind: 'branch', eventId: randomUUID(), parentSpanId: parent.spanId, branchId: key, outcome, atMs: now(),
          });
        } catch {
          diagnose('无法写入条件记录');
        }
      },
    };
  }

  function configure(app: FastifyInstance): void {
    app.addHook('onRoute', route => {
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      if (!methods.some(method => Object.hasOwn(manifest.entries, routeKey(method, route.url)))) return;
      const handler = route.handler;
      route.handler = function (request, reply) {
        const capture = captures.get(request);
        if (!capture) return handler.call(this, request, reply);
        const root = trace.setSpan(ROOT_CONTEXT, capture.span);
        return context.with(root, () => runWithProbeRecorder(recorderFor(capture), () => handler.call(this, request, reply)));
      };
    });

    app.addHook('onRequest', (request, reply, done) => {
      const method = request.method;
      const route = request.routeOptions.url;
      const entryEdgeId = route && manifest.entries[routeKey(method, route)];
      if (entryEdgeId && route && !closing) {
        try {
          const startMs = now();
          const span = tracer.startSpan(routeKey(method, route), { startTime: startMs }, ROOT_CONTEXT);
          captures.set(request, { span, entryEdgeId, method, route, startMs, events: [], completed: false });
          reply.header('x-trace-id', span.spanContext().traceId);
          reply.header('x-build-id', manifest.buildId);
        } catch {
          diagnose('无法建立请求记录');
        }
      }
      done();
    });

    app.addHook('onResponse', (request, reply, done) => {
      const capture = captures.get(request);
      if (capture) {
        captures.delete(request);
        capture.completed = true;
        try {
          const { spanId, traceId } = capture.span.spanContext();
          const endMs = now();
          capture.span.end(endMs);
          dispatch({
            schemaVersion: 1, buildId: manifest.buildId, traceId,
            events: [{
              kind: 'request', eventId: randomUUID(), spanId, entryEdgeId: capture.entryEdgeId,
              method: capture.method, route: capture.route, startMs: capture.startMs, endMs,
              httpStatus: reply.statusCode, result: resultFor(request, capture, reply.statusCode),
            }, ...capture.events],
          });
        } catch {
          diagnose('无法写入请求记录');
        }
      }
      done();
    });

    app.addHook('onClose', close);
  }

  return { configure, flush, close };
}
