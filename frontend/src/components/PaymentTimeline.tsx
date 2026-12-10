import { useQuery } from '@tanstack/react-query'
import { ShieldCheck, ArrowDownToLine, ArrowUpFromLine, Undo2, AlertTriangle, Clock } from 'lucide-react'
import api from '@/lib/api'
import { useRail } from '@/lib/config'
import { KIND_LABEL, type JobPayment } from '@/lib/paypal'
import { KORA_KIND_LABEL } from '@/lib/kora'

const STATE_COPY: Record<string, { label: string; tone: string }> = {
  unfunded: { label: 'Not funded yet', tone: 'text-gray-600 dark:text-muted-foreground bg-gray-100 dark:bg-muted' },
  awaiting_approval: { label: 'Awaiting payment confirmation', tone: 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40' },
  underpaid: { label: 'Underpaid — action needed', tone: 'text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40' },
  escrowed: { label: 'Held for job', tone: 'text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40' },
  released: { label: 'Paid to provider', tone: 'text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-950/40' },
  refunded: { label: 'Refunded to client', tone: 'text-purple-700 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/40' },
}

const KIND_ICON: Record<string, typeof ShieldCheck> = {
  order_created: Clock,
  captured: ArrowDownToLine,
  payout_sent: ArrowUpFromLine,
  refunded: Undo2,
  failed: AlertTriangle,
}

const fmt = (n: number | null, cur = 'USD') =>
  n == null ? '' : new Intl.NumberFormat(undefined, { style: 'currency', currency: cur }).format(n)

/**
 * The money's journey for one job, straight from the PayPal ledger: checkout →
 * escrowed → paid out / refunded. Shown in the contract room so both parties can
 * see exactly where the funds are and which PayPal transaction ids back it.
 */
export function PaymentTimeline({ jobId }: { jobId: string }) {
  const { isPayPal, isKora } = useRail()
  const active = isPayPal || isKora
  const { data } = useQuery<JobPayment>({
    queryKey: ['job-payment', jobId],
    queryFn: async () => (await api.get(`/jobs/${jobId}/payment`)).data,
    enabled: active && !!jobId,
    refetchInterval: 15000,
  })

  if (!active || !data || (data.rail !== 'paypal' && data.rail !== 'kora')) return null
  if (isPayPal && data.rail !== 'paypal') return null
  if (isKora && data.rail !== 'kora') return null

  const state = STATE_COPY[data.state] ?? STATE_COPY.unfunded
  const labels = data.rail === 'kora' ? KORA_KIND_LABEL : KIND_LABEL

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3 text-sm dark:border-border dark:bg-card">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-medium">
          <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          {data.rail === 'kora' ? 'Kora payment hold' : 'PayPal escrow'}
        </div>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${state.tone}`}>{state.label}</span>
      </div>

      {data.amount != null && (
        <p className="mt-1 text-xs text-gray-500 dark:text-muted-foreground">
          {fmt(data.amount, data.currency)} {data.currency}
          {data.payout_status ? ` · payout ${data.payout_status.toLowerCase()}` : ''}
        </p>
      )}

      {data.events.length > 0 && (
        <ol className="mt-2 space-y-1.5 border-l border-gray-200 pl-3 dark:border-border">
          {data.events.map((e, i) => {
            const Icon = KIND_ICON[e.kind] ?? Clock
            return (
              <li key={`${e.kind}-${i}`} className="relative text-xs">
                <Icon className="absolute -left-[22px] top-0.5 h-3.5 w-3.5 rounded-full bg-white text-gray-500 dark:text-muted-foreground dark:bg-card" />
                <span className="font-medium">{labels[e.kind] ?? e.kind}</span>
                {e.amount != null && <span className="text-gray-500 dark:text-muted-foreground"> · {fmt(e.amount, e.currency ?? data.currency ?? 'NGN')}</span>}
                {e.paypal_id && (
                  <span className="ml-1 font-mono text-[10px] text-gray-400">{e.paypal_id.slice(0, 14)}</span>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
