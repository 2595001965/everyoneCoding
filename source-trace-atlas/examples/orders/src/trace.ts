import type { ErrorCode, RunResult } from '@atlas/contracts';
import { createTracing } from '@atlas/tracing';
import type { TracingOptions } from '@atlas/tracing';
import { PaymentError } from './payment.js';

const ordersTraceRequirements = {
  entries: ['POST /orders', 'GET /inventory/:sku'],
  callSiteIds: ['orders.auditReserved', 'orders.charge', 'orders.releaseStock', 'orders.auditConfirmed', 'inventory.lookup'],
  branchIds: ['orders.stockAvailable', 'orders.retryPayment', 'orders.paymentDeclined', 'orders.paymentPending'],
};

function classifyOrdersError(error: unknown): ErrorCode {
  return error instanceof PaymentError ? error.code : 'internal_error';
}

const orderResults: Partial<Record<number, RunResult>> = {
  201: 'confirmed', 202: 'payment_pending', 402: 'payment_failed', 409: 'rejected',
};

const classifyOrdersResult: NonNullable<TracingOptions['classifyResult']> = ({ method, route, httpStatus }) => {
  if ([400, 413, 415, 422].includes(httpStatus)) return 'invalid_request';
  if (method === 'POST' && route === '/orders') return orderResults[httpStatus] ?? 'error';
  if (method === 'GET' && route === '/inventory/:sku') {
    if (httpStatus === 404) return 'not_found';
    if (httpStatus === 200) return 'inventory';
  }
  return 'error';
};

export function createOrdersTracing(options: Omit<TracingOptions, 'required' | 'classifyError' | 'classifyResult'>) {
  return createTracing({ ...options, required: ordersTraceRequirements, classifyError: classifyOrdersError, classifyResult: classifyOrdersResult });
}
