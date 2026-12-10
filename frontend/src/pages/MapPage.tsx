import { useMemo } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import { MapPin, Navigation } from 'lucide-react'
import { MapExplorer, type MapKindFilter } from '@/components/map/MapExplorer'
import { Button } from '@/components/ui/button'
import { useGeolocation } from '@/hooks/useGeolocation'
import { useAuthStore } from '@/store/authStore'
import { useRadiusStore } from '@/store/radiusStore'
import { isValidCoordinatePair } from '@/lib/geo'

/**
 * Unified map route (/dashboard/map and /map).
 * Displays jobs and services on one map with All / Jobs / Services filtering,
 * live poster-location resolution, and deep-linked pin selection (?job=<id>, ?service=<id>).
 */
export default function MapPage() {
  const [searchParams] = useSearchParams()
  const geo = useGeolocation()
  const { user } = useAuthStore()
  const { radiusKm, setRadiusKm } = useRadiusStore()

  const jobId = searchParams.get('job')
  const serviceId = searchParams.get('service')
  const typeParam = (searchParams.get('type') || '').toLowerCase()

  const initialKindFilter = useMemo<MapKindFilter>(() => {
    if (typeParam === 'jobs' || typeParam === 'job') return 'job'
    if (typeParam === 'services' || typeParam === 'service') return 'service'
    return 'all'
  }, [typeParam])

  const initialSelectedId = jobId || serviceId || null

  const viewerLat = geo.latitude ?? user?.location_lat ?? null
  const viewerLng = geo.longitude ?? user?.location_lng ?? null
  const hasViewerLocation = isValidCoordinatePair(viewerLat, viewerLng)

  return (
    <div className="space-y-5 pb-20 md:pb-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Neighborhood Map</h1>
          <p className="text-sm text-gray-500 dark:text-muted-foreground">
            Browse open jobs and local services together around you.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/dashboard/jobs"
            className="text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 dark:border-border hover:bg-gray-50 dark:hover:bg-muted transition-colors"
          >
            Browse Jobs
          </Link>
          <Link
            to="/dashboard/services"
            className="text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 dark:border-border hover:bg-gray-50 dark:hover:bg-muted transition-colors"
          >
            Browse Services
          </Link>
        </div>
      </div>

      {hasViewerLocation ? (
        <MapExplorer
          latitude={Number(viewerLat)}
          longitude={Number(viewerLng)}
          type="all"
          initialKindFilter={initialKindFilter}
          initialSelectedId={initialSelectedId}
          radiusKm={radiusKm}
          onRadiusChange={setRadiusKm}
          height={560}
        />
      ) : (
        <div className="text-center py-16 px-6 text-gray-500 dark:text-muted-foreground border border-dashed border-gray-200 dark:border-border rounded-xl bg-gray-50 dark:bg-card space-y-3">
          <MapPin className="w-10 h-10 mx-auto text-gray-400" />
          <p className="font-medium text-gray-800 dark:text-foreground">Location access needed</p>
          <p className="text-sm max-w-md mx-auto">
            Enable location access in your browser or save a location on your profile to center the unified map.
          </p>
          <div className="flex justify-center gap-2 pt-1">
            <Button type="button" onClick={() => geo.refresh()} disabled={geo.loading}>
              <Navigation className="w-4 h-4 mr-1.5" />
              {geo.loading ? 'Locating...' : 'Use My Location'}
            </Button>
            <Button type="button" variant="outline" asChild>
              <Link to="/dashboard/profile">Set Location in Profile</Link>
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
