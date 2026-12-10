import { useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'

export const NO_PAYMENT_RAIL_MESSAGE =
  'Payments are not configured on this build. Job posting, applying, and completion remain available.'

/**
 * Payment button rendered when VITE_PAYMENT_RAIL=none.
 * Keeps the payment step visible and explains plainly why money cannot move,
 * rather than hiding the control or leaving a disabled button with no context.
 */
export function NoRailPaymentButton({
  label = 'Fund Escrow',
  size = 'sm',
  className = '',
}: {
  label?: string
  size?: 'sm' | 'default' | 'lg' | 'icon'
  className?: string
}) {
  const [expanded, setExpanded] = useState(false)

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <Button
        type="button"
        size={size}
        variant="outline"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className={`border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100/80 dark:hover:bg-amber-950/50 ${className}`}
      >
        <ShieldAlert className="w-3.5 h-3.5 mr-1.5 shrink-0" />
        <span>{label}</span>
      </Button>
      <p className="text-[11px] text-amber-800 dark:text-amber-300 leading-snug max-w-xs">
        {NO_PAYMENT_RAIL_MESSAGE}
      </p>
    </div>
  )
}
