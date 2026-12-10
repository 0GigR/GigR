import { fmtPrice } from '@/store/currencyStore'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Send, MapPin, Loader2, Star, Navigation, MessageCircle, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import api, { extractError } from '@/lib/api'
import type { components } from '@/types/api'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { useGeolocation } from '@/hooks/useGeolocation'
import { useAuthStore } from '@/store/authStore'

type Service = components['schemas']['ServiceOut']
type User = components['schemas']['UserOut']
type RatingOut = {
  id: string
  job_id: string
  rater_id: string
  ratee_id: string
  score: number
  comment?: string | null
  created_at: string
  rater_name?: string | null
  rater_image?: string | null
  job_title?: string | null
}

/** OSRM/geocode payloads coming back from /location/route. */
type RouteInfo = {
  distance_km: number | null
  duration_min: number | null
  /** GeoJSON order: [lon, lat] pairs. */
  geometry?: [number, number][] | null
  approximate?: boolean
}

export default function ServiceDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user } = useAuthStore()

  const { data: service, isLoading: serviceLoading, error: serviceError } = useQuery<Service>({
    queryKey: ['service', id],
    queryFn: async () => {
      const { data } = await api.get(`/services/${id}`)
      return data
    },
    enabled: !!id,
  })

  const { data: provider, isLoading: providerLoading } = useQuery<User>({
    queryKey: ['user', service?.provider_id],
    queryFn: async () => {
      const { data } = await api.get(`/users/${service?.provider_id}`)
      return data
    },
    enabled: !!service?.provider_id,
  })

  const { latitude, longitude } = useGeolocation()

  const { data: ratings } = useQuery<RatingOut[]>({
    queryKey: ['ratings', service?.provider_id],
    queryFn: async () => {
      const { data } = await api.get(`/ratings/user/${service?.provider_id}`)
      return data
    },
    enabled: !!service?.provider_id,
  })

  const { data: ratingSummary } = useQuery<any>({
    queryKey: ['ratingSummary', service?.provider_id],
    queryFn: async () => {
      const { data } = await api.get(`/ratings/user/${service?.provider_id}/summary`)
      return data
    },
    enabled: !!service?.provider_id,
  })

  // Distance + ETA come from the backend (OSRM), which also falls back to a
  // straight-line estimate. This replaced a client-side haversine duplicated in
  // four different files.
  const canRoute = Boolean(
    latitude && longitude && service?.latitude && service?.longitude,
  )
  const { data: routeInfo } = useQuery<RouteInfo>({
    queryKey: ['route', latitude, longitude, service?.latitude, service?.longitude],
    queryFn: async () => {
      const { data } = await api.get('/location/route', {
        params: {
          from_lat: latitude, from_lon: longitude,
          to_lat: service!.latitude, to_lon: service!.longitude,
          profile: 'driving',
        },
      })
      return data
    },
    enabled: canRoute,
    staleTime: 5 * 60 * 1000,
  })
  const distanceKm = routeInfo?.distance_km ?? null

  // Services the user has already requested (for the "Requested" indicator)
  const { data: myClientJobs } = useQuery<any[]>({
    queryKey: ['myClientJobs'],
    queryFn: async () => { const { data } = await api.get('/jobs/', { params: { my: 'client' } }); return data },
  })

  const hasRequested = (myClientJobs || [])
    .filter(j => !['completed', 'cancelled'].includes(j.status))
    .some((j) => j.service_listing_id === id)

  const requestMutation = useMutation({
    mutationFn: async () => {
      await api.post(`/jobs/request-service/${id}`)
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ['myClientJobs'] })
      const prev = queryClient.getQueryData<any[]>(['myClientJobs'])
      if (prev) {
        queryClient.setQueryData(['myClientJobs'], [...prev, { service_listing_id: id, status: 'requested' }])
      }
      return { prev }
    },
    onError: (err: any, _vars, context: any) => {
      if (context?.prev) {
        queryClient.setQueryData(['myClientJobs'], context.prev)
      }
      toast.error(extractError(err, 'Failed to request service'))
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['myClientJobs'] })
    },
    onSuccess: () => {
      toast.success(`Request sent! View it in My Jobs.`)
    }
  })

  // "Message" button: get-or-create the conversation job for this service (the
  // request-service endpoint is idempotent), then open its chat. Lets the user talk
  // to the provider whether or not a chat already exists.
  const messageMutation = useMutation({
    mutationFn: async () => {
      const { data } = await api.post(`/jobs/request-service/${id}`)
      return data as { id: string }
    },
    onSuccess: (job) => {
      queryClient.invalidateQueries({ queryKey: ['myClientJobs'] })
      navigate(`/dashboard/messages?jobId=${job.id}`)
    },
    onError: (err: any) => toast.error(extractError(err, 'Could not open chat')),
  })

  const isOwnService = !!user && !!service && service.provider_id === user.id

  if (serviceLoading || providerLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-gray-400" />
      </div>
    )
  }

  if (serviceError || !service) {
    return (
      <div className="text-center py-12">
        <h2 className="text-xl font-bold text-gray-800 dark:text-foreground">Service not found</h2>
        <Button variant="outline" className="mt-4" onClick={() => navigate('/dashboard/services')}>Back to Services</Button>
      </div>
    )
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-in fade-in duration-500 pb-12">
      <Button variant="ghost" onClick={() => navigate(-1)} className="pl-0 hover:bg-transparent text-gray-500 dark:text-muted-foreground hover:text-black dark:hover:text-foreground">
        <ArrowLeft className="w-4 h-4 mr-2" /> Back
      </Button>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Left Column: Details */}
        <div className="md:col-span-2 space-y-6">
          <Card className="bg-card text-card-foreground border-border overflow-hidden">
            {service.image_url && (
              <div className="w-full h-64 md:h-96 relative">
                <img src={service.image_url} className="w-full h-full object-cover" alt={service.title} />
                <div className="absolute top-4 right-4 flex gap-2">
                  <Badge className={service.is_active ? 'bg-black text-white' : 'bg-gray-200 dark:bg-secondary text-gray-600 dark:text-muted-foreground'}>
                    {service.is_active ? 'Active' : 'Paused'}
                  </Badge>
                </div>
              </div>
            )}
            
            <CardContent className={service.image_url ? "pt-6" : "pt-6"}>
              <div className="flex justify-between items-start mb-4">
                <h1 className="text-3xl font-bold">{service.title}</h1>
                <div className="text-right">
                  <p className="text-2xl font-bold text-black dark:text-foreground">{fmtPrice(parseFloat(service.price as string))}</p>
                  <p className="text-sm text-gray-500 dark:text-muted-foreground">Base Price</p>
                </div>
              </div>

              <div className="prose prose-sm md:prose-base dark:prose-invert max-w-none mb-8 whitespace-pre-wrap text-gray-700 dark:text-muted-foreground">
                {service.description || 'No description provided.'}
              </div>

              {/* Provider Info */}
              {provider && (
                <div className="border-t border-gray-100 dark:border-border pt-6 mt-6">
                  <h3 className="text-lg font-semibold mb-4">About the Provider</h3>
                  <div className="flex items-center gap-4">
                    <Link to={`/dashboard/user/${provider.id}`} className="flex-shrink-0">
                      {provider.profile_image_url ? (
                        <img src={provider.profile_image_url} className="w-16 h-16 rounded-full object-cover border-2 border-gray-100 dark:border-border" />
                      ) : (
                        <div className="w-16 h-16 rounded-full bg-gray-200 dark:bg-secondary flex items-center justify-center text-xl font-bold text-gray-500 dark:text-muted-foreground">
                          {provider.display_name?.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                    </Link>
                    <div>
                      <Link to={`/dashboard/user/${provider.id}`} className="text-lg font-semibold hover:underline">
                        {provider.display_name}
                      </Link>
                      <p className="text-sm text-gray-500 dark:text-muted-foreground flex items-center gap-1">
                        <MapPin className="w-3 h-3" /> 
                        {(provider as any).location_public ? 'Location public' : 'Location private'}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Reviews & Ratings */}
              {ratings && ratings.length > 0 && (
                <div className="border-t border-gray-100 dark:border-border pt-6 mt-6">
                  <div className="flex items-center gap-3 mb-6">
                    <h3 className="text-lg font-semibold">Provider Reviews</h3>
                    {ratingSummary?.average && (
                      <div className="flex items-center gap-1 bg-yellow-50 dark:bg-yellow-950/40 text-yellow-700 dark:text-yellow-400 px-2 py-1 rounded-full text-sm font-semibold border border-yellow-200 dark:border-yellow-800">
                        <Star className="w-4 h-4 fill-yellow-500 text-yellow-500" />
                        {ratingSummary.average} ({ratingSummary.count})
                      </div>
                    )}
                  </div>
                  <div className="space-y-6">
                    {ratings.map(rating => (
                      <div key={rating.id} className="bg-gray-50 dark:bg-background p-4 rounded-xl border border-gray-100 dark:border-border">
                        <div className="flex justify-between items-start mb-3">
                          <Link to={`/dashboard/user/${rating.rater_id}`} className="flex items-center gap-2 group">
                            {rating.rater_image ? (
                              <img src={rating.rater_image} className="w-8 h-8 rounded-full object-cover" />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-gray-200 dark:bg-secondary flex items-center justify-center text-xs font-bold text-gray-500 dark:text-muted-foreground">
                                {rating.rater_name?.slice(0, 2).toUpperCase()}
                              </div>
                            )}
                            <div>
                              <span className="font-semibold text-sm group-hover:underline">{rating.rater_name}</span>
                              <p className="text-xs text-gray-500 dark:text-muted-foreground">for {rating.job_title}</p>
                            </div>
                          </Link>
                          <div className="flex items-center">
                            {[...Array(5)].map((_, i) => (
                              <Star key={i} className={`w-3 h-3 ${i < rating.score ? 'fill-yellow-400 text-yellow-400' : 'fill-gray-200 dark:fill-muted text-gray-200'}`} />
                            ))}
                          </div>
                        </div>
                        {rating.comment && (
                          <p className="text-sm text-gray-700 dark:text-muted-foreground italic">"{rating.comment}"</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Actions & Map */}
        <div className="space-y-6">
          <Card className="bg-card text-card-foreground border-border sticky top-6">
            <CardContent className="p-6">
              <Button
                className="w-full h-12 text-lg font-semibold bg-black text-white hover:bg-gray-800 dark:hover:bg-muted disabled:opacity-60"
                onClick={() => requestMutation.mutate()}
                disabled={hasRequested || requestMutation.isPending || !service.is_active}
              >
                {requestMutation.isPending ? <Loader2 className="w-5 h-5 mr-2 animate-spin" /> : <Send className="w-5 h-5 mr-2" />}
                {!service.is_active ? 'Service Paused' : hasRequested ? 'Already Requested' : 'Request Service'}
              </Button>
              {!isOwnService && (
                <Button
                  variant="outline"
                  className="w-full h-11 mt-3 font-semibold"
                  onClick={() => messageMutation.mutate()}
                  disabled={messageMutation.isPending}
                >
                  {messageMutation.isPending ? <Loader2 className="w-5 h-5 mr-2 animate-spin" /> : <MessageCircle className="w-5 h-5 mr-2" />}
                  Message
                </Button>
              )}
              <p className="text-xs text-center text-gray-500 dark:text-muted-foreground mt-3">
                Payment is securely held in escrow until the job is completed.
              </p>
            </CardContent>
          </Card>

          {/* Location link to the unified map */}
          <Card className="bg-card text-card-foreground border-border overflow-hidden">
            <div className="p-4 border-b border-gray-100 dark:border-border flex items-center justify-between">
              <h3 className="font-semibold text-sm flex items-center gap-2">
                <MapPin className="w-4 h-4 text-blue-500" />
                Service Area
              </h3>
              <span className="text-xs text-gray-500 dark:text-muted-foreground bg-gray-100 dark:bg-muted px-2 py-1 rounded-full">
                {service.radius_km}km radius
              </span>
            </div>
            {distanceKm !== null && (
              <div className="bg-blue-50 dark:bg-blue-950/40 border-b border-blue-100 dark:border-blue-800 px-4 py-3 flex items-center gap-2">
                <Navigation className="w-4 h-4 text-blue-500" />
                <span className="text-sm text-blue-800 dark:text-blue-400 font-medium">
                  {distanceKm.toFixed(1)} km away
                  {routeInfo?.duration_min != null &&
                    ` · ~${Math.round(routeInfo.duration_min)} min drive`}
                  {routeInfo?.approximate && ' (straight line)'}
                </span>
              </div>
            )}
            <CardContent className="p-4">
              <Link
                to={`/dashboard/map?service=${service.id}`}
                className="inline-flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-lg border border-gray-200 dark:border-border text-sm font-medium hover:bg-gray-50 dark:hover:bg-muted transition-colors"
              >
                <MapPin className="w-4 h-4 text-green-600" />
                <span>View on Unified Map</span>
                <ExternalLink className="w-3.5 h-3.5 text-gray-400" />
              </Link>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
