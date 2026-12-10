import type { PaymentRail } from '@/lib/rail'

export interface LandingCopy {
  subheadline: string
  paymentHeadline: string
  paymentLead: string
  paymentBullets: { title: string; detail: string; backing: string }[]
  ctaHighlight: string
  howStepTwoTitle: string
  howStepTwoDesc: string
  step4ConfirmLabel: string
  step4StatusBadge: string
}

/**
 * Rail-specific copy for LandingPage. Keeps Kora wording strictly gated behind
 * `rail === 'kora'` so switching `VITE_PAYMENT_RAIL=paypal` or `none` removes
 * all Kora claims alongside the brand marks.
 */
export function getLandingCopy(rail: PaymentRail): LandingCopy {
  if (rail === 'kora') {
    return {
      subheadline:
        'Describe the task once: the Gigr agent searches nearby pros, maps jobs and services together, and settles via Kora.',
      paymentHeadline: 'No wallet. No gas. No seed phrase.',
      paymentLead:
        'Clients pay with card, bank transfer, or mobile money inside the Kora modal without leaving the job. Gigr holds release conditions in application state and pays verified bank or mobile-money accounts on approval.',
      paymentBullets: [
        {
          title: 'In-page Kora checkout modal',
          detail:
            'Open Korapay modal checkout directly inside the job card so job context stays intact.',
          backing: 'POST /api/v1/jobs/{job_id}/kora/checkout',
        },
        {
          title: 'Verified webhooks & honest mismatch guards',
          detail:
            'HMAC-SHA256 webhook verification checks underpaid, overpaid, and success states with idempotent event keys.',
          backing: 'POST /api/v1/payments/kora/webhook',
        },
        {
          title: 'Verified bank & mobile money payouts',
          detail:
            'Providers verify their bank or mobile-money account once before Gigr releases payouts via Kora Disburse.',
          backing: 'POST /api/v1/users/me/payout-account/verify & /release',
        },
      ],
      ctaHighlight: 'Upfront escrow hold, paid out on approval',
      howStepTwoTitle: 'Held safely via Kora checkout',
      howStepTwoDesc:
        'You approve payment in the in-page Kora modal. Funds stay accounted for by Gigr until you inspect completed work or confirm release.',
      step4ConfirmLabel: 'Pay ₦45,000 in Kora modal',
      step4StatusBadge: 'Escrow prepared · Kora modal',
    }
  }

  if (rail === 'paypal') {
    return {
      subheadline:
        'Describe the task once: the Gigr agent searches nearby pros, maps jobs and services together, and settles through PayPal.',
      paymentHeadline: 'Pay upfront. Release on approval.',
      paymentLead:
        'Clients fund PayPal checkout before work starts. Gigr holds order state until the job is approved and settles to the provider’s saved PayPal email.',
      paymentBullets: [
        {
          title: 'PayPal order checkout',
          detail: 'Create and capture job escrow orders directly from the job card.',
          backing: 'POST /api/v1/jobs/{job_id}/paypal/checkout',
        },
        {
          title: 'Milestone & full release',
          detail: 'Approve the completed work or release funded milestones one stage at a time.',
          backing: 'POST /api/v1/jobs/{job_id}/release',
        },
        {
          title: 'Saved provider payouts',
          detail: 'Workers link their payout email on profile so funded jobs release smoothly.',
          backing: 'PATCH /api/v1/users/me',
        },
      ],
      ctaHighlight: 'PayPal escrow protection',
      howStepTwoTitle: 'Held in PayPal escrow',
      howStepTwoDesc:
        'You approve a PayPal order before work begins. Gigr releases payout to the provider once you confirm completion.',
      step4ConfirmLabel: 'Approve PayPal checkout',
      step4StatusBadge: 'Order ready · PayPal',
    }
  }

  if (rail === 'solana') {
    return {
      subheadline:
        'Describe the task once: the Gigr agent searches nearby pros, maps jobs and services together, and settles on-chain.',
      paymentHeadline: 'Programmable job escrow.',
      paymentLead:
        'Fund job escrow from your connected wallet and release funds only when work is marked complete.',
      paymentBullets: [
        {
          title: 'Job funding & status tracking',
          detail: 'Inspect job funding, active work, and completion states per contract.',
          backing: 'GET /api/v1/jobs/{job_id}/payment',
        },
        {
          title: 'Unified agent & map workflow',
          detail: 'Search providers, send service requests, and manage milestones in one workspace.',
          backing: 'POST /api/v1/ai/command',
        },
        {
          title: 'Neighborhood reputation',
          detail: 'Every review and vouch links directly to completed jobs.',
          backing: 'POST /api/v1/vouches',
        },
      ],
      ctaHighlight: 'Escrow-tracked jobs',
      howStepTwoTitle: 'Escrow funded before work begins',
      howStepTwoDesc:
        'Both client and provider see clear payment status from assignment through approval.',
      step4ConfirmLabel: 'Fund job escrow',
      step4StatusBadge: 'Escrow prepared',
    }
  }

  return {
    subheadline:
      'Describe the task once: the Gigr agent searches nearby pros, maps jobs and services together, and tracks your agreement.',
    paymentHeadline: 'Clear terms before work starts.',
    paymentLead:
      'Payments are switched off on this build. Clients and providers still use the agent, unified map, messaging, and vouches to agree terms locally.',
    paymentBullets: [
      {
        title: 'Upfront job scope & pricing',
        detail: 'Agree on budget, milestones, and deliverables inside the job thread.',
        backing: 'POST /api/v1/jobs/{job_id}/propose-contract',
      },
      {
        title: 'Proof of work & completion',
        detail: 'Track submitted work and completion states from start to finish.',
        backing: 'POST /api/v1/jobs/{job_id}/submit-work',
      },
      {
        title: 'Real neighbor vouches',
        detail: 'Reviews and vouches stay attached to completed jobs.',
        backing: 'POST /api/v1/vouches',
      },
    ],
    ctaHighlight: 'Direct local agreements',
    howStepTwoTitle: 'Agree scope & track progress',
    howStepTwoDesc:
      'Confirm scope and price with a nearby neighbor, review submitted work, and mark the job complete when done.',
    step4ConfirmLabel: 'Confirm job agreement',
    step4StatusBadge: 'Agreement ready',
  }
}

export interface AgentPromptPreset {
  id: string
  prompt: string
  toolName: string
  toolArgsPreview: string
  candidates: {
    id: string
    name: string
    serviceTitle: string
    area: string
    distanceKm: number
    priceNgn: number
    note: string
  }[]
}

export const HERO_PROMPT_PRESETS: AgentPromptPreset[] = [
  {
    id: 'phone-repair',
    prompt: 'Find someone near Lekki to fix a cracked iPhone screen today under ₦50,000',
    toolName: 'search_services',
    toolArgsPreview: '{ "query": "iphone screen repair", "max_price": 50000 }',
    candidates: [
      {
        id: 'svc-demo-lekki-1',
        name: 'Kosi A.',
        serviceTitle: 'Same-day iPhone Screen & Battery Repair',
        area: 'Lekki Phase 1',
        distanceKm: 1.4,
        priceNgn: 45000,
        note: 'Verified payout account · Local vouches',
      },
      {
        id: 'svc-demo-vi-2',
        name: 'Sadiq M.',
        serviceTitle: 'Mobile Screen Replacement & Diagnostics',
        area: 'Victoria Island',
        distanceKm: 3.8,
        priceNgn: 48000,
        note: 'On-site or pickup available',
      },
    ],
  },
  {
    id: 'plumbing',
    prompt: 'Book a plumber near Surulere to fix a kitchen sink leak this afternoon',
    toolName: 'search_services',
    toolArgsPreview: '{ "query": "plumber sink leak", "radius_km": 10 }',
    candidates: [
      {
        id: 'svc-demo-surulere-1',
        name: 'Tunde B.',
        serviceTitle: 'Emergency Pipe & Sink Leak Repair',
        area: 'Surulere',
        distanceKm: 1.9,
        priceNgn: 22000,
        note: 'Verified payout account · Same-day slot',
      },
      {
        id: 'svc-demo-yaba-2',
        name: 'Chidi K.',
        serviceTitle: 'Home Plumbing & Tap Installation',
        area: 'Yaba',
        distanceKm: 4.1,
        priceNgn: 25000,
        note: 'Includes inspection & pressure test',
      },
    ],
  },
  {
    id: 'cleaning',
    prompt: 'Quote cleaning for a 3-bedroom apartment in Ikeja and prepare payment',
    toolName: 'quote_job_payment',
    toolArgsPreview: '{ "query": "3-bedroom apartment cleaning", "action": "quote_job_payment" }',
    candidates: [
      {
        id: 'svc-demo-ikeja-1',
        name: 'Ngozi E.',
        serviceTitle: 'Deep Clean for 2–3 Bedroom Flats',
        area: 'Ikeja GRA',
        distanceKm: 2.3,
        priceNgn: 30000,
        note: 'Verified payout account · Supplies included',
      },
      {
        id: 'svc-demo-maryland-2',
        name: 'Femi O.',
        serviceTitle: 'Move-in / Move-out Apartment Cleaning',
        area: 'Maryland',
        distanceKm: 4.6,
        priceNgn: 34000,
        note: 'Two-person team · 4-hour window',
      },
    ],
  },
]
