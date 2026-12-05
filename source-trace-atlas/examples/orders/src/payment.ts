import type { ErrorCode, PaymentScenario } from '@atlas/contracts';

export type PaymentErrorCode = Exclude<ErrorCode, 'internal_error'>;

export class PaymentError extends Error {
  constructor(readonly code: PaymentErrorCode, message: string = code) {
    super(message);
    this.name = 'PaymentError';
  }
}

export interface PaymentAttempt {
  orderId: string;
  sku: string;
  qty: number;
  paymentScenario: PaymentScenario;
  attempt: number;
}

export interface PaymentAdapter {
  charge(input: PaymentAttempt): void | Promise<void>;
}

export interface SimulatedPaymentAdapter extends PaymentAdapter {
  attempts: readonly PaymentAttempt[];
  charges: readonly PaymentAttempt[];
}

export function createPaymentAdapter(): SimulatedPaymentAdapter {
  const attempts: PaymentAttempt[] = [];
  const charges: PaymentAttempt[] = [];

  return {
    attempts,
    charges,
    async charge(input) {
      attempts.push({ ...input });
      if (input.paymentScenario === 'declined') throw new PaymentError('payment_declined');
      if (input.paymentScenario === 'timeout') throw new PaymentError('payment_timeout');
      if (input.paymentScenario === 'retry-success' && input.attempt === 1) {
        throw new PaymentError('payment_not_sent');
      }
      charges.push({ ...input });
    },
  };
}

export function charge(payment: PaymentAdapter, input: PaymentAttempt): void | Promise<void> {
  return payment.charge(input);
}
