import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { MapContainer, TileLayer, Marker, Popup, Circle, ZoomControl } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { Briefcase, MapPin, Navigation, Wrench } from 'lucide-react'
import api from '@/lib/api'
import { isValidCoordinatePair } from '@/lib/geo'

const OSM_FALLBACK_TILE = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'

const CENTER_LAT = 6.4474
const CENTER_LNG = 3.4723

const JOB_COLOR = '#2563eb'
const SERVICE_COLOR = '#16a34a'

interface PublicServiceMapRow {
  id?: string
  title?: string
  price?: number | string
  latitude?: number | null
  longitude?: number | null
  distance_km?: number
}

interface LandingMapItem {
  id: string
  kind: 'job' | 'service'
  title: string
  price: number
  lat: number
  lng: number
  distanceKm: number
  badge: string
  live?: boolean
}

const SAMPLE_UNIFIED_PINS: LandingMapItem[] = [
  {
    id: 'sample-job-1',
    kind: 'job',
    title: 'Replace cracked iPhone 14 display',
    price: 45000,
    lat: 6.4492,
    lng: 3.4785,
    distanceKm: 0.7,
    badge: 'Open job · Listing location',
  },
  {
    id: 'sample-svc-1',
    kind: 'service',
    title: 'Mobile Phone Screen & Battery Repair',
    price: 42000,
    lat: 6.4418,
    lng: 3.4651,
    distanceKm: 1.0,
    badge: 'Provider · Verified payout',
  },
  {
    id: 'sample-job-2',
    kind: 'job',
    title: 'Kitchen sink leak & valve replacement',
    price: 22000,
    lat: 6.4539,
    lng: 3.4612,
    distanceKm: 1.4,
    badge: 'Open job · Poster live location',
  },
  {
    id: 'sample-svc-2',
    kind: 'service',
    title: 'Emergency Home Plumbing & Electrical',
    price: 24000,
    lat: 6.4395,
    lng: 3.4898,
    distanceKm: 2.1,
    badge: 'Provider · Local vouches',
  },
]

function makeLandingPinIcon(kind: 'job' | 'service', selected: boolean) {
  const color = kind === 'job' ? JOB_COLOR : SERVICE_COLOR
  const radius = kind === 'job' ? '8px' : '9999px'
  const ring = selected ? '0 0 0 4px rgba(99,102,241,0.35), ' : ''
  return L.divIcon({
    className: '',
    html: `<div style="width:28px;height:28px;border-radius:${radius};background:${color};border:2.5px solid #fff;box-shadow:${ring}0 3px 10px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:700;">${
      kind === 'job' ? 'J' : 'S'
    }</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  })
}

export interface LandingUnifiedMapProps {
  onGetStarted: () => void
}

/**
 * Interactive unified map preview for the public landing page.
 * Renders open jobs (blue square markers) and services (green circular markers)
 * on one Leaflet map matching Pass 1's visual conventions.
 */
export function LandingUnifiedMap({ onGetStarted }: LandingUnifiedMapProps) {
  const [kindFilter, setKindFilter] = useState<'all' | 'job' | 'service'>('all')
  const [radiusKm, setRadiusKm] = useState<number>(5)
  const [selectedId, setSelectedId] = useState<string>(SAMPLE_UNIFIED_PINS[0].id)

  const { data: mapConfig } = useQuery<{ tile_light_url: string; attribution: string }>({
    queryKey: ['landing-map-config'],
    queryFn: async () => (await api.get('/location/map-config', { timeout: 4000 })).data,
    staleTime: 24 * 60 * 60 * 1000,
    retry: false,
  })

  const { data: liveServices } = useQuery<PublicServiceMapRow[]>({
    queryKey: ['landing-nearby-services'],
    queryFn: async () => {
      const { data } = await api.get('/services/search/nearby', {
        params: { lat: CENTER_LAT, lon: CENTER_LNG, radius: 25, limit: 8 },
        timeout: 4000,
      })
      return Array.isArray(data) ? data : []
    },
    staleTime: 5 * 60 * 1000,
    retry: false,
  })

  const items = useMemo<LandingMapItem[]>(() => {
    const merged: LandingMapItem[] = [...SAMPLE_UNIFIED_PINS]
    if (Array.isArray(liveServices)) {
      const liveItems: LandingMapItem[] = liveServices
        .filter((s) => isValidCoordinatePair(s.latitude, s.longitude))
        .slice(0, 4)
        .map((s) => ({
          id: String(s.id),
          kind: 'service',
          title: s.title || 'Local Service',
          price: Number(s.price) || 0,
          lat: Number(s.latitude),
          lng: Number(s.longitude),
          distanceKm: typeof s.distance_km === 'number' ? Number(s.distance_km.toFixed(1)) : 2.5,
          badge: 'Live public service listing',
          live: true,
        }))
      if (liveItems.length > 0) {
        return [...liveItems, ...merged.filter((m) => m.kind === 'job')]
      }
    }
    return merged
  }, [liveServices])

  const filtered = useMemo(
    () =>
      items.filter(
        (item) =>
          (kindFilter === 'all' || item.kind === kindFilter) &&
          (radiusKm === 0 || item.distanceKm <= radiusKm),
      ),
    [items, kindFilter, radiusKm],
  )

  const selectedItem =
    filtered.find((item) => item.id === selectedId) ?? filtered[0] ?? items[0]

  return (
    <div className="rounded-3xl border border-gray-200 dark:border-border bg-white dark:bg-card p-4 sm:p-6 shadow-xl space-y-4">
      {/* Top toolbar: All / Jobs / Services + Radius chips */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex rounded-xl border border-gray-200 dark:border-border p-0.5 bg-gray-50 dark:bg-background"
          role="group"
          aria-label="Filter unified map preview"
        >
          {(
            [
              ['all', 'All'],
              ['job', 'Jobs'],
              ['service', 'Services'],
            ] as const
          ).map(([val, label]) => {
            const active = kindFilter === val
            return (
              <button
                key={val}
                type="button"
                onClick={() => setKindFilter(val)}
                aria-pressed={active}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                  active
                    ? 'bg-black text-white dark:bg-white dark:text-black shadow-sm'
                    : 'text-gray-600 dark:text-muted-foreground hover:text-black dark:hover:text-white'
                }`}
              >
                {val === 'job' && <Briefcase className="w-3.5 h-3.5 text-blue-500" />}
                {val === 'service' && <Wrench className="w-3.5 h-3.5 text-green-500" />}
                <span>{label}</span>
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 dark:text-muted-foreground mr-1">
            <Navigation className="w-3.5 h-3.5" /> Radius:
          </span>
          {[2, 5, 10, 0].map((km) => (
            <button
              key={km}
              type="button"
              onClick={() => setRadiusKm(km)}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                radiusKm === km
                  ? 'bg-blue-600 text-white shadow'
                  : 'bg-gray-100 dark:bg-muted text-gray-600 dark:text-muted-foreground hover:bg-gray-200 dark:hover:bg-secondary'
              }`}
            >
              {km === 0 ? 'All' : `${km}km`}
            </button>
          ))}
        </div>
      </div>

      {/* Unified Leaflet map + synced listing panel */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="relative isolate h-[340px] sm:h-[380px] rounded-2xl overflow-hidden border border-gray-200 dark:border-border">
          <MapContainer
            center={[CENTER_LAT, CENTER_LNG]}
            zoom={13}
            zoomControl={false}
            scrollWheelZoom={false}
            className="h-full w-full"
          >
            <ZoomControl position="topright" />
            <TileLayer
              attribution={mapConfig?.attribution ?? OSM_ATTRIBUTION}
              url={mapConfig?.tile_light_url ?? OSM_FALLBACK_TILE}
            />
            {radiusKm > 0 && (
              <Circle
                center={[CENTER_LAT, CENTER_LNG]}
                radius={radiusKm * 1000}
                pathOptions={{
                  color: JOB_COLOR,
                  weight: 1.5,
                  opacity: 0.7,
                  fillColor: JOB_COLOR,
                  fillOpacity: 0.06,
                }}
              />
            )}
            {filtered.map((item) => (
              <Marker
                key={item.id}
                position={[item.lat, item.lng]}
                icon={makeLandingPinIcon(item.kind, selectedItem?.id === item.id)}
                eventHandlers={{ click: () => setSelectedId(item.id) }}
              >
                <Popup>
                  <div className="text-xs font-semibold">{item.title}</div>
                  <div className="text-[11px] text-gray-600">
                    ₦{item.price.toLocaleString('en-NG')} · {item.distanceKm} km
                  </div>
                </Popup>
              </Marker>
            ))}
          </MapContainer>

          <div className="pointer-events-none absolute bottom-3 left-3 z-[400] flex items-center gap-3 rounded-xl bg-white/95 dark:bg-card/95 backdrop-blur border border-gray-200 dark:border-border px-3 py-1.5 text-xs shadow">
            <span className="inline-flex items-center gap-1.5 text-gray-700 dark:text-foreground font-medium">
              <span className="w-2.5 h-2.5 rounded-[3px]" style={{ background: JOB_COLOR }} />
              Jobs
            </span>
            <span className="inline-flex items-center gap-1.5 text-gray-700 dark:text-foreground font-medium">
              <span className="w-2.5 h-2.5 rounded-full" style={{ background: SERVICE_COLOR }} />
              Services
            </span>
          </div>
        </div>

        {/* Selected listing + nearby queue */}
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-gray-200 dark:border-border bg-gray-50/70 dark:bg-background p-4">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs text-gray-500 dark:text-muted-foreground">
              <span className="inline-flex items-center gap-1 font-semibold text-gray-700 dark:text-foreground">
                <MapPin className="w-3.5 h-3.5 text-indigo-500" />
                On the same map ({filtered.length} visible)
              </span>
            </div>
            <div className="space-y-2 max-h-[225px] overflow-y-auto pr-1">
              {filtered.map((item) => {
                const active = selectedItem?.id === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full text-left rounded-xl border p-3 transition-colors ${
                      active
                        ? 'border-indigo-500 bg-white dark:bg-card shadow-sm'
                        : 'border-gray-200 dark:border-border bg-white/70 dark:bg-card/60 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded ${
                          item.kind === 'job'
                            ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                            : 'bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300'
                        }`}
                      >
                        {item.kind === 'job' ? 'Job' : 'Service'}
                      </span>
                      <span className="text-[11px] font-mono text-gray-500 dark:text-muted-foreground">
                        {item.distanceKm} km
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs font-bold text-gray-900 dark:text-foreground line-clamp-1">
                      {item.title}
                    </p>
                    <div className="mt-1 flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-gray-900 dark:text-foreground">
                        ₦{item.price.toLocaleString('en-NG')}
                      </span>
                      <span className="text-gray-500 dark:text-muted-foreground truncate ml-2">
                        {item.badge}
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={onGetStarted}
            className="w-full rounded-xl bg-black dark:bg-white text-white dark:text-black py-2.5 px-4 text-xs font-semibold hover:opacity-90 transition-opacity"
          >
            Sign in to explore live map (/dashboard/map)
          </button>
        </div>
      </div>
    </div>
  )
}
export default LandingUnifiedMap
