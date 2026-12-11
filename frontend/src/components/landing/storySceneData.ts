import type { PaymentRail } from '@/lib/rail'

/**
 * Monochrome ink-on-paper palette for the story illustrations and landing page.
 */
export const MONO_PALETTE = {
  ink: '#0A0A0A',
  paper: '#FFFFFF',
  muted: '#6B6B6B',
  hairline: '#E5E5E5',
  wash: '#F5F5F5',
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
  story: string
}

export function getStorySceneMeta(rail: PaymentRail): StorySceneMeta[] {
  const scene6Caption =
    rail === 'kora'
      ? 'Lights back on. Kora holds the pay until work finishes.'
      : rail === 'paypal'
      ? 'Lights back on. The pay waits until work finishes.'
      : 'Lights back on. Work finishes with a clear receipt.'

  const scene6Story =
    rail === 'kora'
      ? 'When the electrician fixes the fault and you say done, Kora moves the money straight to their account and saves a receipt for both of you.'
      : 'When the electrician fixes the fault and you say done, the job closes cleanly and leaves a receipt for both of you.'

  return [
    {
      id: 'scene-1-blackout',
      key: 'blackout',
      number: '01',
      title: 'Lights go out',
      caption: 'Your neighbours have light, and yours are out.',
      story:
        'You get home in the evening. Every window on your street is lit except yours. Something broke, and you do not know any electrician nearby.',
    },
    {
      id: 'scene-2-group-chat',
      key: 'group-chat',
      number: '02',
      title: 'Asking around',
      caption: 'A borrowed number on paper has no proof behind it.',
      story:
        'People drop half-answers in group chats. You end up with a phone number on paper, no photos of past jobs, and good workers two streets away stay unseen.',
    },
    {
      id: 'scene-3-speak',
      key: 'speak',
      number: '03',
      title: 'Say what happened',
      caption: 'Speak once, and Gigr turns to look down your street.',
      story:
        'Instead of guessing, open Gigr and speak or type in plain words what broke. It hears what you need and checks your street.',
    },
    {
      id: 'scene-4-looks-around',
      key: 'looks-around',
      number: '04',
      title: 'Checking your street',
      caption: 'It searches your own area, not the whole internet.',
      story:
        'Gigr looks inside your neighbourhood circle and picks out the closest electricians with real work history near you.',
    },
    {
      id: 'scene-5-asks-permission',
      key: 'asks-permission',
      number: '05',
      title: 'Asking you first',
      caption: 'Nothing moves until your hand taps yes on the card.',
      story:
        'Gigr never calls anyone or spends a naira behind your back. It holds the choice card up to you and waits for your yes.',
    },
    {
      id: 'scene-6-lights-on',
      key: 'lights-on',
      number: '06',
      title: 'Lights back on',
      caption: scene6Caption,
      story: scene6Story,
    },
  ]
}
