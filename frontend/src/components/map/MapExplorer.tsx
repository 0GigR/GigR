import { useCallback, useEffect, useRef, useState, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Briefcase, Wrench, MapPin, Sparkles, X, ExternalLink, Bot, Send } from 'lucide-react'
import { fmtPrice } from '@/store/currencyStore'
import { NeighborhoodMap, type MapPoint } from '@/components/NeighborhoodMap'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { useAgentMapSync } from '@/hooks/useAgentMapSync'
import { useAgentStore } from '@/store/agentStore'
import { isValidCoordinatePair } from '@/lib/geo'

export type MapKindFilter = 'all' | 'job' | 'service'

function detailHrefForPoint(point: MapPoint): string {
  return point.kind === 'job'
    ? `/dashboard/jobs?jobId=${point.id}`
    : `/dashboard/services/${point.id}`
}

/**
 * Unified neighbourhood map explorer for jobs and services.
 *
 * Shows both entity types on one map with All / Jobs / Services filtering,
 * keeps unlocated listings in the synced list without placing them at (0,0),
 * and opens a full-action card (bottom sheet on mobile) when a pin is selected.
 */
export function MapExplorer({
  latitude,
  longitude,
  type = 'all',
  initialKindFilter = 'all',
  initialSelectedId = null,
  radiusKm,
  onRadiusChange,
  height = 520,
}: {
  latitude: number
  longitude: number
  type?: 'jobs' | 'services' | 'all'
  initialKindFilter?: MapKindFilter
  initialSelectedId?: string | null
  radiusKm?: number
  onRadiusChange?: (km: number) => void
  height?: number
}) {
  const [points, setPoints] = useState<MapPoint[]>([])
  const [kindFilter, setKindFilter] = useState<MapKindFilter>(initialKindFilter)
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId)
  const [showHeat, setShowHeat] = useState(false)
  const [reticlePoint, setReticlePoint] = useState<MapPoint | null>(null)
  const [agentPrompt, setAgentPrompt] = useState('')
  const [submittingPrompt, setSubmittingPrompt] = useState(false)
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({})

  useEffect(() => {
    setKindFilter(initialKindFilter)
  }, [initialKindFilter])

  useEffect(() => {
    if (initialSelectedId) {
      setSelectedId(initialSelectedId)
    }
  }, [initialSelectedId])

  const {
    isAgentSearching,
    activeSearchQuery,
    agentMarkers,
    activeTaskId,
    activeTaskQuery,
    hasAgentResults,
    clearAgentPins,
  } = useAgentMapSync()

  const agentMapPoints = useMemo<MapPoint[]>(() => {
    if (!hasAgentResults) return []
    return agentMarkers.map((m) => ({
      id: m.id,
      kind: m.kind,
      lat: isValidCoordinatePair(m.latitude, m.longitude) ? m.latitude : null,
      lng: isValidCoordinatePair(m.latitude, m.longitude) ? m.longitude : null,
      coordinateSource: isValidCoordinatePair(m.latitude, m.longitude) ? 'listing' : null,
      title: m.title,
      price: m.price,
      distanceKm: m.distanceKm ?? undefined,
    }))
  }, [agentMarkers, hasAgentResults])

  // Derive top agent match as default active selection when agent results are plotted.
  const firstAgentPin = useMemo(
    () => agentMapPoints.find((p) => p.lat != null && p.lng != null) ?? agentMapPoints[0] ?? null,
    [agentMapPoints],
  )
  const effectiveSelectedId = selectedId ?? (activeTaskId && firstAgentPin ? firstAgentPin.id : null)

  const handleAgentMapSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = agentPrompt.trim()
    if (!clean || submittingPrompt) return
    setSubmittingPrompt(true)
    try {
      const { submitCommand } = useAgentStore.getState()
      await submitCommand(clean)
      setAgentPrompt('')
    } finally {
      setSubmittingPrompt(false)
    }
  }

  const handleResults = useCallback((next: MapPoint[]) => setPoints(next), [])

  useEffect(() => {
    if (!effectiveSelectedId) return
    itemRefs.current[effectiveSelectedId]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [effectiveSelectedId])

  const combinedPoints = useMemo<MapPoint[]>(() => {
    if (!hasAgentResults) return points
    const agentMapPoints: MapPoint[] = agentMarkers
      .filter((m) => kindFilter === 'all' || m.kind === kindFilter)
      .map((m) => ({
        id: m.id,
        kind: m.kind,
        lat: isValidCoordinatePair(m.latitude, m.longitude) ? m.latitude : null,
        lng: isValidCoordinatePair(m.latitude, m.longitude) ? m.longitude : null,
        coordinateSource: isValidCoordinatePair(m.latitude, m.longitude) ? 'listing' : null,
        title: m.title,
        price: m.price,
        distanceKm: m.distanceKm ?? undefined,
      }))
    const existingIds = new Set(agentMapPoints.map((p) => p.id))
    const remainder = points.filter((p) => !existingIds.has(p.id))
    return [...agentMapPoints, ...remainder]
  }, [points, agentMarkers, hasAgentResults, kindFilter])

  useEffect(() => {
    if (!selectedId) return
    const match = combinedPoints.find((p) => p.id === selectedId) ?? null
    if (match) setReticlePoint(match)
  }, [selectedId, combinedPoints])

  const sorted = useMemo(() => {
    return [...combinedPoints].sort((a, b) => {
      const da = a.distanceKm ?? Number.POSITIVE_INFINITY
      const db = b.distanceKm ?? Number.POSITIVE_INFINITY
      return da - db
    })
  }, [combinedPoints])

  const unplacedCount = useMemo(
    () => sorted.filter((p) => p.lat == null || p.lng == null).length,
    [sorted],
  )

  return (
    <div className="space-y-3">
      {/* Inline agentic map bar: type what you need and the agent plots results right onto the map */}
      <form
        onSubmit={handleAgentMapSubmit}
        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 rounded-2xl border border-gray-200 dark:border-border bg-white dark:bg-card p-2 shadow-sm focus-within:ring-2 focus-within:ring-indigo-500/35"
      >
        <div className="flex items-center gap-2.5 flex-1 px-2.5 py-1 min-w-0">
          <Bot className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <input
            type="text"
            value={agentPrompt}
            onChange={(e) => setAgentPrompt(e.target.value)}
            placeholder="Ask Gigr agent to place help on the map (e.g. plumber near me)..."
            aria-label="Ask Gigr agent on the map"
            className="w-full bg-transparent text-sm text-gray-900 dark:text-foreground placeholder:text-gray-400 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={submittingPrompt || !agentPrompt.trim()}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-black dark:bg-white text-white dark:text-black px-4 text-xs font-semibold hover:opacity-90 transition-opacity disabled:opacity-50 shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
          {submittingPrompt || isAgentSearching ? 'Searching…' : 'Plot on Map'}
        </button>
      </form>

      {/* Kind filter bar: All / Jobs / Services */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex rounded-xl border border-gray-200 dark:border-border p-0.5 bg-gray-50 dark:bg-card"
          role="group"
          aria-label="Filter map listings"
        >
          {([
            ['all', 'All'],
            ['job', 'Jobs'],
            ['service', 'Services'],
          ] as const).map(([value, label]) => {
            const active = kindFilter === value
            return (
              <button
                key={value}
                type="button"
                onClick={() => setKindFilter(value)}
                aria-pressed={active}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                  active
                    ? 'bg-black text-white dark:bg-white dark:text-black shadow-sm'
                    : 'text-gray-600 dark:text-muted-foreground hover:text-black dark:hover:text-white'
                }`}
              >
                {value === 'job' && <Briefcase className="w-3.5 h-3.5 text-blue-500" />}
                {value === 'service' && <Wrench className="w-3.5 h-3.5 text-green-500" />}
                <span>{label}</span>
              </button>
            )
          })}
        </div>

        {unplacedCount > 0 && (
          <p className="text-xs text-amber-700 dark:text-amber-400 font-medium">
            {unplacedCount} listing{unplacedCount === 1 ? '' : 's'} with no resolvable location (in list, not pinned)
          </p>
        )}
      </div>

      {/* Agent Live Search & Overlay Banners */}
      {isAgentSearching && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-gray-900 dark:bg-card border border-gray-800 dark:border-border text-gray-200 text-xs animate-pulse">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping shrink-0" />
          <span className="font-semibold text-white">Assistant Active</span>
          <span className="text-gray-400 truncate">Scanning providers for &quot;{activeSearchQuery}&quot;</span>
        </div>
      )}
      {hasAgentResults && (
        <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-gray-900 dark:bg-card border border-gray-800 dark:border-border text-gray-100 text-xs shadow-xs">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
            <span className="font-semibold text-white shrink-0">Assistant Search Results</span>
            <span className="text-gray-400 truncate">
              ({agentMarkers.length} match{agentMarkers.length === 1 ? '' : 'es'}
              {activeTaskQuery ? ` for "${activeTaskQuery}"` : ''})
            </span>
          </div>
          <button
            type="button"
            onClick={clearAgentPins}
            className="text-xs text-gray-400 hover:text-white hover:underline ml-2 cursor-pointer shrink-0 font-medium"
          >
            Clear Overlay
          </button>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-2">
          <ErrorBoundary compact label="The map" resetKey={`${latitude},${longitude}`}>
            <div className="relative">
              <NeighborhoodMap
                latitude={latitude}
                longitude={longitude}
                type={type}
                kindFilter={kindFilter}
                radiusKm={radiusKm}
                onRadiusChange={onRadiusChange}
                height={height}
                selectedId={effectiveSelectedId}
                agentPins={agentMapPoints}
                onSelect={(_kind, id) => {
                  setSelectedId(id)
                  const match = combinedPoints.find((p) => p.id === id) ?? null
                  setReticlePoint(match)
                }}
                onSelectCleared={() => {
                  setSelectedId(null)
                  setReticlePoint(null)
                }}
                onResults={handleResults}
                showHeat={showHeat}
                onShowHeatChange={setShowHeat}
              />

              {isAgentSearching && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl"
                >
                  <div
                    className="absolute inset-0 animate-rotate-beam"
                    style={{
                      background:
                        'conic-gradient(from 0deg, transparent 0deg, rgba(255, 255, 255, 0.12) 30deg, transparent 60deg)',
                      transformOrigin: 'center center',
                    }}
                  />
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <div className="relative w-12 h-12">
                      <div className="absolute inset-0 rounded-full border border-white/30" />
                      <div className="absolute inset-3 rounded-full border border-white/50" />
                      <div className="absolute top-1/2 left-0 right-0 h-px bg-white/30 -translate-y-1/2" />
                      <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/30 -translate-x-1/2" />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </ErrorBoundary>

          {/* Selected pin action panel: desktop inline card, mobile bottom sheet */}
          {reticlePoint && (
            <div
              role="region"
              aria-label="Selected listing"
              className="fixed inset-x-0 bottom-16 z-30 rounded-t-2xl border-t border-gray-200 dark:border-border bg-white dark:bg-card p-4 shadow-2xl space-y-2.5 md:static md:z-auto md:rounded-xl md:border md:shadow-none md:p-3.5"
            >
              <div className="w-10 h-1 rounded-full bg-gray-300 dark:bg-muted mx-auto md:hidden" />
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded ${
                        reticlePoint.kind === 'job'
                          ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                          : 'bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300'
                      }`}
                    >
                      {reticlePoint.kind === 'job' ? <Briefcase className="w-3 h-3" /> : <Wrench className="w-3 h-3" />}
                      {reticlePoint.kind === 'job' ? 'Job' : 'Service'}
                    </span>
                    {reticlePoint.distanceKm != null ? (
                      <span className="text-xs text-gray-500 dark:text-muted-foreground font-mono">
                        {reticlePoint.distanceKm.toFixed(2)} km away
                          <span className="text-gray-400 dark:text-muted-foreground">
                            {' '}· ~{Math.max(1, Math.round((reticlePoint.distanceKm / 18) * 60))} min drive
                          </span>
                      </span>
                    ) : (
                      <span className="text-xs text-amber-700 dark:text-amber-400">
                        No location pin
                      </span>
                    )}
                    {reticlePoint.coordinateSource === 'poster' && (
                      <span className="text-[11px] text-amber-700 dark:text-amber-400">
                        Poster&apos;s live location
                      </span>
                    )}
                  </div>
                  <h3 className="font-semibold text-sm text-gray-900 dark:text-foreground truncate">
                    {reticlePoint.title}
                  </h3>
                  <p className="text-sm font-bold text-gray-900 dark:text-foreground">
                    {fmtPrice(reticlePoint.price)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReticlePoint(null)
                    setSelectedId(null)
                  }}
                  className="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 p-1 rounded-md hover:bg-gray-100 dark:hover:bg-muted transition-colors"
                  aria-label="Close selection"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <Link
                  to={detailHrefForPoint(reticlePoint)}
                  className="inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg bg-black dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 transition-opacity"
                >
                  <span>Open {reticlePoint.kind === 'job' ? 'Job' : 'Service'}</span>
                  <ExternalLink className="w-3 h-3" />
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    const { submitCommand } = useAgentStore.getState()
                    submitCommand(`Request ${reticlePoint.title}`)
                    setReticlePoint(null)
                  }}
                  className="py-1.5 px-3 rounded-lg bg-gray-100 dark:bg-muted hover:bg-gray-200 dark:hover:bg-secondary text-gray-900 dark:text-foreground text-xs font-semibold transition-colors"
                >
                  Request
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const { submitCommand } = useAgentStore.getState()
                    submitCommand(
                      `Negotiate the best price for ${reticlePoint.title} at ID ${reticlePoint.id}`,
                    )
                    setReticlePoint(null)
                  }}
                  className="py-1.5 px-3 rounded-lg border border-gray-200 dark:border-border hover:bg-gray-100 dark:hover:bg-muted text-gray-700 dark:text-foreground text-xs font-medium transition-colors"
                >
                  Auto-Negotiate
                </button>
              </div>
            </div>
          )}
        </div>

        <div
          className="rounded-xl border border-gray-200 dark:border-border bg-white dark:bg-card overflow-y-auto"
          style={{ maxHeight: height }}
        >
          <div className="px-4 py-3 border-b border-gray-100 dark:border-border flex items-center justify-between sticky top-0 bg-white/95 dark:bg-card/95 backdrop-blur">
            <span className="text-sm font-semibold text-gray-800 dark:text-foreground">
              Nearby
            </span>
            <span className="text-xs text-gray-500 dark:text-muted-foreground">
              {sorted.length} {sorted.length === 1 ? 'listing' : 'listings'}
            </span>
          </div>

          {sorted.length === 0 ? (
            <div className="p-6 text-center text-sm text-gray-500 dark:text-muted-foreground">
              <MapPin className="w-6 h-6 mx-auto mb-2 text-gray-300" />
              Nothing in this area yet. Try a wider radius.
            </div>
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-border">
              {sorted.map((point) => {
                const isJob = point.kind === 'job'
                const active = point.id === selectedId
                const unplaced = point.lat == null || point.lng == null
                return (
                  <li key={`${point.kind}-${point.id}`}>
                    <button
                      type="button"
                      ref={(el) => {
                        itemRefs.current[point.id] = el
                      }}
                      onClick={() => {
                        setSelectedId(point.id)
                        setReticlePoint(point)
                      }}
                      className={`w-full text-left px-4 py-3 transition-colors ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-950/40'
                          : 'hover:bg-gray-50 dark:hover:bg-muted/60'
                      }`}
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded ${
                            isJob
                              ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                              : 'bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300'
                          }`}
                        >
                          {isJob ? <Briefcase className="w-3 h-3" /> : <Wrench className="w-3 h-3" />}
                          {isJob ? 'Job' : 'Service'}
                        </span>
                        {point.distanceKm != null && (
                          <span className="text-[11px] text-gray-500 dark:text-muted-foreground">
                            {point.distanceKm} km
                          </span>
                        )}
                        {unplaced && (
                          <span className="text-[10px] text-amber-700 dark:text-amber-400 font-medium">
                            No pin
                          </span>
                        )}
                        {point.outsideRadius && !unplaced && (
                          <span className="text-[10px] text-gray-400 font-medium">
                            Outside radius
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-sm font-medium text-gray-900 dark:text-foreground line-clamp-1">
                        {point.title}
                      </p>
                      {point.description && (
                        <p className="text-xs text-gray-500 dark:text-muted-foreground line-clamp-2 mt-0.5">
                          {point.description}
                        </p>
                      )}
                      <div className="mt-1 flex items-center justify-between">
                        <span className="text-sm font-semibold text-gray-900 dark:text-foreground">
                          {fmtPrice(point.price)}
                        </span>
                        <Link
                          to={detailHrefForPoint(point)}
                          onClick={(event) => event.stopPropagation()}
                          className={`text-xs font-medium hover:underline ${
                            isJob ? 'text-blue-600 dark:text-blue-400' : 'text-green-600 dark:text-green-400'
                          }`}
                        >
                          View
                        </Link>
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
