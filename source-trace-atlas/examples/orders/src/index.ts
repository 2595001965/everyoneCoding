import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { paymentScenarios } from '@atlas/contracts';
import type { PaymentScenario } from '@atlas/contracts';
import { at, decision } from '@atlas/probes';
import { audit, createAuditLog } from './audit.js';
import type { AuditLog } from './audit.js';
import { confirmStock, createInventory, lookupInventory, releaseStock, reserveStock } from './inventory.js';
import type { InventoryRepository } from './inventory.js';
import { charge, createPaymentAdapter, PaymentError } from './payment.js';
import type { PaymentAdapter } from './payment.js';

export { createAuditLog } from './audit.js';
export type { AuditEvent, AuditLog, InMemoryAuditLog } from './audit.js';
export { createInventory } from './inventory.js';
export type { InventoryItem, InventoryRepository } from './inventory.js';
export { createPaymentAdapter, PaymentError } from './payment.js';
export type { PaymentAdapter, PaymentAttempt, PaymentErrorCode, SimulatedPaymentAdapter } from './payment.js';
export { createOrdersTracing } from './trace.js';

export interface OrderInput {
  sku: string;
  qty: number;
  paymentScenario: PaymentScenario;
}

export type OrderStatus = 'confirmed' | 'rejected' | 'payment_failed' | 'payment_pending';

export interface OrderResponse {
  orderId: string;
  status: OrderStatus;
}

export interface OrdersOptions {
  inventory?: InventoryRepository;
  payment?: PaymentAdapter;
  audit?: AuditLog;
  configure?: (app: FastifyInstance) => void;
}

const orderBody = {
  type: 'object',
  required: ['sku', 'qty', 'paymentScenario'],
  properties: {
    sku: { type: 'string', minLength: 1 },
    qty: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    paymentScenario: { type: 'string', enum: paymentScenarios },
  },
};

export function createOrdersApp(options: OrdersOptions = {}) {
  const inventory = options.inventory ?? createInventory();
  const payment = options.payment ?? createPaymentAdapter();
  const auditLog = options.audit ?? createAuditLog();
  const app = Fastify({ ajv: { customOptions: { coerceTypes: false } } });

  options.configure?.(app);
  app.post<{ Body: OrderInput }>('/orders', { schema: { body: orderBody } }, placeOrder);
  app.get<{ Params: { sku: string } }>('/inventory/:sku', readInventory);

  async function placeOrder(request: FastifyRequest<{ Body: OrderInput }>, reply: FastifyReply) {
    const { sku, qty, paymentScenario } = request.body;
    const orderId = randomUUID();
    const stockAvailable = reserveStock(inventory, sku, qty);

    if (decision('orders.stockAvailable', stockAvailable)) {
      at('orders.auditReserved', () => audit(auditLog, { orderId, sku, qty, action: 'reserved' }));
      try {
        for (let attempt = 1; ; attempt += 1) {
          try {
            await at('orders.charge', () => charge(payment, { orderId, sku, qty, paymentScenario, attempt }));
            break;
          } catch (error) {
            const retry = attempt === 1 && error instanceof PaymentError && error.code === 'payment_not_sent';
            if (decision('orders.retryPayment', retry)) continue;
            throw error;
          }
        }
      } catch (error) {
        const paymentDeclined = error instanceof PaymentError && error.code === 'payment_declined';
        if (decision('orders.paymentDeclined', paymentDeclined)) {
          at('orders.releaseStock', () => releaseStock(inventory, sku, qty));
          return sendOrder(reply, 402, orderId, 'payment_failed');
        }
        const paymentPending = error instanceof PaymentError && error.code === 'payment_timeout';
        if (decision('orders.paymentPending', paymentPending)) {
          return sendOrder(reply, 202, orderId, 'payment_pending');
        }
        throw error;
      }

      confirmStock(inventory, sku, qty);
      at('orders.auditConfirmed', () => audit(auditLog, { orderId, sku, qty, action: 'confirmed' }));
      return sendOrder(reply, 201, orderId, 'confirmed');
    }
    return sendOrder(reply, 409, orderId, 'rejected');
  }

  async function readInventory(request: FastifyRequest<{ Params: { sku: string } }>, reply: FastifyReply) {
    const item = at('inventory.lookup', () => lookupInventory(inventory, request.params.sku));
    if (!item) return reply.code(404).send({ status: 'not_found' });
    return reply.code(200).send(item);
  }

  return { app, inventory, payment, audit: auditLog, close: () => app.close() };
}

function sendOrder(reply: FastifyReply, code: number, orderId: string, status: OrderStatus) {
  const body: OrderResponse = { orderId, status };
  return reply.code(code).send(body);
}
