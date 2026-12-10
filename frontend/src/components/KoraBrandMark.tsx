import { useRail } from '@/lib/config'

export interface KoraBrandMarkProps {
  /** Short prefix shown before the Kora wordmark (e.g. "Powered by"). */
  label?: string
  /** Surface tone: "light" = dark wordmark, "dark" = white wordmark, "auto" = follows theme. */
  tone?: 'auto' | 'light' | 'dark'
  size?: 'sm' | 'md'
  className?: string
}

/**
 * Official Kora brand mark pill. Renders nothing when the active payment rail
 * is not `kora`, so switching `VITE_PAYMENT_RAIL` removes all Kora marks cleanly.
 */
export function KoraBrandMark({
  label = 'Powered by',
  tone = 'auto',
  size = 'sm',
  className = '',
}: KoraBrandMarkProps) {
  const { isKora } = useRail()
  if (!isKora) return null

  const imgHeight = size === 'md' ? 'h-6' : 'h-5'
  const badgeClasses =
    tone === 'dark'
      ? 'border-white/15 bg-white/10 text-gray-200'
      : tone === 'light'
      ? 'border-gray-200 bg-white text-gray-600'
      : 'border-gray-200 dark:border-border bg-white/95 dark:bg-card text-gray-600 dark:text-muted-foreground'

  return (
    <span
      data-testid="kora-brand-mark"
      className={`inline-flex items-center gap-2.5 rounded-full border px-3.5 py-1.5 shadow-sm ${badgeClasses} ${className}`}
    >
      {label && (
        <span className="text-xs font-medium tracking-tight">{label}</span>
      )}
      {tone === 'dark' ? (
        <img
          src="/brands/kora-light.svg"
          alt="Kora"
          className={`${imgHeight} w-auto select-none`}
        />
      ) : tone === 'light' ? (
        <img
          src="/brands/kora.svg"
          alt="Kora"
          className={`${imgHeight} w-auto select-none`}
        />
      ) : (
        <>
          <img
            src="/brands/kora.svg"
            alt="Kora"
            className={`${imgHeight} w-auto select-none dark:hidden`}
          />
          <img
            src="/brands/kora-light.svg"
            alt="Kora"
            className={`${imgHeight} w-auto select-none hidden dark:block`}
          />
        </>
      )}
    </span>
  )
}
