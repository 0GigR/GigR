import type { PaymentRail } from '@/lib/rail'

export interface LandingCopy {
  subheadline: string
  paymentHeadline: string
  paymentLead: string
  paymentLines: string[]
  paymentBullets: { title: string; detail: string }[]
  ctaHighlight: string
  howStepTwoTitle: string
  howStepTwoDesc: string
  step4ConfirmLabel: string
  step4StatusBadge: string
}

/**
 * Plain-spoken copy for LandingPage with zero technical jargon.
 * Keeps Kora wording strictly gated behind `mode === 'kora'` so switching
 * `VITE_PAYMENT_RAIL=paypal` or `none` removes every Kora mention and mark.
 */
export function getLandingCopy(mode: PaymentRail): LandingCopy {
  if (mode === 'kora') {
    return {
      subheadline:
        'Say what broke in plain words. Gigr finds a real worker nearby, checks with you first, and settles cleanly with Kora.',
      paymentHeadline: 'You pay when the work is done.',
      paymentLead: 'Held and paid straight to your worker with Kora once you say the job is done.',
      paymentLines: [
        'You pay when the work is done.',
        'The money is held until you say it is finished.',
        'The electrician gets a receipt. You get a receipt.',
      ],
      paymentBullets: [
        {
          title: 'Pay right on the job page',
          detail: 'Confirm by card, bank transfer, or mobile money without leaving the job you opened.',
        },
        {
          title: 'Held until you check the work',
          detail: 'The money waits safely until your lights come back on and you tap finished.',
        },
        {
          title: 'Two receipts, clear record',
          detail: 'Your worker gets paid to their verified bank account and keeps proof of the job.',
        },
      ],
      ctaHighlight: 'Paid only when you say done',
      howStepTwoTitle: 'Money waits until you approve',
      howStepTwoDesc:
        'Your money stays held until the lights come back on and you confirm the job is finished.',
      step4ConfirmLabel: 'Pay with Kora when ready',
      step4StatusBadge: 'Ready when you say yes',
    }
  }

  if (mode === 'paypal') {
    return {
      subheadline:
        'Say what broke in plain words. Gigr finds a real worker nearby, checks with you first, and handles the job cleanly.',
      paymentHeadline: 'You pay when the work is done.',
      paymentLead: 'The money waits safely until the work is finished and you confirm it.',
      paymentLines: [
        'You pay when the work is done.',
        'The money is held until you say it is finished.',
        'The electrician gets a receipt. You get a receipt.',
      ],
      paymentBullets: [
        {
          title: 'Approve the price upfront',
          detail: 'You see the price before anyone starts walking to your street.',
        },
        {
          title: 'Held until you check the work',
          detail: 'Your money waits until the repair is tested and you tap finished.',
        },
        {
          title: 'Two receipts, clear record',
          detail: 'Both you and your worker keep a real record of completed work.',
        },
      ],
      ctaHighlight: 'Paid only when you say done',
      howStepTwoTitle: 'Held until you approve',
      howStepTwoDesc:
        'Your money waits until the job is finished and you confirm everything works.',
      step4ConfirmLabel: 'Continue to job',
      step4StatusBadge: 'Ready when you say yes',
    }
  }

  return {
    subheadline:
      'Say what broke in plain words. Gigr finds a real worker nearby, checks with you first, and saves a clear job record.',
    paymentHeadline: 'Clear terms before anyone starts.',
    paymentLead: 'Agree on the work and the price upfront, then leave a verified street vouch when finished.',
    paymentLines: [
      'Agree the price before work starts.',
      'See real jobs the worker finished nearby.',
      'Leave a clear receipt and review when done.',
    ],
    paymentBullets: [
      {
        title: 'Agree the price first',
        detail: 'No surprises when the worker arrives at your door.',
      },
      {
        title: 'See nearby street work',
        detail: 'Pick someone whose previous jobs actually happened in your area.',
      },
      {
        title: 'Proof left behind',
        detail: 'Every finished repair stays tied to the person who fixed it.',
      },
    ],
    ctaHighlight: 'Clear local agreement',
    howStepTwoTitle: 'Agree scope and price first',
    howStepTwoDesc:
      'Check the price upfront, watch progress cleanly, and confirm when your lights are back on.',
    step4ConfirmLabel: 'Confirm agreement',
    step4StatusBadge: 'Ready when you say yes',
  }
}

export interface HeroPromptPreset {
  id: string
  prompt: string
  searchHint: string
  candidates: {
    id: string
    name: string
    serviceTitle: string
    area: string
    travelTime: string
    priceText: string
    note: string
  }[]
}

export const HERO_PROMPT_PRESETS: HeroPromptPreset[] = [
  {
    id: 'blackout',
    prompt: 'My neighbours have light and mine are out.',
    searchHint: 'electrician',
    candidates: [
      {
        id: 'tunde-electrician',
        name: 'Tunde Adeyemi',
        serviceTitle: 'Circuit Breaker & Blackout Repairs',
        area: 'Yaba & Akoka',
        travelTime: 'About 10 minutes away',
        priceText: '18,000 naira',
        note: 'Past blackout jobs recorded on your street',
      },
      {
        id: 'kemi-electrician',
        name: 'Kemi Olatunji',
        serviceTitle: 'Home Wiring & Inverter Setup',
        area: 'Yaba',
        travelTime: 'About 12 minutes away',
        priceText: '22,000 naira',
        note: 'Available tonight for power faults',
      },
    ],
  },
  {
    id: 'plumbing',
    prompt: 'My kitchen sink pipe is leaking this evening.',
    searchHint: 'plumber',
    candidates: [
      {
        id: 'tunde-plumber',
        name: 'Tunde B.',
        serviceTitle: 'Pipe & Sink Leak Repair',
        area: 'Surulere',
        travelTime: 'About 12 minutes away',
        priceText: '22,000 naira',
        note: 'Same-evening slots open',
      },
      {
        id: 'chidi-plumber',
        name: 'Chidi K.',
        serviceTitle: 'Tap & Drain Repair',
        area: 'Yaba',
        travelTime: 'About 15 minutes away',
        priceText: '25,000 naira',
        note: 'Brings spare seals and tools',
      },
    ],
  },
  {
    id: 'phone-repair',
    prompt: 'Fix a cracked phone screen near Lekki today.',
    searchHint: 'phone repair',
    candidates: [
      {
        id: 'kosi-phone',
        name: 'Kosi A.',
        serviceTitle: 'Same-day Phone Screen & Battery Repair',
        area: 'Lekki Phase 1',
        travelTime: 'About 10 minutes away',
        priceText: '45,000 naira',
        note: 'Verified street reviews',
      },
      {
        id: 'sadiq-phone',
        name: 'Sadiq M.',
        serviceTitle: 'Screen Replacement & Checks',
        area: 'Victoria Island',
        travelTime: 'About 18 minutes away',
        priceText: '48,000 naira',
        note: 'Pickup or home visit',
      },
    ],
  },
]

export interface ConversationSpeechLine {
  id: string
  speaker: 'You say' | 'It answers'
  text: string
}

/**
 * Plain speech-bubble conversation from a real Yaba blackout lookup.
 * Every sentence is written for an everyday neighbour walking down the street.
 */
export const NEIGHBOUR_CONVERSATION_BUBBLES: ConversationSpeechLine[] = [
  {
    id: 'ask',
    speaker: 'You say',
    text: '"My neighbours have light and mine are out."',
  },
  {
    id: 'reply',
    speaker: 'It answers',
    text: '"I found two electricians near you. Tunde does blackout repairs, 18,000 naira, about 10 minutes away. Should I ask him to come?"',
  },
  {
    id: 'yes',
    speaker: 'You say',
    text: '"Yes."',
  },
]

export const REAL_ELECTRICIAN_CARDS = [
  {
    name: 'Tunde Adeyemi',
    title: 'Circuit Breaker & Blackout Diagnostics',
    priceText: '18,000 naira',
    areaNote: 'About 10 minutes away · Yaba and Akoka',
  },
  {
    name: 'Kemi Olatunji',
    title: '24/7 Residential Electrician & Inverter Setup',
    priceText: '22,000 naira',
    areaNote: 'About 12 minutes away · Sudden power faults',
  },
] as const
