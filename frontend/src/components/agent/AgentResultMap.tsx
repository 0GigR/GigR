/**
 * AgentResultMap.tsx — Compact geospatial summary linking agent search results to the unified map.
 *
 * Replaces the duplicate inline Leaflet instance so only the unified /dashboard/map
 * renders listing pins, keeping one map source of truth across the product.
 */

import React, { useMemo } from 'react'
import { MapPin, ExternalLink } from 'lucide-react'
import { resolveListingCoordinates } from '@/lib/geo'

export interface AgentMapItem {
  id: string
  title: string
  price: number
  price_display?: string | null
  description?: string | null
  latitude?: number | null
  longitude?: number | null
  poster_latitude?: number | null
  poster_longitude?: number | null
  distance_km?: number | null
  outside_radius?: boolean | null
  kind?: 'service' | 'job'
  provider_id?: string | null
  provider_name?: string | null
  provider_avatar?: string | null
  client_id?: string | null
  client_name?: string | null
  client_avatar?: string | null
}

interface AgentResultMapProps {
  items: AgentMapItem[]
  onSelectItem?: (itemId: string) => void
  onNavigateToMap?: () => void
}

export default function AgentResultMap({
  items,
  onNavigateToMap,
}: AgentResultMapProps): React.ReactElement | null {
  const placedCount = useMemo(
    () => items.filter((item) => resolveListingCoordinates(item) !== null).length,
    [items],
  )
  const unplacedCount = items.length - placedCount

  if (items.length === 0 || !onNavigateToMap) {
    return null
  }

  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-gray-200 dark:border-border bg-gray-50 dark:bg-card text-xs">
      <div className="flex items-center gap-2 min-w-0">
        <MapPin className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
        <span className="font-medium text-gray-800 dark:text-foreground truncate">
          {placedCount} pinned on map
          {unplacedCount > 0 ? ` · ${unplacedCount} without location` : ''}
        </span>
      </div>
      <button
        type="button"
        onClick={onNavigateToMap}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-black dark:bg-white text-white dark:text-black text-[11px] font-semibold hover:opacity-90 transition-opacity shrink-0"
      >
        <span>Open Map</span>
        <ExternalLink className="w-3 h-3" />
      </button>
    </div>
  )
}
