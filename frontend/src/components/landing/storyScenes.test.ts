import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  SceneAsksPermission,
  SceneBlackout,
  SceneGroupChat,
  SceneLightsOnPaid,
  SceneLooksAround,
  SceneSpeakToAgent,
} from './StoryScenes'
import { MONO_PALETTE, getStorySceneMeta } from './storySceneData'

const ALLOWED_HEX = new Set(Object.values(MONO_PALETTE).map((h) => h.toUpperCase()))

const BANNED_JARGON =
  /\b(tool call|function|query|parameter|radius_km|json|api|endpoint|status:\s*completed|escrow|settlement|wallet|gas|seed phrase|dapp|on-chain|smart contract|payment rail)\b/i

describe('Pass 6 Monochrome StoryScenes', () => {
  const scenes = [
    { name: 'scene-1-blackout', Component: SceneBlackout },
    { name: 'scene-2-group-chat', Component: SceneGroupChat },
    { name: 'scene-3-speak', Component: SceneSpeakToAgent },
    { name: 'scene-4-looks-around', Component: SceneLooksAround },
    { name: 'scene-5-asks-permission', Component: SceneAsksPermission },
    { name: 'scene-6-lights-on', Component: SceneLightsOnPaid },
  ]

  it('renders crisp inline SVGs using strictly the 5 monochrome hex tones without colour gradients', () => {
    for (const { Component } of scenes) {
      const html = renderToStaticMarkup(React.createElement(Component))
      expect(html).toContain('<svg')
      expect(html).toContain('viewBox="0 0 420 270"')
      expect(html.toLowerCase()).not.toContain('lineargradient')
      expect(html.toLowerCase()).not.toContain('radialgradient')

      const hexMatches = html.match(/#[0-9a-fA-F]{6}/g) ?? []
      expect(hexMatches.length).toBeGreaterThan(0)
      for (const hex of hexMatches) {
        expect(ALLOWED_HEX.has(hex.toUpperCase())).toBe(true)
      }
    }
  })

  it('keeps captions single-line, <= 12 words, plain-spoken, emoji-free, and rail-gated', () => {
    for (const rail of ['kora', 'paypal', 'none'] as const) {
      const list = getStorySceneMeta(rail)
      expect(list).toHaveLength(6)
      for (const scene of list) {
        expect(scene.caption).not.toContain('\n')
        const wordCount = scene.caption.trim().split(/\s+/).length
        expect(wordCount).toBeLessThanOrEqual(12)
        expect(scene.caption).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u)
        expect(`${scene.title} ${scene.caption} ${scene.story}`).not.toMatch(BANNED_JARGON)
      }
      const combined = list.map((s) => `${s.title} ${s.caption} ${s.story}`).join(' ').toLowerCase()
      if (rail === 'kora') {
        expect(combined).toContain('kora')
      } else {
        expect(combined).not.toContain('kora')
      }
    }
  })
})
