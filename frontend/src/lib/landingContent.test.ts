import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { KoraBrandMark } from '@/components/KoraBrandMark'
import { getLandingCopy } from '@/lib/landingContent'

const mockUseRail = vi.fn()

vi.mock('@/lib/config', () => ({
  useRail: () => mockUseRail(),
}))

describe('KoraBrandMark', () => {
  beforeEach(() => {
    mockUseRail.mockReset()
  })

  it('renders the official Kora wordmark when the kora rail is active', () => {
    mockUseRail.mockReturnValue({
      rail: 'kora',
      isKora: true,
      isPayPal: false,
      isSolana: false,
      isNone: false,
    })

    const html = renderToStaticMarkup(React.createElement(KoraBrandMark, { label: 'Powered by' }))
    expect(html).toContain('Powered by')
    expect(html).toContain('/brands/kora.svg')
    expect(html).toContain('/brands/kora-light.svg')
    expect(html).toContain('alt="Kora"')
    expect(html.toLowerCase()).not.toContain('korapay')
  })

  it('disappears completely when VITE_PAYMENT_RAIL is paypal, solana, or none', () => {
    for (const rail of ['paypal', 'solana', 'none'] as const) {
      mockUseRail.mockReturnValue({
        rail,
        isKora: false,
        isPayPal: rail === 'paypal',
        isSolana: rail === 'solana',
        isNone: rail === 'none',
      })
      const html = renderToStaticMarkup(React.createElement(KoraBrandMark, { label: 'Powered by' }))
      expect(html).toBe('')
    }
  })
})

describe('getLandingCopy', () => {
  it('names Kora on the kora rail and removes Kora copy on paypal and none', () => {
    const koraCopy = getLandingCopy('kora')
    expect(koraCopy.subheadline).toContain('Kora')
    expect(koraCopy.paymentHeadline).toBe('No wallet. No gas. No seed phrase.')
    expect(JSON.stringify(koraCopy).toLowerCase()).not.toContain('korapay')

    for (const rail of ['paypal', 'none', 'solana'] as const) {
      const copy = getLandingCopy(rail)
      expect(JSON.stringify(copy).toLowerCase()).not.toContain('kora')
    }
  })

  it('never uses invented marketplace scale stats', () => {
    for (const rail of ['kora', 'paypal', 'none', 'solana'] as const) {
      const serialized = JSON.stringify(getLandingCopy(rail)).toLowerCase()
      expect(serialized).not.toContain('thousands')
      expect(serialized).not.toContain('10,000')
      expect(serialized).not.toContain('100%')
    }
  })
})
