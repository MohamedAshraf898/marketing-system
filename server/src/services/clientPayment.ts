// The payment status shown on a client's onboarding: not paid, 50% or all of it, with how and when.
// Payments recorded on an order (the payment link, or accounting) set it; an account manager sets it by hand for a transfer.
import { prisma } from '../db';

export const PAYMENT_STATUSES = ['UNPAID', 'HALF', 'FULL'] as const;
export const PAYMENT_METHODS = ['LINK', 'BANK', 'OTHER'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Called when half of an order is recorded as paid. */
export async function paymentFromOrder(clientId: string, part: 'deposit' | 'balance', ref: string, at: Date): Promise<void> {
  await prisma.client.update({
    where: { id: clientId },
    data: { paymentStatus: part === 'deposit' ? 'HALF' : 'FULL', paymentMethod: ref.startsWith('nomod:') ? 'LINK' : 'BANK', paymentAt: at },
  });
}
