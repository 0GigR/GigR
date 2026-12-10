/**
 * useAgentMapSync.ts — React hook synchronizing background agent activity with the map.
 *
 * Extracts both services and jobs (with coordinates) from completed agent tasks so
 * the unified map can render live pins directly on the Leaflet canvas as well as
 * highlight the top match.
 */

import { useState, useMemo, useCallback, useEffect } from 'react'
import { useAgentStore, AgentTask } from '@/store/agentStore'
import { isFeatureEnabled } from '@/lib/featureFlags'
import { isValidCoordinatePair } from '@/lib/geo'

export interface AgentMapPinItem {
  id: string
  title: string
  price: number
  latitude: number
  longitude: number
  kind: 'service' | 'job'
  distanceKm?: number | null
}

const DISMISSED_TASKS_KEY = 'gigr:dismissed_agent_map_tasks'
const MAX_OVERLAY_AGE_MS = 15 * 60 * 1000

function getStoredDismissedIds(): Set<string> {
  if (typeof window === 'undefined') return new Set()
  try {
    const raw = localStorage.getItem(DISMISSED_TASKS_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    return new Set(Array.isArray(parsed) ? parsed : [])
  } catch {
    return new Set()
  }
}

function persistDismissedIds(ids: Set<string>) {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(DISMISSED_TASKS_KEY, JSON.stringify(Array.from(ids)))
  } catch {
    // Ignore storage quota errors
  }
}

function mapRowsToPins(rows: unknown, kind: 'service' | 'job'): AgentMapPinItem[] {
  if (!Array.isArray(rows)) return []
  const pins: AgentMapPinItem[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const item = row as Record<string, unknown>
    const lat = Number(item.latitude)
    const lng = Number(item.longitude)
    if (isValidCoordinatePair(lat, lng)) {
      pins.push({
        id: String(item.id),
        title: String(item.title || (kind === 'job' ? 'Job Listing' : 'Service Provider')),
        price: Number(item.price || 0),
        latitude: lat,
        longitude: lng,
        kind,
        distanceKm: typeof item.distance_km === 'number' ? item.distance_km : null,
      })
    }
  }
  return pins
}

/** Pure helper extracting service + job map pins from a completed agent task. */
export function extractPinsFromTask(task: AgentTask): AgentMapPinItem[] {
  const collected: AgentMapPinItem[] = []
  const seen = new Set<string>()
  const pushUnique = (pins: AgentMapPinItem[]) => {
    for (const p of pins) {
      const k = `${p.kind}:${p.id}`
      if (!seen.has(k)) {
        seen.add(k)
        collected.push(p)
      }
    }
  }

  for (const logItem of task.logs || []) {
    const payload = logItem.data as Record<string, unknown> | null | undefined
    if (!payload) continue
    if (payload.render_type === 'service_cards' || Array.isArray(payload.services)) {
      pushUnique(mapRowsToPins(payload.services, 'service'))
    }
    if (payload.render_type === 'job_cards' || Array.isArray(payload.jobs)) {
      pushUnique(mapRowsToPins(payload.jobs, 'job'))
    }
  }

  if (task.result && typeof task.result === 'object') {
    const res = task.result as Record<string, unknown>
    pushUnique(mapRowsToPins(res.services, 'service'))
    pushUnique(mapRowsToPins(res.jobs, 'job'))
  }

  return collected
}

function resolveLatestAgentPins(
  tasks: AgentTask[],
  clearedTaskIds: Set<string>,
  isMapFeatureActive: boolean,
  nowMs: number,
) {
  if (!isMapFeatureActive) {
    return { agentMarkers: [] as AgentMapPinItem[], activeTaskId: null as string | null, activeTaskQuery: '' }
  }
  for (const task of tasks) {
    if (clearedTaskIds.has(task.id)) continue
    if (task.status !== 'completed') continue
    const ts = task.completed_at || task.updated_at || task.created_at
    if (!ts) continue
    const ageMs = nowMs - new Date(ts).getTime()
    if (isNaN(ageMs) || ageMs > MAX_OVERLAY_AGE_MS) continue

    const pins = extractPinsFromTask(task)
    if (pins.length > 0) {
      return {
        agentMarkers: pins,
        activeTaskId: task.id,
        activeTaskQuery: task.command_text,
      }
    }
  }
  return { agentMarkers: [] as AgentMapPinItem[], activeTaskId: null as string | null, activeTaskQuery: '' }
}

export function useAgentMapSync() {
  const tasks = useAgentStore((state) => state.tasks)
  const isMapFeatureActive = isFeatureEnabled('mapResults')
  const [clearedTaskIds, setClearedTaskIds] = useState<Set<string>>(() => getStoredDismissedIds())
  const [nowMs, setNowMs] = useState<number>(() => Date.now())

  useEffect(() => {
    const t = setTimeout(() => setNowMs(Date.now()), 0)
    return () => clearTimeout(t)
  }, [tasks])

  const activeSearchTask = useMemo<AgentTask | null>(() => {
    return (
      tasks.find(
        (t) =>
          (t.status === 'running' || t.status === 'queued') &&
          ['find_service', 'find_job', 'search', 'negotiate', 'proactive_hunt', 'pending', 'generic'].includes(
            t.task_type,
          ),
      ) || null
    )
  }, [tasks])

  const isAgentSearching = Boolean(activeSearchTask) && isMapFeatureActive
  const activeSearchQuery = activeSearchTask?.command_text || ''

  const latestResult = useMemo(
    () => resolveLatestAgentPins(tasks, clearedTaskIds, isMapFeatureActive, nowMs),
    [tasks, clearedTaskIds, isMapFeatureActive, nowMs],
  )

  const clearAgentPins = useCallback(() => {
    const allTaskIds = new Set(tasks.map((t) => t.id))
    setClearedTaskIds((prev) => {
      const next = new Set([...prev, ...allTaskIds])
      persistDismissedIds(next)
      return next
    })
  }, [tasks])

  return {
    isAgentSearching,
    activeSearchQuery,
    agentMarkers: latestResult.agentMarkers,
    activeTaskId: latestResult.activeTaskId,
    activeTaskQuery: latestResult.activeTaskQuery,
    hasAgentResults: latestResult.agentMarkers.length > 0,
    clearAgentPins,
  }
}
