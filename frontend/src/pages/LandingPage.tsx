import { lazy, Suspense, useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  ArrowRight,
  Bell,
  Bot,
  CheckCircle,
  Gavel,
  MapPin,
  MessageCircle,
  Shield,
  Smartphone,
  Star,
  Users,
  Zap,
} from 'lucide-react'
import AuthDialog from '@/components/AuthDialog'
import ParticleBackground from '@/components/ParticleBackground'
import { Logo } from '@/components/Logo'
import { KoraBrandMark } from '@/components/KoraBrandMark'
import { AgentHeroDemo } from '@/components/landing/AgentHeroDemo'
import { getLandingCopy } from '@/lib/landingContent'
import { useAuthStore } from '@/store/authStore'
import { useRail } from '@/lib/config'

const LandingUnifiedMap = lazy(() => import('@/components/landing/LandingUnifiedMap'))

const HERO_PHRASES = [
  'finds nearby help.',
  'quotes upfront.',
  'tracks the map.',
  'settles on approval.',
]

const CATEGORIES = [
  'Repairs',
  'Cleaning',
  'Delivery & Errands',
  'Tech & Gadgets',
  'Design & Branding',
  'Tutoring',
  'Events & Catering',
  'Beauty & Wellness',
  'Moving & Logistics',
  'Home Improvement',
  'Photography',
  'Car Care',
]

function TypewriterText({
  texts,
  className = 'text-black dark:text-foreground',
}: {
  texts: string[]
  className?: string
}) {
  const [index, setIndex] = useState(0)
  const [displayed, setDisplayed] = useState(texts[0] ?? '')
  const [isDeleting, setIsDeleting] = useState(false)

  useEffect(() => {
    const current = texts[index]
    let timer: ReturnType<typeof setTimeout>

    if (!isDeleting) {
      if (displayed.length < current.length) {
        timer = setTimeout(() => setDisplayed(current.slice(0, displayed.length + 1)), 65)
      } else {
        timer = setTimeout(() => setIsDeleting(true), 1900)
      }
    } else if (displayed.length > 0) {
      timer = setTimeout(() => setDisplayed(displayed.slice(0, -1)), 35)
    } else {
      timer = setTimeout(() => {
        setIsDeleting(false)
        setIndex((prev) => (prev + 1) % texts.length)
      }, 60)
    }
    return () => clearTimeout(timer)
  }, [displayed, isDeleting, index, texts])

  return (
    <span className={className}>
      {displayed}
      <motion.span
        animate={{ opacity: [0, 1, 0] }}
        transition={{ duration: 0.8, repeat: Infinity }}
        className="inline-block w-[3px] h-[1.1em] bg-indigo-600 dark:bg-indigo-400 ml-1 align-middle"
      />
    </span>
  )
}

function CategoryMarquee() {
  return (
    <div className="relative py-5 border-y border-gray-100 dark:border-border bg-gray-50/60 dark:bg-background/60 overflow-hidden">
      <div
        className="flex w-max whitespace-nowrap animate-[gigr-marquee_35s_linear_infinite] hover:[animation-play-state:paused] motion-reduce:animate-none"
        aria-hidden="true"
      >
        {[...CATEGORIES, ...CATEGORIES].map((cat, i) => (
          <span
            key={i}
            className="mx-3 inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 dark:text-muted-foreground px-4 py-1.5 rounded-full border border-gray-200 dark:border-border bg-white dark:bg-card shadow-sm"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-gradient-to-r from-indigo-500 to-fuchsia-500" />
            {cat}
          </span>
        ))}
      </div>
    </div>
  )
}

function FeatureCard({
  icon: Icon,
  title,
  description,
  backing,
}: {
  icon: typeof Bot
  title: string
  description: string
  backing: string
}) {
  return (
    <div className="bg-white dark:bg-card border border-gray-200 dark:border-border rounded-3xl p-7 shadow-sm hover:shadow-xl transition-shadow duration-300 flex flex-col justify-between gap-4">
      <div>
        <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-gray-800 to-black flex items-center justify-center mb-5">
          <Icon className="w-6 h-6 text-white" />
        </div>
        <h3 className="text-xl font-bold mb-2 text-gray-900 dark:text-foreground">{title}</h3>
        <p className="text-sm text-gray-600 dark:text-muted-foreground leading-relaxed">
          {description}
        </p>
      </div>
      <p className="text-[11px] font-mono text-gray-400 dark:text-muted-foreground pt-2 border-t border-gray-100 dark:border-border">
        {backing}
      </p>
    </div>
  )
}

export default function LandingPage() {
  const [authOpen, setAuthOpen] = useState(false)
  const { rail, isKora, isPayPal, isNone } = useRail()
  const { user } = useAuthStore()

  if (user) {
    return <Navigate to="/dashboard" replace />
  }

  const copy = getLandingCopy(rail)

  return (
    <div className="min-h-screen bg-white dark:bg-card text-gray-900 dark:text-foreground overflow-x-hidden scroll-smooth">
      {/* Top Navigation */}
      <nav className="fixed w-full top-0 z-50 backdrop-blur-lg bg-white/85 dark:bg-card/85 border-b border-gray-200 dark:border-border">
        <div className="flex items-center justify-between px-4 md:px-6 py-3.5 max-w-7xl mx-auto">
          <div className="flex items-center gap-2.5">
            <Logo className="w-7 h-7 text-black dark:text-foreground" />
            <span className="text-xl font-bold tracking-tight">Gigr</span>
          </div>
          <div className="hidden md:flex items-center gap-6 text-sm font-medium text-gray-600 dark:text-muted-foreground">
            <a href="#agent-hero" className="hover:text-black dark:hover:text-white transition-colors">
              Agent
            </a>
            <a href="#unified-map" className="hover:text-black dark:hover:text-white transition-colors">
              Unified Map
            </a>
            <a href="#payments" className="hover:text-black dark:hover:text-white transition-colors">
              Payments
            </a>
            <a href="#notifications" className="hover:text-black dark:hover:text-white transition-colors">
              Notifications
            </a>
          </div>
          <button
            type="button"
            onClick={() => setAuthOpen(true)}
            className="inline-flex h-10 items-center justify-center rounded-full bg-black dark:bg-white px-5 text-sm font-semibold text-white dark:text-black shadow hover:opacity-90 transition-opacity"
          >
            Sign In
          </button>
        </div>
      </nav>

      {/* Above the fold: Agent-first hero + Proof Strip #1 */}
      <section
        id="agent-hero"
        className="relative px-4 sm:px-6 pt-24 md:pt-28 pb-16 max-w-6xl mx-auto text-center"
      >
        <ParticleBackground className="absolute inset-0 w-full h-full opacity-60 pointer-events-none" />
        <div className="relative z-10 flex flex-col items-center">
          <div className="flex flex-wrap items-center justify-center gap-3 mb-5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 dark:border-indigo-900 bg-indigo-50/90 dark:bg-indigo-950/50 px-3.5 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
              <Bot className="w-3.5 h-3.5" />
              Agent-first local services marketplace
            </span>
            {isKora && <KoraBrandMark label="Powered by" tone="auto" size="sm" />}
          </div>

          <h1 className="text-4xl sm:text-6xl md:text-7xl font-black tracking-tight leading-[1.06] max-w-4xl">
            Say what you need done. Your agent{' '}
            <TypewriterText texts={HERO_PHRASES} className="text-indigo-600 dark:text-indigo-400" />
          </h1>

          <p className="mt-5 text-base sm:text-xl text-gray-600 dark:text-muted-foreground max-w-3xl leading-relaxed">
            {copy.subheadline}
          </p>

          {/* Interactive 4-step Agent Walkthrough — no sign-up wall */}
          <AgentHeroDemo onOpenAuth={() => setAuthOpen(true)} />

          <div className="mt-7 flex items-center justify-center gap-4 flex-wrap">
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-black dark:bg-white text-white dark:text-black px-7 text-sm font-bold shadow-lg hover:opacity-90 transition-opacity"
            >
              Open Full Workspace
              <ArrowRight className="w-4 h-4" />
            </button>
            <a
              href="#unified-map"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-gray-300 dark:border-border px-6 text-sm font-semibold text-gray-800 dark:text-foreground hover:bg-gray-100 dark:hover:bg-muted transition-colors"
            >
              <MapPin className="w-4 h-4 text-blue-600" />
              Jump to Unified Map
            </a>
          </div>
        </div>
      </section>

      {/* Above the second scroll: Unified Map (Jobs + Services on one map) */}
      <section id="unified-map" className="py-16 px-4 sm:px-6 max-w-7xl mx-auto">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
          <div className="space-y-2 max-w-2xl">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
              <MapPin className="w-3.5 h-3.5" /> Unified Map
            </span>
            <h2 className="text-3xl sm:text-5xl font-bold tracking-tight">
              Jobs and services on one map.
            </h2>
            <p className="text-base text-gray-600 dark:text-muted-foreground">
              Filter All, Jobs, or Services together, adjust your radius ring, and inspect live
              coordinates—including fallback to a poster&apos;s last live location when a listing has
              none.
            </p>
          </div>
          <p className="text-xs font-mono text-gray-500 dark:text-muted-foreground">
            /dashboard/map · MapExplorer.tsx
          </p>
        </div>

        <Suspense
          fallback={
            <div className="h-[420px] rounded-3xl border border-gray-200 dark:border-border bg-gray-50 dark:bg-background flex items-center justify-center text-sm text-gray-500">
              Loading unified map preview...
            </div>
          }
        >
          <LandingUnifiedMap onGetStarted={() => setAuthOpen(true)} />
        </Suspense>
      </section>

      {/* Payment Story + Proof Strip #2 */}
      <section
        id="payments"
        className="py-20 px-4 sm:px-6 bg-gray-950 text-white border-y border-gray-800"
      >
        <div className="max-w-7xl mx-auto grid gap-10 lg:grid-cols-12 items-center">
          <div className="lg:col-span-5 space-y-5">
            {isKora && <KoraBrandMark label="Payments powered by" tone="dark" size="md" />}
            <h2 className="text-3xl sm:text-5xl font-black tracking-tight leading-tight">
              {copy.paymentHeadline}
            </h2>
            <p className="text-base text-gray-300 leading-relaxed">{copy.paymentLead}</p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setAuthOpen(true)}
                className="inline-flex items-center gap-2 rounded-full bg-white text-black px-6 py-3 text-sm font-bold hover:bg-gray-200 transition-colors"
              >
                {copy.step4ConfirmLabel}
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="lg:col-span-7 grid gap-4 sm:grid-cols-1">
            {copy.paymentBullets.map((item, idx) => (
              <div
                key={item.title}
                className="rounded-2xl border border-gray-800 bg-gray-900/90 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-indigo-500/20 text-indigo-300 text-xs font-bold font-mono">
                      0{idx + 1}
                    </span>
                    <h3 className="text-base font-bold text-white">{item.title}</h3>
                  </div>
                  <p className="text-sm text-gray-300 leading-relaxed">{item.detail}</p>
                </div>
                <span className="text-[11px] font-mono text-emerald-300 bg-emerald-950/60 border border-emerald-800/60 px-2.5 py-1 rounded-lg shrink-0 self-start sm:self-center">
                  {item.backing}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Notifications outside the app */}
      <section id="notifications" className="py-20 px-4 sm:px-6 max-w-7xl mx-auto">
        <div className="grid gap-10 lg:grid-cols-12 items-center">
          <div className="lg:col-span-6 space-y-5">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
              <Bell className="w-3.5 h-3.5" /> Web Push Notifications
            </span>
            <h2 className="text-3xl sm:text-5xl font-bold tracking-tight">
              Updates reach your lockscreen even when the tab is closed.
            </h2>
            <p className="text-base text-gray-600 dark:text-muted-foreground leading-relaxed">
              When browser or PWA push notifications are enabled, Gigr&apos;s backend dispatches
              VAPID Web Push alerts straight to your subscribed device—so an agent shortlist, new
              application, or job payment event reaches your lockscreen without opening the app.
            </p>
            <div className="grid gap-3 sm:grid-cols-2 pt-2">
              <div className="rounded-2xl border border-gray-200 dark:border-border p-4 bg-gray-50/70 dark:bg-background">
                <p className="text-xs font-bold text-gray-900 dark:text-foreground">
                  Agent shortlist &amp; job events
                </p>
                <p className="text-xs text-gray-500 dark:text-muted-foreground mt-1">
                  Dispatched via pywebpush + service worker when notifications are permitted.
                </p>
              </div>
              <div className="rounded-2xl border border-gray-200 dark:border-border p-4 bg-gray-50/70 dark:bg-background">
                <p className="text-xs font-bold text-gray-900 dark:text-foreground">
                  Explicit permission &amp; diagnostics
                </p>
                <p className="text-xs text-gray-500 dark:text-muted-foreground mt-1">
                  Requires device permission via POST /api/v1/push/subscribe.
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 flex justify-center">
            <div className="w-full max-w-sm rounded-[2.25rem] border-8 border-gray-900 dark:border-border bg-gray-900 text-white p-5 shadow-2xl space-y-3">
              <div className="flex items-center justify-between text-xs text-gray-400 px-1 pb-2 border-b border-gray-800">
                <span className="inline-flex items-center gap-1.5 font-medium text-gray-200">
                  <Smartphone className="w-3.5 h-3.5" /> Lockscreen Preview
                </span>
                <span className="font-mono">Web Push · VAPID</span>
              </div>

              <div className="rounded-2xl bg-gray-800/90 border border-gray-700/70 p-3.5 space-y-1">
                <div className="flex items-center justify-between text-[11px] text-gray-400">
                  <span className="font-semibold text-indigo-300">Gigr Agent</span>
                  <span>Just now</span>
                </div>
                <p className="text-xs font-bold text-white">
                  Shortlist ready: 2 nearby technicians found
                </p>
                <p className="text-[11px] text-gray-300">
                  Kosi A. (1.4 km away) quoted ₦45,000 for iPhone Screen Repair.
                </p>
              </div>

              <div className="rounded-2xl bg-gray-800/90 border border-gray-700/70 p-3.5 space-y-1">
                <div className="flex items-center justify-between text-[11px] text-gray-400">
                  <span className="font-semibold text-emerald-300">Gigr Job Update</span>
                  <span>2m ago</span>
                </div>
                <p className="text-xs font-bold text-white">
                  {isNone ? 'Job progress marked ready for review' : 'Payment confirmed & held for job'}
                </p>
                <p className="text-[11px] text-gray-300">
                  {isKora
                    ? 'Verified Kora charge event recorded. Tap to review deliverables.'
                    : 'Tap to open the job workspace and confirm completion.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <CategoryMarquee />

      {/* How Gigr Works (3 Steps) */}
      <section id="how-it-works" className="py-24 px-4 sm:px-6 max-w-7xl mx-auto">
        <h2 className="text-3xl sm:text-5xl font-bold text-center mb-14">How Gigr works</h2>
        <div className="grid md:grid-cols-3 gap-8">
          {[
            {
              step: '01',
              icon: Bot,
              title: 'Tell the agent what you need',
              desc: 'Type a sentence or voice command. Gigidy AI searches nearby providers and open jobs with real tool calls.',
            },
            {
              step: '02',
              icon: Shield,
              title: copy.howStepTwoTitle,
              desc: copy.howStepTwoDesc,
            },
            {
              step: '03',
              icon: Zap,
              title: 'Confirm & pay out cleanly',
              desc: isKora
                ? 'Approve completed work to trigger confirmation-gated payout to the provider’s verified bank or mobile money account.'
                : 'Confirm completed work to close out the job and record a verified neighbor vouch.',
            },
          ].map((item) => (
            <div
              key={item.step}
              className="rounded-3xl border border-gray-200 dark:border-border bg-white dark:bg-card p-7 space-y-4 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="w-11 h-11 rounded-xl bg-gray-100 dark:bg-muted flex items-center justify-center">
                  <item.icon className="w-5 h-5 text-black dark:text-foreground" />
                </span>
                <span className="text-3xl font-black text-gray-200 dark:text-muted">
                  {item.step}
                </span>
              </div>
              <h3 className="text-xl font-bold">{item.title}</h3>
              <p className="text-sm text-gray-600 dark:text-muted-foreground leading-relaxed">
                {item.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Capabilities Grid — every card maps to implemented endpoints */}
      <section id="features" className="py-20 px-4 sm:px-6 max-w-7xl mx-auto border-t border-gray-100 dark:border-border">
        <div className="text-center max-w-2xl mx-auto mb-14 space-y-3">
          <h2 className="text-3xl sm:text-5xl font-bold tracking-tight">
            Built cleanly from prompt to payout
          </h2>
          <p className="text-sm sm:text-base text-gray-500 dark:text-muted-foreground">
            Every capability listed here is backed by working application routes and tools today.
          </p>
        </div>

        <div className="grid md:grid-cols-3 gap-7">
          <FeatureCard
            icon={Bot}
            title="Tool-Using AI Agent"
            description="Searches services and jobs, quotes upfront job cost, checks unverified payout accounts, prepares modal checkout, and requires explicit confirmation before releasing funds."
            backing="POST /api/v1/ai/command · agent_tools.py"
          />
          <FeatureCard
            icon={Shield}
            title={
              isKora
                ? 'Kora Checkout & Application Escrow'
                : isPayPal
                ? 'PayPal-Backed Escrow'
                : 'Clear Job Agreements'
            }
            description={
              isKora
                ? 'Clients pay in the Kora modal; server HMAC-SHA256 webhooks track funded, underpaid, and overpaid events before releasing payouts.'
                : 'Clear upfront funding and completion state tracking between client and provider.'
            }
            backing={
              isKora
                ? 'POST /api/v1/jobs/{id}/kora/checkout · /kora/webhook'
                : isPayPal
                ? 'POST /api/v1/jobs/{id}/paypal/checkout'
                : 'POST /api/v1/jobs/{id}/propose-contract'
            }
          />
          <FeatureCard
            icon={MapPin}
            title="Unified Neighborhood Map"
            description="Open jobs and services appear on one Leaflet map with All/Jobs/Services filters, radius rings, and live poster coordinate fallback."
            backing="GET /api/v1/jobs/search/nearby & /services/search/nearby"
          />
          <FeatureCard
            icon={Users}
            title="Job-Linked Vouches"
            description="Reviews and vouches are tied directly to real completed jobs between client and provider."
            backing="POST /api/v1/vouches"
          />
          <FeatureCard
            icon={Star}
            title="Milestone & Full Releases"
            description="Break larger jobs into funded milestones or pay out the full job upon approval."
            backing="POST /api/v1/jobs/{id}/milestones/{id}/release"
          />
          <FeatureCard
            icon={Gavel}
            title="Dispute & Amendment Resolution"
            description="If scope changes or a disagreement happens, parties can file amendments or arbiter-reviewed disputes tied to held funds."
            backing="POST /api/v1/disputes & /amendments"
          />
        </div>
      </section>

      {/* Final CTA */}
      <section className="py-24 px-4 sm:px-6 text-center border-t border-gray-100 dark:border-border bg-gray-50/50 dark:bg-background/40">
        <div className="max-w-3xl mx-auto space-y-6">
          <h2 className="text-3xl sm:text-5xl font-bold tracking-tight">
            Ready to try the agent on a real neighborhood job?
          </h2>
          <p className="text-base sm:text-lg text-gray-600 dark:text-muted-foreground">
            Start with one sentence, inspect the unified map, and{' '}
            {isKora
              ? 'pay cleanly through Kora without crypto wallets or gas fees.'
              : 'manage hiring and completion in one workspace.'}
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-black dark:bg-white text-white dark:text-black px-9 text-base font-bold shadow-xl hover:opacity-90 transition-opacity"
            >
              Get Started Free
              <ArrowRight className="w-5 h-5" />
            </button>
          </div>
          <div className="pt-4 flex items-center justify-center gap-6 flex-wrap text-xs sm:text-sm text-gray-500 dark:text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle className="w-4 h-4 text-green-600 dark:text-green-400" />
              No wallet or seed phrase required
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Shield className="w-4 h-4 text-green-600 dark:text-green-400" />
              {copy.ctaHighlight}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MessageCircle className="w-4 h-4 text-green-600 dark:text-green-400" />
              Direct chat, milestones &amp; vouches
            </span>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="py-9 px-4 sm:px-6 border-t border-gray-100 dark:border-border">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4 text-sm text-gray-500 dark:text-muted-foreground">
          <span>© 2026 Gigr · Neighborhood services marketplace.</span>
          <div className="flex items-center gap-6">
            <a href="#agent-hero" className="hover:text-gray-900 dark:hover:text-foreground transition-colors">
              Agent
            </a>
            <a href="#unified-map" className="hover:text-gray-900 dark:hover:text-foreground transition-colors">
              Map
            </a>
            <a href="#payments" className="hover:text-gray-900 dark:hover:text-foreground transition-colors">
              Payments
            </a>
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              className="font-semibold text-gray-900 dark:text-foreground hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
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
