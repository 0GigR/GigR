import { useState } from 'react'
import { ArrowRight, Bot, MapPin, Send, Wrench } from 'lucide-react'
import api from '@/lib/api'
import { HERO_PROMPT_PRESETS, type AgentPromptPreset } from '@/lib/landingContent'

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
    return HERO_PROMPT_PRESETS[2]
  }
  if (lower.includes('iphone') || lower.includes('screen') || lower.includes('phone') || lower.includes('lekki')) {
    return HERO_PROMPT_PRESETS[1]
  }
  return HERO_PROMPT_PRESETS[0]
}

export interface AgentHeroDemoProps {
  onOpenAuth: () => void
}

/**
 * Interactive above-the-fold sentence composer on paper.
 * Visitors can type any sentence or click a preset; live public catalog search runs
 * against `/services/search/text` without rendering a dark terminal walkthrough panel.
 */
export function AgentHeroDemo({ onOpenAuth }: AgentHeroDemoProps) {
  const initialPreset = HERO_PROMPT_PRESETS[0]
  const [promptInput, setPromptInput] = useState(initialPreset.prompt)
  const [activePrompt, setActivePrompt] = useState(initialPreset.prompt)
  const [candidates, setCandidates] = useState<ShortlistCandidate[]>(initialPreset.candidates)
  const [hasSubmitted, setHasSubmitted] = useState(false)
  const [isSearching, setIsSearching] = useState(false)
  const [liveCount, setLiveCount] = useState<number>(0)

  const runPrompt = async (rawPrompt: string, explicitPreset?: AgentPromptPreset) => {
    const clean = rawPrompt.trim() || HERO_PROMPT_PRESETS[0].prompt
    const preset = explicitPreset ?? matchPreset(clean)
    setPromptInput(clean)
    setActivePrompt(clean)
    setHasSubmitted(true)
    setIsSearching(true)

    try {
      const searchWords = clean
        .replace(/[^a-zA-Z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(
          (w) =>
            w.length > 3 &&
            ![
              'near',
              'around',
              'under',
              'quote',
              'find',
              'book',
              'someone',
              'today',
              'tonight',
              'this',
              'afternoon',
              'neighbours',
              'have',
              'light',
              'mine',
            ].includes(w.toLowerCase()),
        )
      const query = searchWords.slice(0, 3).join(' ') || 'electrician'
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
          distanceKm: typeof svc.distance_km === 'number' ? Number(svc.distance_km.toFixed(1)) : 1.2,
          priceNgn: Number(svc.price) > 0 ? Number(svc.price) : preset.candidates[0].priceNgn,
          note: 'Live catalog match',
          live: true,
        }))
        setCandidates(mapped)
        setLiveCount(rows.length)
        setIsSearching(false)
        return
      }
    } catch {
      // Offline or public catalog empty: fall back cleanly to matching sample providers.
    }

    setCandidates(preset.candidates)
    setLiveCount(0)
    setIsSearching(false)
  }

  return (
    <div className="w-full max-w-3xl mx-auto mt-7 text-left">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void runPrompt(promptInput)
        }}
        className="rounded-2xl border-2 border-[#060D17] bg-[#FAF7F2] p-2 shadow-[4px_6px_0_0_rgba(6,13,23,0.14)] focus-within:ring-2 focus-within:ring-[#5B40FF]/40"
      >
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="flex items-center gap-2.5 flex-1 px-3 py-1.5 min-w-0">
            <Bot className="w-5 h-5 text-[#5B40FF] shrink-0" />
            <input
              type="text"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder="Tell Gigr what happened (e.g. My lights are off tonight, find an electrician)..."
              aria-label="Describe what you need done"
              className="w-full bg-transparent text-sm sm:text-base text-[#060D17] placeholder:text-[#64748B] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={isSearching}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#5B40FF] border-2 border-[#060D17] text-[#FAF7F2] px-5 text-sm font-bold hover:opacity-95 transition-opacity shrink-0 disabled:opacity-60"
          >
            <Send className="w-4 h-4" />
            {isSearching ? 'Searching…' : 'Ask Agent'}
          </button>
        </div>
      </form>

      <div className="mt-3 flex flex-wrap items-center justify-center sm:justify-start gap-2">
        <span className="text-xs font-semibold text-[#64748B] mr-1">Try a sentence:</span>
        {HERO_PROMPT_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => void runPrompt(preset.prompt, preset)}
            className={`text-xs px-3 py-1.5 rounded-full border transition-colors text-left ${
              hasSubmitted && activePrompt === preset.prompt
                ? 'border-[#060D17] bg-[#5B40FF] text-[#FAF7F2] font-semibold'
                : 'border-[#060D17]/25 bg-[#FAF7F2] text-[#060D17] hover:border-[#060D17]'
            }`}
          >
            {preset.prompt}
          </button>
        ))}
      </div>

      {hasSubmitted && (
        <div
          role="region"
          aria-label="Agent search preview"
          className="mt-4 rounded-2xl border-2 border-[#060D17] bg-[#FAF7F2] p-4 shadow-[4px_6px_0_0_rgba(6,13,23,0.12)] space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#060D17]">
              <MapPin className="w-3.5 h-3.5 text-[#5B40FF]" />
              {liveCount > 0 ? `${liveCount} nearby catalog match(es)` : 'Nearby shortlist preview'}
            </span>
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex items-center gap-1 font-bold text-[#5B40FF] hover:underline"
            >
              Sign in to request a match <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {candidates.map((cand) => (
              <div
                key={cand.id}
                className="rounded-xl border border-[#060D17]/25 bg-white p-3 flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#060D17]">
                      <Wrench className="w-3.5 h-3.5 text-[#34D399]" />
                      {cand.name}
                    </span>
                    <span className="text-xs font-bold font-mono text-[#060D17]">
                      {formatNaira(cand.priceNgn)}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-[#060D17] mt-1">{cand.serviceTitle}</p>
                  <p className="text-[11px] text-[#64748B] mt-0.5">
                    {cand.area} · {cand.distanceKm} km · {cand.note}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#060D17] bg-[#FAF7F2] px-3 py-1.5 text-xs font-semibold text-[#060D17] hover:bg-[#5B40FF] hover:text-[#FAF7F2] transition-colors"
                >
                  Approve &amp; Request <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
