/**
 * Which payment rail this frontend build uses, set with VITE_PAYMENT_RAIL at
 * build time ('kora' | 'solana' | 'paypal' | 'none'). Defaults to 'solana'.
 *
 * It is sent to the backend as `X-Payment-Rail` on every request (see lib/api),
 * and 'none' disables payments across the UI and backend while keeping job
 * browsing and lifecycle fully operational.
 */
export type PaymentRail = 'kora' | 'solana' | 'paypal' | 'none'

const VALID_RAILS: readonly PaymentRail[] = ['kora', 'solana', 'paypal', 'none']

export function parsePaymentRail(value: unknown): PaymentRail {
  const cleaned = String(value ?? '').trim().toLowerCase()
  return (VALID_RAILS as readonly string[]).includes(cleaned)
    ? (cleaned as PaymentRail)
    : 'solana'
}

export const PAYMENT_RAIL: PaymentRail = parsePaymentRail(import.meta.env.VITE_PAYMENT_RAIL)
