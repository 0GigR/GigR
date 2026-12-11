import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { ArrowRight, CheckCircle, MapPin, Shield, Terminal, Wrench } from 'lucide-react'
import AuthDialog from '@/components/AuthDialog'
import { Logo } from '@/components/Logo'
import { KoraBrandMark } from '@/components/KoraBrandMark'
import { AgentHeroDemo } from '@/components/landing/AgentHeroDemo'
import { StorySceneIllustration } from '@/components/landing/StoryScenes'
import { getStorySceneMeta } from '@/components/landing/storySceneData'
import { LIVE_AGENT_TRANSCRIPT, getLandingCopy } from '@/lib/landingContent'
import { useAuthStore } from '@/store/authStore'
import { useRail } from '@/lib/config'

const CATEGORIES = [
  'Electrical & Faults',
  'Plumbing',
  'Generator Repair',
  'Phone & Tech Repair',
  'Home Cleaning',
  'Deliveries & Errands',
  'Carpentry & Assembly',
  'Painting',
  'Tailoring',
  'Tutoring',
  'Photography',
  'Car Care',
]

function CategoryMarquee() {
  return (
    <div className="relative py-4 border-y-2 border-[#060D17] bg-white overflow-hidden">
      <div
        className="flex w-max whitespace-nowrap animate-[gigr-marquee_35s_linear_infinite] hover:[animation-play-state:paused] motion-reduce:animate-none"
        aria-hidden="true"
      >
        {[...CATEGORIES, ...CATEGORIES].map((cat, i) => (
          <span
            key={i}
            className="mx-2.5 inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#060D17] px-4 py-1.5 rounded-full border border-[#060D17]/30 bg-[#FAF7F2]"
          >
            <span className="w-2 h-2 rounded-full bg-[#5B40FF]" />
            {cat}
          </span>
        ))}
      </div>
    </div>
  )
}

function StorySceneCard({
  number,
  title,
  caption,
  detail,
  children,
  reverse = false,
  id,
}: {
  id: string
  number: string
  title: string
  caption: string
  detail: string
  children: React.ReactNode
  reverse?: boolean
}) {
  return (
    <article
      id={id}
      className="grid gap-8 lg:grid-cols-12 items-center rounded-3xl border-2 border-[#060D17] bg-white p-5 sm:p-8 shadow-[6px_8px_0_0_rgba(6,13,23,0.12)]"
    >
      <div className={reverse ? 'lg:col-span-7 lg:order-2' : 'lg:col-span-7'}>
        <div className="rounded-2xl overflow-hidden bg-[#FAF7F2]">{children}</div>
      </div>

      <div className={`space-y-3 ${reverse ? 'lg:col-span-5 lg:order-1' : 'lg:col-span-5'}`}>
        <span className="inline-flex items-center gap-2 rounded-full border border-[#060D17]/30 bg-[#FAF7F2] px-3 py-1 text-xs font-bold font-mono text-[#060D17]">
          <span className="w-2 h-2 rounded-full bg-[#5B40FF]" />
          SCENE {number} · {title.toUpperCase()}
        </span>
        <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-[#060D17] leading-snug">
          {caption}
        </h2>
        <p className="text-sm sm:text-base text-[#64748B] leading-relaxed">{detail}</p>
      </div>
    </article>
  )
}

export default function LandingPage() {
  const [authOpen, setAuthOpen] = useState(false)
  const { rail, isKora } = useRail()
  const { user } = useAuthStore()

  if (user) {
    return <Navigate to="/dashboard" replace />
  }

  const copy = getLandingCopy(rail)
  const scenes = getStorySceneMeta(rail)

  const sceneDetails: Record<string, string> = {
    'scene-1-blackout':
      'You come home in the evening and every house on your street has light except yours. Something tripped or burned out, and you know nobody nearby to call.',
    'scene-2-group-chat':
      'You ask in group chats. Someone eventually sends a name and phone number, while a good technician two streets away stays invisible with no proof of completed work.',
    'scene-3-speak':
      'Instead of chasing guesses, open Gigr and describe what happened in one natural sentence. Voice or text turns straight into a structured local search.',
    'scene-4-looks-around':
      'Gigr checks active services and open jobs inside your neighbourhood radius ring, using real coordinates rather than burying local work under web noise.',
    'scene-5-asks-permission':
      'The agent never sends a request or moves money behind your back. It holds up the shortlist card and waits for your explicit approval.',
    'scene-6-lights-on': isKora
      ? 'Work finishes cleanly, proof stays attached to the job, and Kora checkout plus release settles straight to the electrician’s verified bank or mobile-money account.'
      : copy.howStepTwoDesc,
  }

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#060D17] overflow-x-hidden scroll-smooth">
      {/* Top Navigation */}
      <nav className="fixed w-full top-0 z-50 backdrop-blur-md bg-[#FAF7F2]/90 border-b-2 border-[#060D17]">
        <div className="flex items-center justify-between px-4 md:px-6 py-3 max-w-6xl mx-auto">
          <div className="flex items-center gap-2.5">
            <Logo className="w-7 h-7 text-[#060D17]" />
            <span className="text-xl font-black tracking-tight text-[#060D17]">Gigr</span>
          </div>
          <div className="hidden md:flex items-center gap-6 text-sm font-semibold text-[#060D17]">
            <a href="#story" className="hover:text-[#5B40FF] transition-colors">
              Story
            </a>
            <a href="#real-agent" className="hover:text-[#5B40FF] transition-colors">
              Live Agent
            </a>
            <a href="#real-map" className="hover:text-[#5B40FF] transition-colors">
              Real Map
            </a>
            <a href="#settlement" className="hover:text-[#5B40FF] transition-colors">
              {isKora ? 'Payments' : 'Trust'}
            </a>
          </div>
          <button
            type="button"
            onClick={() => setAuthOpen(true)}
            className="inline-flex h-10 items-center justify-center rounded-full bg-[#060D17] px-5 text-sm font-bold text-[#FAF7F2] hover:bg-[#5B40FF] transition-colors"
          >
            Sign In
          </button>
        </div>
      </nav>

      {/* Above the fold: Story premise + live editable sentence composer */}
      <section id="agent-hero" className="px-4 sm:px-6 pt-24 md:pt-28 pb-12 max-w-5xl mx-auto text-center">
        <div className="flex flex-wrap items-center justify-center gap-3 mb-5">
          <span className="inline-flex items-center gap-2 rounded-full border-2 border-[#060D17] bg-white px-3.5 py-1 text-xs font-bold text-[#060D17]">
            <span className="w-2 h-2 rounded-full bg-[#34D399]" />
            Neighbourhood jobs, services, and proof of work
          </span>
          {isKora && (
            <span className="inline-flex items-center rounded-full border-2 border-[#060D17] bg-white px-3 py-1">
              <KoraBrandMark label="Powered by" tone="light" size="sm" />
            </span>
          )}
        </div>

        <h1 className="text-4xl sm:text-5xl md:text-6xl font-black tracking-tight leading-[1.06] text-[#060D17] max-w-4xl mx-auto">
          Your street has light and yours are out. Say what happened.
        </h1>

        <p className="mt-4 text-base sm:text-lg text-[#64748B] max-w-2xl mx-auto leading-relaxed">
          {copy.subheadline}
        </p>

        {/* Visitor sentence composer — kept editable on paper, without any dark walkthrough terminal */}
        <AgentHeroDemo onOpenAuth={() => setAuthOpen(true)} />

        <div className="mt-7 flex items-center justify-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={() => setAuthOpen(true)}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[#060D17] text-[#FAF7F2] px-6 text-sm font-bold hover:bg-[#5B40FF] transition-colors"
          >
            Open Workspace
            <ArrowRight className="w-4 h-4" />
          </button>
          <a
            href="#story"
            className="inline-flex h-11 items-center justify-center gap-2 rounded-full border-2 border-[#060D17] bg-white px-6 text-sm font-bold text-[#060D17] hover:bg-[#5B40FF] hover:text-[#FAF7F2] transition-colors"
          >
            Follow the Evening Story
          </a>
        </div>
      </section>

      <CategoryMarquee />

      {/* The 6-Scene Storyboard interspersed with the Real Agent Run & Real /dashboard/map */}
      <main id="story" className="py-14 sm:py-20 px-4 sm:px-6 max-w-6xl mx-auto space-y-10 sm:space-y-12">
        {/* Scene 01: The blackout */}
        <StorySceneCard
          id={scenes[0].id}
          number={scenes[0].number}
          title={scenes[0].title}
          caption={scenes[0].caption}
          detail={sceneDetails[scenes[0].id]}
        >
          <StorySceneIllustration sceneKey={scenes[0].key} />
        </StorySceneCard>

        {/* Scene 02: The group chat */}
        <StorySceneCard
          id={scenes[1].id}
          number={scenes[1].number}
          title={scenes[1].title}
          caption={scenes[1].caption}
          detail={sceneDetails[scenes[1].id]}
          reverse
        >
          <StorySceneIllustration sceneKey={scenes[1].key} />
        </StorySceneCard>

        {/* Scene 03: Speak to it */}
        <StorySceneCard
          id={scenes[2].id}
          number={scenes[2].number}
          title={scenes[2].title}
          caption={scenes[2].caption}
          detail={sceneDetails[scenes[2].id]}
        >
          <StorySceneIllustration sceneKey={scenes[2].key} />
        </StorySceneCard>

        {/* Real Product Interlude A: Trimmed live agent conversation */}
        <section
          id="real-agent"
          aria-label="Live agent run transcript"
          className="rounded-3xl border-2 border-[#060D17] bg-white p-5 sm:p-8 shadow-[6px_8px_0_0_rgba(6,13,23,0.12)] space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b-2 border-[#060D17]/15 pb-4">
            <div className="space-y-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold font-mono text-[#5B40FF]">
                <Terminal className="w-3.5 h-3.5" />
                LIVE AGENT RUN · {LIVE_AGENT_TRANSCRIPT.endpoint}
              </span>
              <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-[#060D17]">
                From one spoken sentence to a verified local shortlist
              </h2>
            </div>
            <span className="text-xs font-mono px-3 py-1 rounded-full border border-[#060D17] bg-[#FAF7F2] text-[#060D17] self-start">
              Task status: completed
            </span>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {LIVE_AGENT_TRANSCRIPT.exchanges.map((ex) => (
              <div
                key={ex.step}
                className="rounded-2xl border-2 border-[#060D17]/25 bg-[#FAF7F2] p-4 space-y-1.5"
              >
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="font-bold text-[#5B40FF]">
                    {ex.step} · {ex.role}
                  </span>
                </div>
                <p
                  className={
                    ex.role === 'Tool Call'
                      ? 'text-xs sm:text-sm font-mono font-semibold text-[#060D17] break-all'
                      : 'text-sm font-semibold text-[#060D17]'
                  }
                >
                  {ex.text}
                </p>
                {ex.meta && <p className="text-xs text-[#64748B]">{ex.meta}</p>}
              </div>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {LIVE_AGENT_TRANSCRIPT.shortlist.map((item) => (
              <div
                key={item.title}
                className="rounded-2xl border-2 border-[#060D17] bg-[#FAF7F2] p-4 flex flex-col justify-between gap-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#060D17]">
                      <Wrench className="w-3.5 h-3.5 text-[#34D399]" />
                      {item.provider}
                    </span>
                    <h3 className="text-sm font-black text-[#060D17]">{item.title}</h3>
                  </div>
                  <span className="text-sm font-black font-mono text-[#060D17] bg-[#34D399]/30 border border-[#060D17] rounded-lg px-2 py-0.5 shrink-0">
                    {item.price}
                  </span>
                </div>
                <p className="text-xs text-[#64748B] leading-relaxed">{item.note}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Scene 04: It looks around you */}
        <StorySceneCard
          id={scenes[3].id}
          number={scenes[3].number}
          title={scenes[3].title}
          caption={scenes[3].caption}
          detail={sceneDetails[scenes[3].id]}
          reverse
        >
          <StorySceneIllustration sceneKey={scenes[3].key} />
        </StorySceneCard>

        {/* Real Product Interlude B: Actual screenshot of running /dashboard/map */}
        <section
          id="real-map"
          aria-label="Running unified neighborhood map"
          className="rounded-3xl border-2 border-[#060D17] bg-white p-5 sm:p-8 shadow-[6px_8px_0_0_rgba(6,13,23,0.12)] space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold font-mono text-[#2575FF]">
                <MapPin className="w-3.5 h-3.5" />
                RUNNING APP CAPTURE · /dashboard/map
              </span>
              <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-[#060D17]">
                Jobs and services pinned together on one live map
              </h2>
              <p className="text-sm text-[#64748B] max-w-2xl">
                Captured directly from the running Yaba dataset: square blue job pins, round green
                service pins, the 1 km search ring, and an opened electrician detail card.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-[#2575FF] border-2 border-[#060D17] px-5 text-xs sm:text-sm font-bold text-[#FAF7F2] hover:opacity-95 shrink-0 self-start sm:self-auto"
            >
              Open Live Map
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="rounded-2xl border-2 border-[#060D17] overflow-hidden bg-[#FAF7F2]">
            <img
              src="/landing/map-desktop-1440.png"
              alt="Running /dashboard/map desktop capture showing Yaba job pins, electrician service pins, 1 km radius ring, and selected Circuit Breaker & Blackout Diagnostics detail card"
              className="hidden sm:block w-full h-auto"
              loading="lazy"
            />
            <img
              src="/landing/map-mobile-390.png"
              alt="Running /dashboard/map mobile capture showing Yaba map pins, 1 km radius ring, and bottom listing sheet"
              className="block sm:hidden w-full h-auto"
              loading="lazy"
            />
          </div>
        </section>

        {/* Scene 05: It asks permission */}
        <StorySceneCard
          id={scenes[4].id}
          number={scenes[4].number}
          title={scenes[4].title}
          caption={scenes[4].caption}
          detail={sceneDetails[scenes[4].id]}
        >
          <StorySceneIllustration sceneKey={scenes[4].key} />
        </StorySceneCard>

        {/* Scene 06: Lights on, money moved */}
        <StorySceneCard
          id={scenes[5].id}
          number={scenes[5].number}
          title={scenes[5].title}
          caption={scenes[5].caption}
          detail={sceneDetails[scenes[5].id]}
          reverse
        >
          <StorySceneIllustration sceneKey={scenes[5].key} />
        </StorySceneCard>
      </main>

      {/* Settlement & Proof Summary on Paper (rail-aware: zero Kora mention when paypal/none) */}
      <section
        id="settlement"
        className="py-16 px-4 sm:px-6 border-t-2 border-[#060D17] bg-white"
      >
        <div className="max-w-6xl mx-auto space-y-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="space-y-3 max-w-2xl">
              {isKora && <KoraBrandMark label="Hold and payout via" tone="light" size="md" />}
              <h2 className="text-3xl sm:text-4xl font-black tracking-tight text-[#060D17]">
                {copy.paymentHeadline}
              </h2>
              <p className="text-base text-[#64748B] leading-relaxed">{copy.paymentLead}</p>
            </div>
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[#060D17] text-[#FAF7F2] px-6 text-sm font-bold hover:bg-[#5B40FF] transition-colors self-start md:self-auto"
            >
              Get Started
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {copy.paymentBullets.map((item, idx) => (
              <div
                key={item.title}
                className="rounded-2xl border-2 border-[#060D17] bg-[#FAF7F2] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <span className="inline-flex items-center justify-center w-7 h-7 rounded-full border border-[#060D17] bg-[#5B40FF] text-[#FAF7F2] text-xs font-bold font-mono">
                    0{idx + 1}
                  </span>
                  <h3 className="text-lg font-black text-[#060D17]">{item.title}</h3>
                  <p className="text-sm text-[#64748B] leading-relaxed">{item.detail}</p>
                </div>
                <span className="text-[11px] font-mono text-[#060D17] bg-white border border-[#060D17]/30 px-2.5 py-1 rounded-lg self-start">
                  {item.backing}
                </span>
              </div>
            ))}
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-4 text-xs sm:text-sm text-[#64748B] border-t border-[#060D17]/15">
            <span className="inline-flex items-center gap-1.5 text-[#060D17] font-medium">
              <CheckCircle className="w-4 h-4 text-[#34D399]" />
              {copy.ctaHighlight}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[#060D17] font-medium">
              <Shield className="w-4 h-4 text-[#2575FF]" />
              Job-linked vouches and completed-work proof stay on every street
            </span>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="py-8 px-4 sm:px-6 border-t-2 border-[#060D17] bg-[#FAF7F2]">
        <div className="max-w-6xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4 text-sm text-[#64748B]">
          <span>© 2026 Gigr · Neighbourhood jobs, services, and proof of work.</span>
          <div className="flex items-center gap-6 text-[#060D17] font-medium">
            <a href="#story" className="hover:text-[#5B40FF] transition-colors">
              Story
            </a>
            <a href="#real-agent" className="hover:text-[#5B40FF] transition-colors">
              Live Agent
            </a>
            <a href="#real-map" className="hover:text-[#5B40FF] transition-colors">
              Real Map
            </a>
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              className="font-bold hover:text-[#5B40FF] transition-colors"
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
