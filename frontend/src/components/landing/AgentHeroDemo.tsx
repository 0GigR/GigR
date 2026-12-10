import { useState } from 'react'
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  MapPin,
  Send,
  Shield,
  Terminal,
  Wrench,
} from 'lucide-react'
import api from '@/lib/api'
import { useRail } from '@/lib/config'
import {
  HERO_PROMPT_PRESETS,
  getLandingCopy,
  type AgentPromptPreset,
} from '@/lib/landingContent'

interface PublicServiceRow {
  id?: string
  provider_name?: string
  title?: string
  price?: number | string
  distance_km?: number
}

interface ShortlistCandidate {
  id: string
  name: string
  serviceTitle: string
  area: string
  distanceKm: number
  priceNgn: number
  note: string
  live?: boolean
}

function formatNaira(amount: number): string {
  return `₦${Math.round(amount).toLocaleString('en-NG')}`
}

function matchPreset(text: string): AgentPromptPreset {
  const lower = text.toLowerCase()
  if (lower.includes('plumb') || lower.includes('sink') || lower.includes('leak') || lower.includes('pipe')) {
    return HERO_PROMPT_PRESETS[1]
  }
  if (lower.includes('clean') || lower.includes('flat') || lower.includes('apartment') || lower.includes('quote')) {
    return HERO_PROMPT_PRESETS[2]
  }
  return HERO_PROMPT_PRESETS[0]
}

export interface AgentHeroDemoProps {
  onOpenAuth: () => void
}

/**
 * Interactive above-the-fold agent walkthrough.
 * Visitors type a sentence (or click a preset) and step through the 4-stage
 * conversation + tool trace (Prompt -> Tool call -> Shortlist -> Payment)
 * with no sign-up wall.
 */
export function AgentHeroDemo({ onOpenAuth }: AgentHeroDemoProps) {
  const { rail, isKora, isNone } = useRail()
  const copy = getLandingCopy(rail)

  const initialPreset = HERO_PROMPT_PRESETS[0]
  const [promptInput, setPromptInput] = useState(initialPreset.prompt)
  const [activePrompt, setActivePrompt] = useState(initialPreset.prompt)
  const [activePreset, setActivePreset] = useState<AgentPromptPreset>(initialPreset)
  const [candidates, setCandidates] = useState<ShortlistCandidate[]>(initialPreset.candidates)
  const [selectedCandidate, setSelectedCandidate] = useState<ShortlistCandidate>(
    initialPreset.candidates[0],
  )
  const [step, setStep] = useState<3 | 4>(3)
  const [isSearching, setIsSearching] = useState(false)
  const [liveCount, setLiveCount] = useState<number>(0)

  const runPrompt = async (rawPrompt: string, explicitPreset?: AgentPromptPreset) => {
    const clean = rawPrompt.trim() || HERO_PROMPT_PRESETS[0].prompt
    const preset = explicitPreset ?? matchPreset(clean)
    setPromptInput(clean)
    setActivePrompt(clean)
    setActivePreset(preset)
    setStep(3)
    setIsSearching(true)

    try {
      const searchWords = clean
        .replace(/[^a-zA-Z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 3 && !['near', 'around', 'under', 'quote', 'find', 'book', 'someone', 'today', 'this', 'afternoon', 'lekki', 'surulere', 'ikeja'].includes(w.toLowerCase()))
      const query = searchWords.slice(0, 3).join(' ') || 'repair'
      const res = await api.get('/services/search/text', {
        params: { q: query, limit: 3 },
        timeout: 4000,
      })
      const rows = Array.isArray(res.data) ? res.data : []
      if (rows.length > 0) {
        const mapped: ShortlistCandidate[] = rows.slice(0, 2).map((svc: PublicServiceRow) => ({
          id: String(svc.id),
          name: svc.provider_name || 'Verified neighbor',
          serviceTitle: svc.title || 'Local service',
          area: 'Nearby listing',
          distanceKm: typeof svc.distance_km === 'number' ? Number(svc.distance_km.toFixed(1)) : 2.1,
          priceNgn: Number(svc.price) > 0 ? Number(svc.price) : preset.candidates[0].priceNgn,
          note: 'Live public catalog match · /api/v1/services/search/text',
          live: true,
        }))
        setCandidates(mapped)
        setSelectedCandidate(mapped[0])
        setLiveCount(rows.length)
        setIsSearching(false)
        return
      }
    } catch {
      // Offline or public catalog empty: fall back cleanly to guided walkthrough candidates.
    }

    setCandidates(preset.candidates)
    setSelectedCandidate(preset.candidates[0])
    setLiveCount(0)
    setIsSearching(false)
  }

  return (
    <div className="w-full max-w-4xl mx-auto mt-8 text-left">
      {/* Primary sentence composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void runPrompt(promptInput)
        }}
        className="rounded-2xl border border-gray-300 dark:border-border bg-white dark:bg-card p-2 shadow-xl focus-within:ring-2 focus-within:ring-indigo-500/40"
      >
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="flex items-center gap-2.5 flex-1 px-3 py-1.5 min-w-0">
            <Bot className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <input
              type="text"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder="Tell Gigr what you need (e.g. Fix a leaking pipe near Yaba)..."
              aria-label="Describe what you need done"
              className="w-full bg-transparent text-sm sm:text-base text-gray-900 dark:text-foreground placeholder:text-gray-400 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={isSearching}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-black dark:bg-white text-white dark:text-black px-5 text-sm font-semibold hover:opacity-90 transition-opacity shrink-0 disabled:opacity-60"
          >
            <Send className="w-4 h-4" />
            {isSearching ? 'Searching…' : 'Ask Agent'}
          </button>
        </div>
      </form>

      {/* One-click prompt presets */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-gray-500 dark:text-muted-foreground mr-1">
          Try one click:
        </span>
        {HERO_PROMPT_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => void runPrompt(preset.prompt, preset)}
            className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
              activePrompt === preset.prompt
                ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-semibold'
                : 'border-gray-200 dark:border-border bg-white dark:bg-card text-gray-600 dark:text-muted-foreground hover:border-gray-400'
            }`}
          >
            {preset.prompt}
          </button>
        ))}
      </div>

      {/* 4-step live conversation & tool trace */}
      <div className="mt-5 rounded-3xl border border-gray-200 dark:border-border bg-gray-950 text-gray-100 p-4 sm:p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-gray-800 pb-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-gray-300">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            <span>Interactive Agent Walkthrough · 4 steps</span>
          </div>
          <span className="text-[11px] font-mono text-gray-400">
            {liveCount > 0 ? `${liveCount} live catalog match(es)` : 'Sample walkthrough data'}
          </span>
        </div>

        {/* Step 1: User Prompt + Step 2: Tool Call */}
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-2xl bg-gray-900 border border-gray-800 p-3.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-gray-400 font-mono">
              <span>1 · PROMPT</span>
              <span>Natural language</span>
            </div>
            <p className="text-sm text-white leading-snug">&ldquo;{activePrompt}&rdquo;</p>
          </div>

          <div className="rounded-2xl bg-gray-900 border border-gray-800 p-3.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-indigo-300 font-mono">
              <span className="inline-flex items-center gap-1">
                <Terminal className="w-3.5 h-3.5" /> 2 · TOOL CALL
              </span>
              <span>agent_tools.py</span>
            </div>
            <p className="text-xs font-mono text-emerald-300 break-all">
              {activePreset.toolName}({activePreset.toolArgsPreview})
            </p>
            <p className="text-[11px] text-gray-400">
              Followed by <span className="font-mono text-gray-300">quote_job_payment</span> &rarr;{' '}
              <span className="font-mono text-gray-300">
                {isNone ? 'propose-contract' : 'prepare_escrow_payment'}
              </span>
            </p>
          </div>
        </div>

        {/* Step 3: Shortlist + Hire button */}
        <div className="rounded-2xl bg-gray-900 border border-gray-800 p-3.5 space-y-3">
          <div className="flex items-center justify-between text-[11px] text-gray-400 font-mono">
            <span className="inline-flex items-center gap-1 text-sky-300">
              <MapPin className="w-3.5 h-3.5" /> 3 · NEARBY SHORTLIST &amp; HIRE
            </span>
            <span>Pick a match to prepare checkout</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {candidates.map((cand) => {
              const chosen = selectedCandidate.id === cand.id
              return (
                <div
                  key={cand.id}
                  className={`rounded-xl border p-3 transition-colors flex flex-col justify-between gap-2.5 ${
                    chosen
                      ? 'border-indigo-500/80 bg-indigo-950/30'
                      : 'border-gray-800 bg-gray-950/60'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
                        <Wrench className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        {cand.name}
                      </span>
                      <span className="text-xs font-bold text-emerald-300 font-mono">
                        {formatNaira(cand.priceNgn)}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-gray-200 line-clamp-1">
                      {cand.serviceTitle}
                    </p>
                    <p className="text-[11px] text-gray-400">
                      {cand.area} · {cand.distanceKm} km away · {cand.note}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCandidate(cand)
                      setStep(4)
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-white text-black px-3 py-1.5 text-xs font-semibold hover:bg-gray-200 transition-colors"
                  >
                    Hire {cand.name} &amp; Quote
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )
            })}
          </div>
        </div>

        {/* Step 4: Payment Confirmation */}
        <div
          className={`rounded-2xl border p-4 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            step === 4
              ? 'border-emerald-500/70 bg-emerald-950/30'
              : 'border-gray-800 bg-gray-900/70'
          }`}
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[11px] font-mono">
              <span className="inline-flex items-center gap-1 text-emerald-300">
                <Shield className="w-3.5 h-3.5" /> 4 · PAYMENT CONFIRMATION
              </span>
              <span className="rounded-full bg-gray-800 px-2 py-0.5 text-gray-300">
                {copy.step4StatusBadge}
              </span>
            </div>
            <p className="text-sm font-semibold text-white">
              {selectedCandidate.name} · {formatNaira(selectedCandidate.priceNgn)} ({selectedCandidate.serviceTitle})
            </p>
            <p className="text-xs text-gray-400">
              {isKora
                ? 'Confirmation-gated: agent quotes upfront, modal collects card/bank/mobile money in-page, and payout releases only after you confirm completion.'
                : isNone
                ? 'Confirmation-gated agreement: scope and price stay attached to the job thread.'
                : 'Confirmation-gated: order prepared upfront and released after you confirm completion.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {step === 4 && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-300">
                <CheckCircle2 className="w-4 h-4" /> Quoted
              </span>
            )}
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2 text-xs font-semibold transition-colors"
            >
              Sign in to Run Live
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
