import { useState } from 'react'
import { ArrowRight, MapPin, MessageSquare, Send, Wrench } from 'lucide-react'
import api from '@/lib/api'
import { HERO_PROMPT_PRESETS, type HeroPromptPreset } from '@/lib/landingContent'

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
  travelTime: string
  priceText: string
  note: string
}

function formatNairaWords(amount: number): string {
  return `${Math.round(amount).toLocaleString('en-NG')} naira`
}

function matchPreset(text: string): HeroPromptPreset {
  const lower = text.toLowerCase()
  if (lower.includes('plumb') || lower.includes('sink') || lower.includes('leak') || lower.includes('pipe') || lower.includes('tap')) {
    return HERO_PROMPT_PRESETS[1]
  }
  if (lower.includes('phone') || lower.includes('screen') || lower.includes('lekki')) {
    return HERO_PROMPT_PRESETS[2]
  }
  return HERO_PROMPT_PRESETS[0]
}

export interface AgentHeroDemoProps {
  onOpenAuth: () => void
}

/**
 * Editable plain-English sentence box in the hero.
 * Monochrome paper styling only; visitors type what they need or tap an example.
 */
export function AgentHeroDemo({ onOpenAuth }: AgentHeroDemoProps) {
  const initialPreset = HERO_PROMPT_PRESETS[0]
  const [promptInput, setPromptInput] = useState(initialPreset.prompt)
  const [activePrompt, setActivePrompt] = useState(initialPreset.prompt)
  const [candidates, setCandidates] = useState<ShortlistCandidate[]>(initialPreset.candidates)
  const [hasSubmitted, setHasSubmitted] = useState(false)
  const [isSearching, setIsSearching] = useState(false)
  const [liveCount, setLiveCount] = useState<number>(0)

  const handleSearch = async (rawPrompt: string, explicitPreset?: HeroPromptPreset) => {
    const clean = rawPrompt.trim() || HERO_PROMPT_PRESETS[0].prompt
    const preset = explicitPreset ?? matchPreset(clean)
    setPromptInput(clean)
    setActivePrompt(clean)
    setHasSubmitted(true)
    setIsSearching(true)

    try {
      const words = clean
        .replace(/[^a-zA-Z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 3 && !['near', 'mine', 'have', 'light', 'this', 'evening', 'today'].includes(w.toLowerCase()))
      const term = explicitPreset?.searchHint || words.slice(0, 2).join(' ') || 'electrician'
      const res = await api.get('/services/search/text', {
        params: { q: term, limit: 3 },
        timeout: 4000,
      })
      const rows = Array.isArray(res.data) ? res.data : []
      if (rows.length > 0) {
        const mapped: ShortlistCandidate[] = rows.slice(0, 2).map((svc: PublicServiceRow) => {
          const mins = typeof svc.distance_km === 'number' ? Math.max(4, Math.round(svc.distance_km * 4)) : 10
          const priceNum = Number(svc.price) > 0 ? Number(svc.price) : 18000
          return {
            id: String(svc.id),
            name: svc.provider_name || 'Verified neighbour',
            serviceTitle: svc.title || 'Local service',
            area: 'Nearby street',
            travelTime: `About ${mins} minutes away`,
            priceText: formatNairaWords(priceNum),
            note: 'Listed nearby',
          }
        })
        setCandidates(mapped)
        setLiveCount(rows.length)
        setIsSearching(false)
        return
      }
    } catch {
      // Offline or public catalog empty: fall back cleanly to matching local example cards.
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
          void handleSearch(promptInput)
        }}
        className="rounded-2xl border-2 border-[#0A0A0A] bg-[#FFFFFF] p-2 shadow-[4px_6px_0_0_rgba(10,10,10,0.12)] focus-within:ring-2 focus-within:ring-[#0A0A0A]/25"
      >
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="flex items-center gap-2.5 flex-1 px-3 py-1.5 min-w-0">
            <MessageSquare className="w-5 h-5 text-[#0A0A0A] shrink-0" />
            <input
              type="text"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder="Say what you need help with (e.g. My lights are out tonight)..."
              aria-label="Tell Gigr what you need"
              className="w-full bg-transparent text-sm sm:text-base text-[#0A0A0A] placeholder:text-[#6B6B6B] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={isSearching}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#0A0A0A] text-[#FFFFFF] px-5 text-sm font-bold hover:opacity-90 transition-opacity shrink-0 disabled:opacity-60"
          >
            <Send className="w-4 h-4" />
            {isSearching ? 'Looking…' : 'Ask Gigr'}
          </button>
        </div>
      </form>

      <div className="mt-3 flex flex-wrap items-center justify-center sm:justify-start gap-2">
        <span className="text-xs font-semibold text-[#6B6B6B] mr-1">Try saying:</span>
        {HERO_PROMPT_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => void handleSearch(preset.prompt, preset)}
            className={`text-xs px-3 py-1.5 rounded-full border transition-colors text-left ${
              hasSubmitted && activePrompt === preset.prompt
                ? 'border-[#0A0A0A] bg-[#0A0A0A] text-[#FFFFFF] font-semibold'
                : 'border-[#E5E5E5] bg-[#FFFFFF] text-[#0A0A0A] hover:border-[#0A0A0A]'
            }`}
          >
            {preset.prompt}
          </button>
        ))}
      </div>

      {hasSubmitted && (
        <div
          role="region"
          aria-label="Nearby matches"
          className="mt-4 rounded-2xl border-2 border-[#0A0A0A] bg-[#FFFFFF] p-4 shadow-[4px_6px_0_0_rgba(10,10,10,0.1)] space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6B6B6B]">
            <span className="inline-flex items-center gap-1.5 font-bold text-[#0A0A0A]">
              <MapPin className="w-3.5 h-3.5 text-[#0A0A0A]" />
              {liveCount > 0 ? `${liveCount} nearby match(es) found` : 'People nearby ready to help'}
            </span>
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex items-center gap-1 font-bold text-[#0A0A0A] underline underline-offset-4"
            >
              Sign in to ask them <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {candidates.map((cand) => (
              <div
                key={cand.id}
                className="rounded-xl border border-[#E5E5E5] bg-[#F5F5F5] p-3 flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0A0A0A]">
                      <Wrench className="w-3.5 h-3.5 text-[#0A0A0A]" />
                      {cand.name}
                    </span>
                    <span className="text-xs font-bold text-[#0A0A0A]">{cand.priceText}</span>
                  </div>
                  <p className="text-xs font-semibold text-[#0A0A0A] mt-1">{cand.serviceTitle}</p>
                  <p className="text-[11px] text-[#6B6B6B] mt-0.5">
                    {cand.area} · {cand.travelTime}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#0A0A0A] bg-[#FFFFFF] px-3 py-1.5 text-xs font-bold text-[#0A0A0A] hover:bg-[#0A0A0A] hover:text-[#FFFFFF] transition-colors"
                >
                  Ask {cand.name.split(' ')[0]} to come <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
