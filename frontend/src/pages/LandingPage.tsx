import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { motion, useReducedMotion } from 'framer-motion'
import { ArrowRight, Check, MapPin } from 'lucide-react'
import AuthDialog from '@/components/AuthDialog'
import { Logo } from '@/components/Logo'
import { KoraBrandMark } from '@/components/KoraBrandMark'
import { AgentHeroDemo } from '@/components/landing/AgentHeroDemo'
import { BeatConnector, JourneyRouteCanvas } from '@/components/landing/JourneySpine'
import { StorySceneIllustration } from '@/components/landing/StoryScenes'
import { getStorySceneMeta, type StorySceneMeta } from '@/components/landing/storySceneData'
import {
  NEIGHBOUR_CONVERSATION_BUBBLES,
  REAL_ELECTRICIAN_CARDS,
  getLandingCopy,
} from '@/lib/landingContent'
import { useAuthStore } from '@/store/authStore'
import { useRail } from '@/lib/config'

const CATEGORIES = [
  'Electricians',
  'Plumbers',
  'Generator Repairs',
  'Phone Repairs',
  'Home Cleaning',
  'Deliveries',
  'Carpentry',
  'Painting',
  'Tailoring',
  'Tutoring',
  'Photography',
  'Car Repairs',
]

function CategoryMarquee() {
  return (
    <div className="relative py-4 border-y border-[#0A0A0A] bg-[#F5F5F5] overflow-hidden">
      <div
        className="flex w-max whitespace-nowrap animate-[gigr-marquee_35s_linear_infinite] hover:[animation-play-state:paused] motion-reduce:animate-none"
        aria-hidden="true"
      >
        {[...CATEGORIES, ...CATEGORIES].map((cat, i) => (
          <span
            key={i}
            className="mx-2.5 inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#0A0A0A] px-4 py-1.5 rounded-full border border-[#E5E5E5] bg-[#FFFFFF]"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#0A0A0A]" />
            {cat}
          </span>
        ))}
      </div>
    </div>
  )
}

function JourneyBeat({
  beat,
  reverse,
  tiltDeg,
}: {
  beat: StorySceneMeta
  reverse: boolean
  tiltDeg: number
}) {
  const reduceMotion = useReducedMotion()

  return (
    <article
      id={beat.id}
      className="pl-9 md:pl-0 grid gap-6 md:gap-10 md:grid-cols-12 items-center"
    >
      <motion.div
        className={reverse ? 'md:col-span-7 md:order-2' : 'md:col-span-7'}
        initial={reduceMotion ? undefined : { opacity: 0, y: 24, rotate: tiltDeg * 0.5 }}
        whileInView={reduceMotion ? undefined : { opacity: 1, y: 0, rotate: tiltDeg }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        style={{ transformOrigin: 'center center' }}
      >
        <div className="rounded-3xl border-2 border-[#0A0A0A] bg-[#FFFFFF] p-2 sm:p-3 shadow-[5px_7px_0_0_rgba(10,10,10,0.1)] overflow-hidden">
          <StorySceneIllustration sceneKey={beat.key} />
        </div>
      </motion.div>

      <motion.div
        className={`space-y-3 ${reverse ? 'md:col-span-5 md:order-1 md:text-right' : 'md:col-span-5'}`}
        initial={reduceMotion ? undefined : { opacity: 0, y: 18 }}
        whileInView={reduceMotion ? undefined : { opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 0.45, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
      >
        <span className="inline-flex items-center gap-2 rounded-full border border-[#0A0A0A] bg-[#F5F5F5] px-3 py-1 text-xs font-bold tracking-wide text-[#0A0A0A]">
          <span>{beat.number}</span>
          <span>·</span>
          <span>{beat.title}</span>
        </span>
        <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-[#0A0A0A] leading-snug">
          {beat.caption}
        </h2>
        <p className="text-sm sm:text-base text-[#6B6B6B] leading-relaxed">{beat.story}</p>
      </motion.div>
    </article>
  )
}

export default function LandingPage() {
  const [authOpen, setAuthOpen] = useState(false)
  const { rail, isKora } = useRail()
  const { user } = useAuthStore()
  const reduceMotion = useReducedMotion()

  if (user) {
    return <Navigate to="/dashboard" replace />
  }

  const copy = getLandingCopy(rail)
  const beats = getStorySceneMeta(rail)

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#0A0A0A] overflow-x-hidden scroll-smooth">
      {/* Top Navigation */}
      <nav className="fixed w-full top-0 z-50 backdrop-blur-md bg-[#FFFFFF]/90 border-b border-[#E5E5E5]">
        <div className="flex items-center justify-between px-4 md:px-6 py-3 max-w-6xl mx-auto">
          <div className="flex items-center gap-2.5">
            <Logo className="w-7 h-7 text-[#0A0A0A]" />
            <span className="text-xl font-black tracking-tight text-[#0A0A0A]">Gigr</span>
          </div>
          <div className="hidden md:flex items-center gap-6 text-sm font-semibold text-[#0A0A0A]">
            <a href="#journey" className="hover:text-[#6B6B6B] transition-colors">
              The story
            </a>
            <a href="#conversation" className="hover:text-[#6B6B6B] transition-colors">
              How it talks
            </a>
            <a href="#live-map" className="hover:text-[#6B6B6B] transition-colors">
              Real map
            </a>
            <a href="#pay" className="hover:text-[#6B6B6B] transition-colors">
              {isKora ? 'Pay' : 'How it finishes'}
            </a>
          </div>
          <button
            type="button"
            onClick={() => setAuthOpen(true)}
            className="inline-flex h-10 items-center justify-center rounded-full bg-[#0A0A0A] px-5 text-sm font-bold text-[#FFFFFF] hover:opacity-85 transition-opacity"
          >
            Sign In
          </button>
        </div>
      </nav>

      {/* Hero: Pure monochrome editorial opening with editable sentence composer */}
      <section
        id="agent-hero"
        className="px-4 sm:px-6 pt-24 md:pt-28 pb-12 max-w-5xl mx-auto text-center"
      >
        <div className="flex flex-wrap items-center justify-center gap-3 mb-5">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#0A0A0A] bg-[#F5F5F5] px-3.5 py-1 text-xs font-bold text-[#0A0A0A]">
            <span className="w-2 h-2 rounded-full bg-[#0A0A0A]" />
            Nearby jobs and workers on your street
          </span>
          {isKora && (
            <span className="inline-flex items-center rounded-full border border-[#E5E5E5] bg-[#FFFFFF] px-3 py-1">
              <KoraBrandMark label="Powered by" tone="light" size="sm" />
            </span>
          )}
        </div>

        <h1 className="text-4xl sm:text-5xl md:text-6xl font-black tracking-tight leading-[1.06] text-[#0A0A0A] max-w-4xl mx-auto">
          Your street has light and yours are out. Say what happened.
        </h1>

        <p className="mt-4 text-base sm:text-lg text-[#6B6B6B] max-w-2xl mx-auto leading-relaxed">
          {copy.subheadline}
        </p>

        {/* Visitor-editable plain sentence composer */}
        <AgentHeroDemo onOpenAuth={() => setAuthOpen(true)} />

        <div className="mt-7 flex items-center justify-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={() => setAuthOpen(true)}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[#0A0A0A] text-[#FFFFFF] px-6 text-sm font-bold hover:opacity-90 transition-opacity"
          >
            Get Started
            <ArrowRight className="w-4 h-4" />
          </button>
          <a
            href="#journey"
            className="inline-flex h-11 items-center justify-center gap-2 rounded-full border-2 border-[#0A0A0A] bg-[#FFFFFF] px-6 text-sm font-bold text-[#0A0A0A] hover:bg-[#F5F5F5] transition-colors"
          >
            See how the evening goes
          </a>
        </div>
      </section>

      <CategoryMarquee />

      {/* Continuous Scroll Journey: connected diagonal route across 6 alternating beats */}
      <main id="journey" className="py-14 sm:py-20 px-4 sm:px-6 max-w-6xl mx-auto">
        <JourneyRouteCanvas>
          <div className="space-y-4 md:space-y-6">
            {/* Beat 01: art left, words right */}
            <JourneyBeat beat={beats[0]} reverse={false} tiltDeg={-2.5} />
            <BeatConnector direction="left-to-right" />

            {/* Beat 02: words left, art right */}
            <JourneyBeat beat={beats[1]} reverse={true} tiltDeg={2.5} />
            <BeatConnector direction="right-to-left" />

            {/* Beat 03: art left, words right */}
            <JourneyBeat beat={beats[2]} reverse={false} tiltDeg={-2} />

            {/* Real speech-bubble conversation after Beat 03 */}
            <motion.section
              id="conversation"
              aria-label="Plain conversation example"
              className="pl-9 md:pl-0 py-6"
              initial={reduceMotion ? undefined : { opacity: 0, y: 20 }}
              whileInView={reduceMotion ? undefined : { opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ duration: 0.45 }}
            >
              <div className="max-w-3xl mx-auto rounded-3xl border-2 border-[#0A0A0A] bg-[#FFFFFF] p-5 sm:p-7 shadow-[5px_7px_0_0_rgba(10,10,10,0.08)] space-y-5">
                <div className="flex items-center justify-between border-b border-[#E5E5E5] pb-3">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#6B6B6B]">
                    What the chat actually looks like
                  </span>
                  <span className="text-xs font-semibold text-[#0A0A0A]">Yaba, this evening</span>
                </div>

                <div className="space-y-3">
                  {NEIGHBOUR_CONVERSATION_BUBBLES.map((line) => {
                    const isReply = line.speaker === 'It answers'
                    return (
                      <div
                        key={line.id}
                        className={`flex flex-col ${isReply ? 'items-end' : 'items-start'}`}
                      >
                        <span className="text-[11px] font-bold text-[#6B6B6B] mb-1 px-1">
                          {line.speaker}:
                        </span>
                        <div
                          className={`max-w-xl rounded-2xl px-4 py-3 text-sm sm:text-base leading-relaxed ${
                            isReply
                              ? 'bg-[#0A0A0A] text-[#FFFFFF] rounded-br-sm'
                              : 'bg-[#F5F5F5] text-[#0A0A0A] border border-[#E5E5E5] rounded-bl-sm'
                          }`}
                        >
                          {line.text}
                        </div>
                      </div>
                    )
                  })}
                </div>

                <div className="pt-2 border-t border-[#E5E5E5] grid gap-3 sm:grid-cols-2">
                  {REAL_ELECTRICIAN_CARDS.map((person) => (
                    <div
                      key={person.name}
                      className="rounded-2xl border border-[#E5E5E5] bg-[#F5F5F5] p-3.5 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-black text-[#0A0A0A]">{person.name}</span>
                        <span className="text-xs font-bold text-[#0A0A0A]">{person.priceText}</span>
                      </div>
                      <p className="text-xs font-semibold text-[#0A0A0A]">{person.title}</p>
                      <p className="text-xs text-[#6B6B6B]">{person.areaNote}</p>
                    </div>
                  ))}
                </div>
              </div>
            </motion.section>

            <BeatConnector direction="left-to-right" />

            {/* Beat 04: words left, art right */}
            <JourneyBeat beat={beats[3]} reverse={true} tiltDeg={2.5} />

            {/* Actual /dashboard/map screenshot inside a thin ink frame */}
            <motion.section
              id="live-map"
              aria-label="Real neighbourhood map capture"
              className="pl-9 md:pl-0 py-6"
              initial={reduceMotion ? undefined : { opacity: 0, y: 20, rotate: -1 }}
              whileInView={reduceMotion ? undefined : { opacity: 1, y: 0, rotate: -1 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.45 }}
            >
              <div className="max-w-5xl mx-auto rounded-3xl border-2 border-[#0A0A0A] bg-[#FFFFFF] p-4 sm:p-6 shadow-[5px_7px_0_0_rgba(10,10,10,0.08)] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#6B6B6B]">
                      <MapPin className="w-3.5 h-3.5 text-[#0A0A0A]" />
                      Real screenshot from the app
                    </span>
                    <h2 className="text-xl sm:text-2xl font-black text-[#0A0A0A]">
                      Open jobs and nearby workers on one map
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAuthOpen(true)}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-[#0A0A0A] px-5 text-xs sm:text-sm font-bold text-[#FFFFFF] hover:opacity-85 shrink-0 self-start sm:self-auto"
                  >
                    Open Map
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="rounded-2xl border border-[#0A0A0A] overflow-hidden bg-[#F5F5F5]">
                  <img
                    src="/landing/map-desktop-1440.png"
                    alt="Real map screenshot showing jobs, local electricians, the area ring, and a selected worker card"
                    className="hidden sm:block w-full h-auto"
                    loading="lazy"
                  />
                  <img
                    src="/landing/map-mobile-390.png"
                    alt="Real phone map screenshot showing nearby workers, the area ring, and the selected card"
                    className="block sm:hidden w-full h-auto"
                    loading="lazy"
                  />
                </div>

                <p className="text-xs sm:text-sm text-[#6B6B6B]">
                  Captured in Yaba: square pins are open jobs, round pins are local workers, and the
                  circle shows your area ring with travel time on the card.
                </p>
              </div>
            </motion.section>

            <BeatConnector direction="right-to-left" />

            {/* Beat 05: art left, words right */}
            <JourneyBeat beat={beats[4]} reverse={false} tiltDeg={-2.5} />
            <BeatConnector direction="left-to-right" />

            {/* Beat 06: words left, art right */}
            <JourneyBeat beat={beats[5]} reverse={true} tiltDeg={2} />
          </div>
        </JourneyRouteCanvas>
      </main>

      {/* Plain-English Pay & Proof Section (strict monochrome; Kora logo stays full colour inside KoraBrandMark only) */}
      <section id="pay" className="py-16 px-4 sm:px-6 border-t border-[#E5E5E5] bg-[#F5F5F5]">
        <div className="max-w-5xl mx-auto space-y-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="space-y-3 max-w-2xl">
              {isKora && <KoraBrandMark label="Powered by" tone="light" size="md" />}
              <h2 className="text-3xl sm:text-4xl font-black tracking-tight text-[#0A0A0A]">
                {copy.paymentHeadline}
              </h2>
              <div className="space-y-1 text-base sm:text-lg text-[#0A0A0A] font-medium">
                {copy.paymentLines.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
              {isKora && <p className="text-sm text-[#6B6B6B]">{copy.paymentLead}</p>}
            </div>
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[#0A0A0A] text-[#FFFFFF] px-6 text-sm font-bold hover:opacity-85 transition-opacity self-start md:self-auto"
            >
              Get Started
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {copy.paymentBullets.map((item, idx) => (
              <div
                key={item.title}
                className="rounded-2xl border border-[#E5E5E5] bg-[#FFFFFF] p-5 space-y-2"
              >
                <span className="inline-flex items-center justify-center w-7 h-7 rounded-full border border-[#0A0A0A] bg-[#0A0A0A] text-[#FFFFFF] text-xs font-bold">
                  0{idx + 1}
                </span>
                <h3 className="text-lg font-black text-[#0A0A0A]">{item.title}</h3>
                <p className="text-sm text-[#6B6B6B] leading-relaxed">{item.detail}</p>
              </div>
            ))}
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-4 text-xs sm:text-sm text-[#6B6B6B] border-t border-[#E5E5E5]">
            <span className="inline-flex items-center gap-1.5 text-[#0A0A0A] font-medium">
              <Check className="w-4 h-4 text-[#0A0A0A]" />
              {copy.ctaHighlight}
            </span>
            <span className="text-[#0A0A0A] font-medium">
              Both you and your worker keep a receipt for the job.
            </span>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="py-8 px-4 sm:px-6 border-t border-[#E5E5E5] bg-[#FFFFFF]">
        <div className="max-w-5xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4 text-sm text-[#6B6B6B]">
          <span>© 2026 Gigr · Real local work, close by.</span>
          <div className="flex items-center gap-6 text-[#0A0A0A] font-semibold">
            <a href="#journey" className="hover:text-[#6B6B6B] transition-colors">
              The story
            </a>
            <a href="#conversation" className="hover:text-[#6B6B6B] transition-colors">
              Chat
            </a>
            <a href="#live-map" className="hover:text-[#6B6B6B] transition-colors">
              Map
            </a>
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              className="font-bold hover:text-[#6B6B6B] transition-colors"
            >
              Sign In
            </button>
          </div>
        </div>
      </footer>

      <AuthDialog open={authOpen} onOpenChange={setAuthOpen} />
    </div>
  )
}
