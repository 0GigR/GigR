import { describe, expect, it, vi } from 'vitest'
import { openKoraModal, type KoraCheckoutInit } from './kora'

const SAMPLE_CHECKOUT: KoraCheckoutInit = {
  mode: 'modal',
  rail: 'kora',
  job_id: 'job-123',
  reference: 'gigr-job-123',
  amount: 15000,
  currency: 'NGN',
  public_key: 'pk_test_12345',
  customer: { name: 'Ada Client', email: 'ada@example.com' },
  notification_url: 'https://api.example.com/api/v1/payments/kora/webhook',
  provider_payout_verified: true,
  metadata: { job_id: 'job-123' },
}

describe('kora client helper', () => {
  it('invokes window.Korapay.initialize in-page without navigating away', async () => {
    const initialize = vi.fn()
    Reflect.set(globalThis, 'window', { Korapay: { initialize } })
    await openKoraModal(SAMPLE_CHECKOUT)
    expect(initialize).toHaveBeenCalledTimes(1)
    expect(initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'pk_test_12345',
        reference: 'gigr-job-123',
        amount: 15000,
        currency: 'NGN',
      }),
    )
    Reflect.deleteProperty(globalThis, 'window')
  })

  it('throws a clear configuration sentence when public_key is missing', async () => {
    Reflect.set(globalThis, 'window', { Korapay: { initialize: vi.fn() } })
    await expect(
      openKoraModal({ ...SAMPLE_CHECKOUT, public_key: null }),
    ).rejects.toThrow(/KORA_PUBLIC_KEY/)
    Reflect.deleteProperty(globalThis, 'window')
  })
})
