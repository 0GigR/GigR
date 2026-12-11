import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { KoraBrandMark } from '@/components/KoraBrandMark'
import { AgentHeroDemo } from '@/components/landing/AgentHeroDemo'
import { NEIGHBOUR_CONVERSATION_BUBBLES, getLandingCopy } from '@/lib/landingContent'

const mockUseRail = vi.fn()

vi.mock('@/lib/config', () => ({
  useRail: () => mockUseRail(),
}))

const BANNED_JARGON =
  /\b(tool call|function|query|parameter|radius_km|json|api|endpoint|status:\s*completed|escrow|settlement|wallet|gas|seed phrase|dapp|on-chain|smart contract|payment rail)\b/i

const BANNED_COLOURS = /(indigo|violet|emerald|amber|sky-|blue-)/i

describe('KoraBrandMark', () => {
  beforeEach(() => {
    mockUseRail.mockReset()
  })

  it('renders the official Kora mark when the kora option is active', () => {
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
    for (const mode of ['paypal', 'solana', 'none'] as const) {
      mockUseRail.mockReturnValue({
        rail: mode,
        isKora: false,
        isPayPal: mode === 'paypal',
        isSolana: mode === 'solana',
        isNone: mode === 'none',
      })
      const html = renderToStaticMarkup(React.createElement(KoraBrandMark, { label: 'Powered by' }))
      expect(html).toBe('')
    }
  })
})

describe('getLandingCopy', () => {
  it('names Kora on the kora mode, removes Kora on others, and stays free of jargon', () => {
    const koraCopy = getLandingCopy('kora')
    expect(koraCopy.subheadline).toContain('Kora')
    expect(koraCopy.paymentHeadline).toBe('You pay when the work is done.')
    expect(JSON.stringify(koraCopy)).not.toMatch(BANNED_JARGON)
    expect(JSON.stringify(koraCopy).toLowerCase()).not.toContain('korapay')

    for (const mode of ['paypal', 'none', 'solana'] as const) {
      const copy = getLandingCopy(mode)
      const serialized = JSON.stringify(copy)
      expect(serialized.toLowerCase()).not.toContain('kora')
      expect(serialized).not.toMatch(BANNED_JARGON)
    }
  })

  it('never uses invented marketplace scale counts', () => {
    for (const mode of ['kora', 'paypal', 'none', 'solana'] as const) {
      const serialized = JSON.stringify(getLandingCopy(mode)).toLowerCase()
      expect(serialized).not.toContain('thousands')
      expect(serialized).not.toContain('10,000')
      expect(serialized).not.toContain('100%')
    }
  })
})

describe('AgentHeroDemo and plain conversation bubbles', () => {
  it('keeps the editable hero sentence composer in strict monochrome without dark boxes or jargon', () => {
    const html = renderToStaticMarkup(React.createElement(AgentHeroDemo, { onOpenAuth: () => {} }))
    expect(html).toContain('Tell Gigr what you need')
    expect(html).toContain('Ask Gigr')
    expect(html).not.toContain('Interactive Agent Walkthrough')
    expect(html).not.toMatch(BANNED_COLOURS)
    expect(html).not.toMatch(BANNED_JARGON)
  })

  it('writes the speech bubbles in everyday speech with no jargon', () => {
    expect(NEIGHBOUR_CONVERSATION_BUBBLES).toHaveLength(3)
    const serialized = JSON.stringify(NEIGHBOUR_CONVERSATION_BUBBLES)
    expect(serialized).not.toMatch(BANNED_JARGON)
    expect(serialized).toContain('Tunde')
    expect(serialized).toContain('18,000 naira')
  })
})
