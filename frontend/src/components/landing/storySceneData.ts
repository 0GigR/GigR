import type { PaymentRail } from '@/lib/rail'

/**
 * Shared paper-cutout palette matching `.kora/GIGR-PASS5-LANDING-STORY.md` and the Kora mark.
 * Strictly flat shapes on warm paper with ink outlines; zero gradients on drawn objects.
 */
export const CUTOUT_PALETTE = {
  ink: '#060D17',
  paper: '#FAF7F2',
  indigo: '#5B40FF',
  indigoDeep: '#2575FF',
  emerald: '#34D399',
  amber: '#FBBF24',
  slate: '#64748B',
} as const

export type StorySceneKey =
  | 'blackout'
  | 'group-chat'
  | 'speak'
  | 'looks-around'
  | 'asks-permission'
  | 'lights-on'

export interface StorySceneMeta {
  id: string
  key: StorySceneKey
  number: string
  title: string
  caption: string
}

export function getStorySceneMeta(rail: PaymentRail): StorySceneMeta[] {
  const scene6Caption =
    rail === 'kora'
      ? 'Lights on. Kora holds the payment and releases it once approved.'
      : rail === 'paypal'
      ? 'Lights on. Payment is held safely and released once you approve.'
      : 'Lights on. Your technician leaves paid and vouched for the job.'

  return [
    {
      id: 'scene-1-blackout',
      key: 'blackout',
      number: '01',
      title: 'The blackout',
      caption: "Every neighbour's windows are warm, and yours are out.",
    },
    {
      id: 'scene-2-group-chat',
      key: 'group-chat',
      number: '02',
      title: 'The group chat',
      caption: 'Just a borrowed number scribbled down with no record or proof.',
    },
    {
      id: 'scene-3-speak',
      key: 'speak',
      number: '03',
      title: 'Speak to it',
      caption: 'Speak one sentence aloud and the agent turns toward your street.',
    },
    {
      id: 'scene-4-looks-around',
      key: 'looks-around',
      number: '04',
      title: 'It looks around you',
      caption: 'It searched inside your neighbourhood ring, not the whole internet.',
    },
    {
      id: 'scene-5-asks-permission',
      key: 'asks-permission',
      number: '05',
      title: 'It asks permission',
      caption: 'Nothing moves until your hand approves the card.',
    },
    {
      id: 'scene-6-lights-on',
      key: 'lights-on',
      number: '06',
      title: 'Lights on, money moved',
      caption: scene6Caption,
    },
  ]
}
