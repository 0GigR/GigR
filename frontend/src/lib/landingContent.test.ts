import React from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { KoraBrandMark } from '@/components/KoraBrandMark'
import { AgentHeroDemo } from '@/components/landing/AgentHeroDemo'
import LandingPage from '@/pages/LandingPage'
import { LIVE_AGENT_TRANSCRIPT, getLandingCopy } from '@/lib/landingContent'

const mockUseRail = vi.fn()

vi.mock('@/lib/config', () => ({
  useRail: () => mockUseRail(),
}))

vi.mock('@/store/authStore', () => ({
  useAuthStore: () => ({
    user: null,
    login: vi.fn(),
    register: vi.fn(),
    googleAuth: vi.fn(),
  }),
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

describe('AgentHeroDemo and live transcript', () => {
  it('keeps the hero sentence composer while removing the dark Interactive Agent Walkthrough panel', () => {
    const html = renderToStaticMarkup(React.createElement(AgentHeroDemo, { onOpenAuth: () => {} }))
    expect(html).toContain('Describe what you need done')
    expect(html).toContain('Ask Agent')
    expect(html).not.toContain('Interactive Agent Walkthrough')
    expect(html).not.toContain('bg-gray-950')
  })

  it('provides the trimmed real live agent run exchanges without mocked payment steps', () => {
    expect(LIVE_AGENT_TRANSCRIPT.endpoint).toBe('POST /api/v1/ai/command')
    expect(LIVE_AGENT_TRANSCRIPT.exchanges.length).toBeGreaterThanOrEqual(3)
    expect(LIVE_AGENT_TRANSCRIPT.exchanges.length).toBeLessThanOrEqual(4)
    expect(LIVE_AGENT_TRANSCRIPT.shortlist).toHaveLength(2)
  })
})

describe('LandingPage story assembly and rail toggle', () => {
  beforeEach(() => {
    mockUseRail.mockReset()
  })

  it('renders all six scenes, real map captures, and Kora branding when rail=kora', () => {
    mockUseRail.mockReturnValue({
      rail: 'kora',
      isKora: true,
      isPayPal: false,
      isSolana: false,
      isNone: false,
    })

    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(LandingPage)),
    )
    expect(html).toContain('SCENE 01')
    expect(html).toContain('SCENE 06')
    expect(html).toContain('/landing/map-desktop-1440.png')
    expect(html).toContain('/landing/map-mobile-390.png')
    expect(html).toContain('/brands/kora.svg')
    expect(html).not.toContain('Interactive Agent Walkthrough')
    expect(html).not.toContain('bg-gray-950')
  })

  it('removes every Kora mark and mention when VITE_PAYMENT_RAIL=paypal or none', () => {
    for (const rail of ['paypal', 'none'] as const) {
      mockUseRail.mockReturnValue({
        rail,
        isKora: false,
        isPayPal: rail === 'paypal',
        isSolana: false,
        isNone: rail === 'none',
      })
      const html = renderToStaticMarkup(
        React.createElement(MemoryRouter, null, React.createElement(LandingPage)),
      )
      expect(html.toLowerCase()).not.toContain('kora')
      expect(html).not.toContain('/brands/kora')
    }
  })
})
