import api from '@/lib/api'

export interface KoraCheckoutInit {
  mode: 'modal'
  rail: 'kora'
  job_id: string
  milestone_id?: string
  reference: string
  amount: number
  currency: string
  public_key: string | null
  customer: {
    name: string
    email: string
  }
  notification_url?: string | null
  provider_payout_verified: boolean
  metadata?: Record<string, string>
}

export interface KoraBank {
  name: string
  code: string
  slug?: string
}

export interface KoraMobileOperator {
  name: string
  slug: string
}

export interface KoraPayoutVerifyBody {
  payout_type: 'bank_account' | 'mobile_money'
  bank_code?: string
  bank_name?: string
  account_number?: string
  bank_country: string
  currency: string
  mobile_operator?: string
  mobile_number?: string
}

declare global {
  interface Window {
    Korapay?: {
      initialize: (opts: {
        key: string
        reference: string
        amount: number
        currency: string
        customer: { name: string; email: string }
        notification_url?: string
        metadata?: Record<string, string>
        onClose?: () => void
        onSuccess?: (data: unknown) => void
        onFailed?: (data: unknown) => void
      }) => void
    }
  }
}

const KORA_SCRIPT_URL =
  'https://korablobstorage.blob.core.windows.net/modal-bucket/korapay-collections.min.js'

export async function startKoraCheckout(
  jobId: string,
  submittedAmount?: number,
): Promise<KoraCheckoutInit> {
  const body = submittedAmount !== undefined ? { amount: submittedAmount } : undefined
  const { data } = await api.post<KoraCheckoutInit>(`/jobs/${jobId}/kora/checkout`, body)
  return data
}

export async function startKoraMilestoneCheckout(
  jobId: string,
  milestoneId: string,
): Promise<KoraCheckoutInit> {
  const { data } = await api.post<KoraCheckoutInit>(
    `/jobs/${jobId}/milestones/${milestoneId}/kora/checkout`,
  )
  return data
}

export async function fetchKoraBanks(country = 'NG'): Promise<KoraBank[]> {
  const { data } = await api.get<{ banks: KoraBank[] }>('/payments/kora/banks', {
    params: { country },
  })
  return Array.isArray(data?.banks) ? data.banks : []
}

export async function fetchKoraMobileMoney(country = 'GH'): Promise<KoraMobileOperator[]> {
  const { data } = await api.get<{ operators: KoraMobileOperator[] }>('/payments/kora/mobile-money', {
    params: { country },
  })
  return Array.isArray(data?.operators) ? data.operators : []
}

export async function verifyKoraPayoutAccount(body: KoraPayoutVerifyBody) {
  const { data } = await api.post('/users/me/payout-account/verify', body)
  return data
}

export function ensureKoraScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Kora checkout is only available in a browser.'))
  }
  if (window.Korapay && typeof window.Korapay.initialize === 'function') {
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${KORA_SCRIPT_URL}"]`) as HTMLScriptElement | null
    const script = existing || document.createElement('script')
    const onDone = () => {
      if (window.Korapay && typeof window.Korapay.initialize === 'function') {
        resolve()
      } else {
        reject(new Error('Kora checkout script loaded without Korapay.initialize.'))
      }
    }
    const onErr = () => reject(new Error('Could not load the Kora checkout modal script. Check your network connection and try again.'))
    script.addEventListener('load', onDone, { once: true })
    script.addEventListener('error', onErr, { once: true })
    if (!existing) {
      script.src = KORA_SCRIPT_URL
      script.async = true
      document.head.appendChild(script)
    }
  })
}

export async function openKoraModal(
  checkout: KoraCheckoutInit,
  callbacks?: {
    onSuccess?: (data: unknown) => void
    onClose?: () => void
    onFailed?: (data: unknown) => void
  },
): Promise<void> {
  if (!checkout.public_key) {
    throw new Error(
      'Kora checkout is not configured on this build. Set KORA_PUBLIC_KEY and KORA_SECRET_KEY to enable payments.',
    )
  }
  await ensureKoraScript()
  window.Korapay!.initialize({
    key: checkout.public_key,
    reference: checkout.reference,
    amount: checkout.amount,
    currency: checkout.currency,
    customer: checkout.customer,
    notification_url: checkout.notification_url || undefined,
    metadata: checkout.metadata,
    onSuccess: callbacks?.onSuccess,
    onClose: callbacks?.onClose,
    onFailed: callbacks?.onFailed,
  })
}

export const KORA_KIND_LABEL: Record<string, string> = {
  order_created: 'Checkout prepared',
  captured: 'Collected via Kora',
  payout_sent: 'Paid to provider',
  refunded: 'Refunded to client',
  failed: 'Needs attention',
  webhook: 'Kora event',
}
