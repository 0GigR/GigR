import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertTriangle, CheckCircle2, Loader2, Lock, X } from 'lucide-react'
import api from '@/lib/api'
import { openKoraModal, type KoraCheckoutInit } from '@/lib/kora'
import { Button } from '@/components/ui/button'

interface KoraCheckoutModalProps {
  checkout: KoraCheckoutInit | null
  jobTitle?: string
  onClose: () => void
  onFunded?: () => void
}

/**
 * In-context payment modal for Kora checkout.
 * Keeps the user inside their current job / message / milestone context cleanly,
 * launches window.Korapay.initialize(...) with no page redirect, and polls the
 * job endpoint briefly after completion so state flips without a manual refresh.
 */
export function KoraCheckoutModal({
  checkout,
  jobTitle,
  onClose,
  onFunded,
}: KoraCheckoutModalProps) {
  const queryClient = useQueryClient()
  const [launching, setLaunching] = useState(false)
  const [polling, setPolling] = useState(false)
  const [statusError, setStatusError] = useState<string | null>(null)

  if (!checkout) return null

  const syncJobState = async () => {
    setPolling(true)
    try {
      for (let i = 0; i < 6; i++) {
        await queryClient.invalidateQueries({ queryKey: ['jobs'] })
        await queryClient.invalidateQueries({ queryKey: ['myJobs'] })
        await queryClient.invalidateQueries({ queryKey: ['myJobsForMessages'] })
        await queryClient.invalidateQueries({ queryKey: ['myActivity'] })
        await queryClient.invalidateQueries({ queryKey: ['job-payment', checkout.job_id] })
        await queryClient.invalidateQueries({ queryKey: ['jobMilestones', checkout.job_id] })
        const { data: job } = await api.get(`/jobs/${checkout.job_id}`)
        if (job?.status === 'funded' || job?.kora_payment_status === 'success' || job?.kora_payment_status === 'overpaid') {
          toast.success('Payment confirmed! Escrow hold is now active.')
          onFunded?.()
          onClose()
          return
        }
        await new Promise((r) => setTimeout(r, 1500))
      }
      onFunded?.()
      onClose()
    } catch {
      onClose()
    } finally {
      setPolling(false)
    }
  }

  const launchKora = async () => {
    setStatusError(null)
    setLaunching(true)
    try {
      await openKoraModal(checkout, {
        onSuccess: () => {
          toast.success('Payment submitted — confirming status...')
          void syncJobState()
        },
        onFailed: () => {
          setStatusError('The payment did not go through. Check your card or bank details and try again.')
        },
        onClose: () => {
          void queryClient.invalidateQueries({ queryKey: ['job-payment', checkout.job_id] })
        },
      })
    } catch (err) {
      setStatusError(
        err instanceof Error
          ? err.message
          : 'Could not launch the Kora checkout modal right now.',
      )
    } finally {
      setLaunching(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Kora Payment Modal"
    >
      <div className="w-full max-w-md rounded-2xl border border-gray-200 dark:border-border bg-white dark:bg-card p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400">
              Confirm Payment
            </p>
            <h3 className="text-lg font-bold text-gray-900 dark:text-foreground">
              {jobTitle || 'Job Escrow Hold'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 dark:hover:bg-muted"
            aria-label="Close payment modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-xl bg-gray-50 dark:bg-muted/50 p-3.5 space-y-1.5 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-gray-500 dark:text-muted-foreground">Authoritative price</span>
            <span className="text-lg font-bold text-gray-900 dark:text-foreground">
              {new Intl.NumberFormat('en-NG', { style: 'currency', currency: checkout.currency }).format(checkout.amount)}
            </span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-gray-500 dark:text-muted-foreground">Reference</span>
            <code className="font-mono text-gray-600 dark:text-muted-foreground">{checkout.reference}</code>
          </div>
        </div>

        {checkout.provider_payout_verified ? (
          <p className="flex items-center gap-1.5 text-xs text-green-700 dark:text-green-400">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            Provider payout account is verified for automatic payout on completion.
          </p>
        ) : (
          <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            Provider has not verified their bank details yet. Funds stay held in Gigr until they verify and you release.
          </p>
        )}

        {statusError && (
          <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
            {statusError}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={onClose} disabled={launching || polling}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={launchKora}
            disabled={launching || polling}
            className="bg-black text-white hover:bg-gray-800 dark:bg-white dark:text-black"
          >
            {launching || polling ? (
              <><Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> {polling ? 'Confirming...' : 'Opening...'}</>
            ) : (
              <><Lock className="w-4 h-4 mr-1.5" /> Pay Now</>
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}
