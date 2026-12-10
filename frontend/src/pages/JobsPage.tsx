import { fmtPrice, useCurrencyStore } from '@/store/currencyStore'
import { useState, useRef, useEffect } from 'react'
import { useSearchParams, useNavigate, Link } from 'react-router-dom'
import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNow } from 'date-fns'
import { toast } from 'sonner'
import api, { extractError } from '@/lib/api'
import { useRail } from '@/lib/config'
import { startPayPalCheckout, startMilestoneCheckout, redirectToPayPal } from '@/lib/paypal'
import { startKoraCheckout, startKoraMilestoneCheckout, type KoraCheckoutInit } from '@/lib/kora'
import { KoraCheckoutModal } from '@/components/KoraCheckoutModal'
import { PaymentTimeline } from '@/components/PaymentTimeline'
import { haversineKm } from '@/lib/geo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PriceInput } from '@/components/PriceInput'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useAuthStore } from '@/store/authStore'
import { useRadiusStore } from '@/store/radiusStore'
import UserChip from '@/components/UserChip'
import { MilestonesManager } from '@/components/MilestonesManager'
import { useGeolocation } from '@/hooks/useGeolocation'
import {
  Plus, Send, Shield, CheckCircle, Star, Play, UserPlus, Edit2,
  ImagePlus, ExternalLink, X, MessageCircle, FileText, Loader2, Map, List, Search,
  Flame, Clock, Briefcase, MapPin, Zap, Inbox, Trash2, SlidersHorizontal, ChevronDown
} from 'lucide-react'
import type { ReactNode } from 'react'
import type { components } from '@/types/api'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { NoRailPaymentButton } from '@/components/NoRailPaymentButton'
import { ImageViewer } from '@/components/ImageViewer'
import ChatMessageContent from '@/components/ChatMessageContent'
import { useInView } from 'react-intersection-observer'
import { processImageFile } from '@/lib/imageUtils'
import { motion } from 'framer-motion'

type Job = components['schemas']['JobOut']
type Category = components['schemas']['CategoryOut']
type Application = components['schemas']['ApplicationOut']
type UserProfile = components['schemas']['UserOut']
type Message = components['schemas']['MessageOut']
type ScopeAmendment = components['schemas']['ScopeAmendmentOut']
type Vouch = components['schemas']['VouchOut']

const statusBadge = (status: string) => {
  switch (status) {
    case 'open': return <Badge className="bg-blue-50 text-blue-700 border-blue-200 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 font-medium">Open</Badge>
    case 'assigned': return <Badge className="bg-amber-50 text-amber-700 border-amber-200 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300 font-medium">Assigned</Badge>
    case 'funded': return <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 font-medium">Funded</Badge>
    case 'in_progress': return <Badge className="bg-indigo-50 text-indigo-700 border-indigo-200 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 font-medium">In Progress</Badge>
    case 'submitted': return <Badge className="bg-amber-50 text-amber-700 border-amber-300 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300 font-semibold">Under Review</Badge>
    case 'completed': return <Badge className="bg-zinc-900 text-white dark:bg-secondary dark:text-zinc-900 font-medium">Completed</Badge>
    case 'cancelled': return <Badge className="bg-rose-50 text-rose-700 border-rose-200 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300 font-medium">Cancelled</Badge>
    case 'requested': return <Badge className="bg-sky-50 text-sky-700 border-sky-200 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300 font-medium">Requested</Badge>
    default: return <Badge variant="outline">{status.replace('_', ' ')}</Badge>
  }
}

// Rounded to 0.1 km for display. The maths itself lives in @/lib/geo so it
// exists once rather than in three pages.
function distanceKm(
  lat1: number | null | undefined,
  lon1: number | null | undefined,
  lat2: number | null | undefined,
  lon2: number | null | undefined,
): number | null {
  const km = haversineKm(lat1, lon1, lat2, lon2)
  return km == null ? null : Math.round(km * 10) / 10
}

// Status groupings for the "My Jobs" tab. Active jobs first so funded/in-progress work
// is always visible without scrolling past dozens of requests.
const MY_JOB_GROUPS: { key: string; label: string; icon: ReactNode; statuses: string[] }[] = [
  { key: 'active', label: 'Active Jobs', icon: <Zap className="w-4 h-4 text-emerald-500" />, statuses: ['assigned', 'funded', 'in_progress', 'submitted'] },
  { key: 'requested', label: 'Service Requests', icon: <Inbox className="w-4 h-4 text-blue-500" />, statuses: ['requested'] },
  { key: 'open', label: 'Open Postings', icon: <Briefcase className="w-4 h-4 text-purple-500" />, statuses: ['open'] },
  { key: 'completed', label: 'Completed', icon: <CheckCircle className="w-4 h-4 text-zinc-500 dark:text-muted-foreground" />, statuses: ['completed'] },
  { key: 'cancelled', label: 'Cancelled', icon: <X className="w-4 h-4 text-rose-500" />, statuses: ['cancelled'] },
]

// Fetch user info
function useUserInfo(userId: string | undefined) {
  return useQuery<UserProfile>({
    queryKey: ['user', userId],
    queryFn: async () => {
      const { data } = await api.get(`/users/${userId}`)
      return data
    },
    enabled: !!userId,
  })
}

// Cloudinary image upload
async function uploadFile(file: File): Promise<string> {
  const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME
  const preset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET
  const formData = new FormData()
  formData.append('file', file)
  formData.append('upload_preset', preset)
  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
    method: 'POST',
    body: formData,
  })
  const data = await res.json()
  if (!res.ok) {
    toast.error('Image upload failed: ' + (data.error?.message || ''))
    throw new Error(data.error?.message || 'Upload failed')
  }
  toast.success('Image uploaded')
  return data.secure_url
}

import { LocationPicker } from '@/components/LocationPicker'

export default function JobsPage() {
  const queryClient = useQueryClient()
  const { user } = useAuthStore()
  const displayCode = useCurrencyStore((s) => s.code)
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const tabParam = searchParams.get('tab')
  const [activeTab, setActiveTab] = useState<'open' | 'mine'>(
    tabParam === 'mine' ? 'mine' : 'open'
  )
  const [myJobGroupFilter, setMyJobGroupFilter] = useState<string>('all')

  useEffect(() => {
    const requestedTab = searchParams.get('tab')
    if (requestedTab === 'map') {
      navigate('/dashboard/map?type=jobs', { replace: true })
      return
    }
    if (requestedTab === 'mine' || requestedTab === 'open') {
      setActiveTab(requestedTab)
    }
  }, [searchParams, navigate])

  // Radius (km) connected to global radiusStore.
  const { radiusKm: mapRadius, setRadiusKm: setMapRadius } = useRadiusStore()
  const geo = useGeolocation()

  // Create Job dialog state
  const [createOpen, setCreateOpen] = useState(false)
  const [formData, setFormData] = useState({
    title: '', description: '', price: '',
    min_price: '', max_price: '',
    category_id: '',
  })

  useEffect(() => {
    const draft = localStorage.getItem('jobFormDraft')
    if (draft) {
      try { setFormData(JSON.parse(draft)) } catch {}
    }
  }, [])

  useEffect(() => {
    if (formData.title || formData.description || formData.price) {
      const timeout = setTimeout(() => {
        localStorage.setItem('jobFormDraft', JSON.stringify(formData))
      }, 1000)
      return () => clearTimeout(timeout)
    }
  }, [formData])
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  
  const [useCustomLocation, setUseCustomLocation] = useState(false)
  const [customLocation, setCustomLocation] = useState<{lat: number, lng: number} | null>(null)

  // Apply dialog state
  const [applyOpen, setApplyOpen] = useState(false)
  const [applyJobId, setApplyJobId] = useState<string | null>(null)
  const [applyTargetJob, setApplyTargetJob] = useState<Job | null>(null)
  const [applyMessage, setApplyMessage] = useState('')
  const [applyPrice, setApplyPrice] = useState('')
  const [applyPortfolioUrl, setApplyPortfolioUrl] = useState('')
  const [isEditingApplication, setIsEditingApplication] = useState(false)
  const [editingApplicationId, setEditingApplicationId] = useState<string | null>(null)

  // Contract room state
  const [contractRoomOpen, setContractRoomOpen] = useState(false)
  const [contractRoomJobId, setContractRoomJobId] = useState<string | null>(null)
  const [contractRoomJob, setContractRoomJob] = useState<Job | null>(null)
  const [messageText, setMessageText] = useState('')
  const [messageImageFile, setMessageImageFile] = useState<File | null>(null)
  const [messageImagePreview, setMessageImagePreview] = useState<string | null>(null)
  const [showScopeAmend, setShowScopeAmend] = useState(false)
  const [amendReason, setAmendReason] = useState('')
  const [amendNewPrice, setAmendNewPrice] = useState('')
  const [amendImage, setAmendImage] = useState<File | null>(null)
  const [amendImagePreview, setAmendImagePreview] = useState<string | null>(null)

  // Detail modal
  const [detailJob, setDetailJob] = useState<Job | null>(null)

  // Deep link: /dashboard/jobs?jobId=X (e.g. from a notification) opens that
  // job's detail modal directly, then cleans the query param.
  useEffect(() => {
    const jobId = searchParams.get('jobId')
    if (!jobId) return
    api.get(`/jobs/${jobId}`)
      .then(({ data }) => setDetailJob(data as Job))
      .catch(() => {})
      .finally(() => {
        searchParams.delete('jobId')
        setSearchParams(searchParams, { replace: true })
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Confirmation dialogs
  const [confirmAction, setConfirmAction] = useState<{ type: string; jobId: string; title: string } | null>(null)
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)

  // Filters & Sorting
  const [sortOrder, setSortOrder] = useState('newest') // newest, oldest, price_high, price_low
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({})
  const toggleGroup = (key: string) => {
    setExpandedGroups(prev => ({ ...prev, [key]: !prev[key] }))
  }
  // Progressive disclosure: filters and the secondary stats are folded
  // away so the first look at this page is Jobs, not a wall of controls.
  const [showFilters, setShowFilters] = useState(false)
  const [showAllStats, setShowAllStats] = useState(false)

  const { data: categories = [] } = useQuery<Category[]>({
    queryKey: ['categories'],
    queryFn: async () => {
      const { data } = await api.get('/categories/')
      return data
    },
  })

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery), 500)
    return () => clearTimeout(timer)
  }, [searchQuery])

  // Paginated open jobs ("Load More" pattern)
  const PAGE_SIZE = 20
  
  const { ref: loadMoreRef, inView } = useInView()

  const {
    data: openJobsPages,
    isLoading: openLoading,
    fetchNextPage: fetchMoreOpenJobs,
    hasNextPage: hasMoreOpenJobs,
    isFetchingNextPage: loadingMoreOpenJobs,
  } = useInfiniteQuery<Job[]>({
    queryKey: ['jobs', 'open', debouncedSearch, categoryFilter, mapRadius, geo.latitude, geo.longitude],
    queryFn: async ({ pageParam = 0 }) => {
      // Public browse shows only genuinely open jobs — service requests
      // (status 'requested') are private client<->provider conversations and
      // must never appear here. The backend hides the caller's own jobs, so
      // no client-side filtering is needed.
      const queryParams: Record<string, any> = {
        status: 'open',
        limit: PAGE_SIZE,
        offset: pageParam,
        q: debouncedSearch || undefined,
        category_id: categoryFilter || undefined,
      }
      if (geo.latitude && geo.longitude && mapRadius > 0) {
        queryParams.lat = geo.latitude
        queryParams.lon = geo.longitude
        queryParams.radius = mapRadius
      }
      const res = await api.get('/jobs/', { params: queryParams })
      const all = Array.isArray(res.data) ? res.data : []
      return all
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => lastPage.length === PAGE_SIZE ? allPages.length * PAGE_SIZE : undefined,
    refetchInterval: 10000,
  })

  useEffect(() => {
    if (inView && hasMoreOpenJobs && !loadingMoreOpenJobs) {
      fetchMoreOpenJobs()
    }
  }, [inView, hasMoreOpenJobs, loadingMoreOpenJobs, fetchMoreOpenJobs])

  const openJobs = openJobsPages?.pages.flat() ?? []
  // Boundaries and summary figures used by the folded header/stats above.
  const activeFilterCount =
    (categoryFilter ? 1 : 0) +
    (sortOrder && sortOrder !== 'newest' ? 1 : 0) +
    (mapRadius && mapRadius !== 10 ? 1 : 0)
  const nearbyCount =
    geo.latitude && geo.longitude
      ? openJobs.filter((j) => {
          const km =
            (j as Job & { distance_km?: number | null }).distance_km ??
            distanceKm(geo.latitude, geo.longitude, j.latitude, j.longitude)
          return km != null && km <= mapRadius
        }).length
      : 0
  const { data: myJobs, isLoading: myLoading } = useQuery<Job[]>({
    queryKey: ['jobs', 'mine'],
    queryFn: async () => {
      const [c, p] = await Promise.all([
        api.get('/jobs/', { params: { my: 'client' } }),
        api.get('/jobs/', { params: { my: 'provider' } }),
      ])
      return [...c.data, ...p.data]
    },
  })

  const activeWithYou = (myJobs ?? []).filter((j) =>
    ['assigned', 'funded', 'in_progress'].includes(j.status),
  ).length

  // Live NGN → USDC exchange rate (cached 60 min server-side, refetch every hour client-side)
  const { data: rateData } = useQuery<{ ngn_per_usd: number }>({
    queryKey: ['exchange-rate'],
    queryFn: async () => {
      const { data } = await api.get('/jobs/exchange-rate')
      return data
    },
    staleTime: 1000 * 60 * 60, // 1 hour
    refetchInterval: 1000 * 60 * 60,
  })
  const ngnRate = rateData?.ngn_per_usd ?? null

  // Jobs the current user has already applied to (for the "Applied" indicator)
  const { data: myApplied } = useQuery<string[]>({
    queryKey: ['myApplications'],
    queryFn: async () => {
      const { data } = await api.get('/applications/mine')
      return data.job_ids as string[]
    },
  })
  const appliedJobIds = new Set(myApplied || [])

  // User's existing vouch job IDs
  const { data: myVouchJobIds } = useQuery<string[]>({
    queryKey: ['myVouchJobIds'],
    queryFn: async () => {
      const { data } = await api.get('/vouches/user/' + user?.id)
      return (data as Vouch[]).map(v => v.job_id)
    },
    enabled: !!user?.id,
  })
  const vouchedJobIds = new Set(myVouchJobIds || [])

  // Which discussion thread is open: null = contract room (post-assignment),
  // a user id = pre-assignment discussion between poster and that applicant.
  const [threadApplicantId, setThreadApplicantId] = useState<string | null>(null)

  // Contract room / discussion messages
  const { data: contractMessages, refetch: refetchMessages } = useQuery<Message[]>({
    queryKey: ['messages', contractRoomJobId, threadApplicantId],
    queryFn: async () => {
      if (!contractRoomJobId) return []
      const params = threadApplicantId ? { applicant_id: threadApplicantId } : {}
      const { data } = await api.get(`/messages/job/${contractRoomJobId}`, { params })
      return data
    },
    enabled: !!contractRoomJobId && contractRoomOpen,
    refetchInterval: 5000,
  })

  // Contract room amendments
  const { data: contractAmendments, refetch: refetchAmendments } = useQuery<ScopeAmendment[]>({
    queryKey: ['amendments', contractRoomJobId],
    queryFn: async () => {
      if (!contractRoomJobId) return []
      const { data } = await api.get(`/amendments/job/${contractRoomJobId}`)
      return data
    },
    enabled: !!contractRoomJobId && contractRoomOpen,
    refetchInterval: 5000,
  })

  // Mutations
  const createMutation = useMutation({
    mutationFn: async (payload: any) => {
      const { data } = await api.post('/jobs/', payload)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      toast.success('Job posted')
      setCreateOpen(false)
      setImageFile(null); setImagePreview(null)
      localStorage.removeItem('jobFormDraft')
    },
    onError: (err: any) => toast.error(extractError(err, 'Failed to post')),
  })

  const applyMutation = useMutation({
    mutationFn: async () => {
      if (isEditingApplication && editingApplicationId) {
        await api.patch(`/applications/${editingApplicationId}`, {
          job_id: applyJobId,
          message: applyMessage,
          proposed_price: applyPrice || undefined,
          portfolio_url: applyPortfolioUrl || undefined,
        })
      } else {
        await api.post('/applications/', {
          job_id: applyJobId,
          message: applyMessage,
          proposed_price: applyPrice || undefined,
          portfolio_url: applyPortfolioUrl || undefined,
        })
      }
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ['myApplications'] })
      const prev = queryClient.getQueryData<string[]>(['myApplications'])
      if (prev && applyJobId) {
        queryClient.setQueryData(['myApplications'], [...prev, applyJobId])
      }
      setApplyOpen(false) // Optimistically close modal
      return { prev }
    },
    onError: (err: any, _vars, context: any) => {
      if (context?.prev) {
        queryClient.setQueryData(['myApplications'], context.prev)
      }
      toast.error(extractError(err, 'Failed to apply'))
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      queryClient.invalidateQueries({ queryKey: ['myApplications'] })
      queryClient.invalidateQueries({ queryKey: ['applicationCount', applyJobId] })
    },
    onSuccess: () => {
      toast.success('Application sent!')
    },
  })

  const assignMutation = useMutation({
    mutationFn: async ({ jobId, providerId }: { jobId: string; providerId: string }) => {
      const { data } = await api.post(`/jobs/${jobId}/assign`, { provider_id: providerId })
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      toast.success('Job assigned! Other applicants notified.')
    },
    onError: (err: any) => toast.error(extractError(err, 'Assign failed')),
  })

  // Which rail funds escrow: Kora client modal, PayPal approval redirect, Solana, or none.
  const { isPayPal, isNone, isKora, isSolana } = useRail()
  const [koraCheckout, setKoraCheckout] = useState<{ checkout: KoraCheckoutInit; title?: string } | null>(null)

  const fundMutation = useMutation({
    mutationFn: async (jobId: string) => {
      if (isNone) {
        throw new Error('Payments are not configured on this build.')
      }
      if (isKora) {
        return { koraCheckout: await startKoraCheckout(jobId) }
      }
      if (isPayPal) {
        // Create a PayPal order; the client approves it on PayPal, then returns
        // to /dashboard/paypal/return where it's captured into escrow.
        return { checkout: await startPayPalCheckout(jobId) }
      }
      await api.post(`/jobs/${jobId}/fund`)
      return { checkout: null }
    },
    onSuccess: (res, jobId) => {
      if (isKora && res && 'koraCheckout' in res && res.koraCheckout) {
        const matched = [...(myJobs ?? []), ...openJobs].find((j) => j.id === jobId)
        setKoraCheckout({ checkout: res.koraCheckout, title: matched?.title })
        return
      }
      if (res && 'checkout' in res && res.checkout) {
        toast.success('Opening PayPal to approve your payment…')
        redirectToPayPal(res.checkout)
        return
      }
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      toast.success(isSolana ? 'Escrow funded on Solana!' : 'Escrow funded!')
    },
    onError: (err: any) => toast.error(extractError(err, 'Funding failed')),
  })

  const releaseMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await api.post(`/jobs/${jobId}/release`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      toast.success('Payment released!')
    },
    onError: (err: any) => toast.error(extractError(err, 'Release failed')),
  })

  const completeMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await api.post(`/jobs/${jobId}/complete`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      queryClient.invalidateQueries({ queryKey: ['myJobs'] })
      toast.success('Job marked as completed!')
    },
    onError: (err: any) => toast.error(extractError(err, 'Could not complete job')),
  })

  const vouchMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await api.post('/vouches/', { job_id: jobId })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      queryClient.invalidateQueries({ queryKey: ['myVouchJobIds'] })
      toast.success(
        isPayPal
          ? 'Vouch recorded — verified by the PayPal payout.'
          : isKora
          ? 'Vouch recorded — anchored to your Kora payout.'
          : isSolana
          ? 'Vouch recorded – cNFT minting...'
          : 'Vouch recorded.',
      )
      if (isSolana) setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ['jobs'] })
        queryClient.invalidateQueries({ queryKey: ['myVouchJobIds'] })
        toast.success('cNFT minted on Solana!', { id: 'cnft-minted' })
      }, 5000)
    },
    onError: (err: any) => toast.error(extractError(err, 'Vouch failed')),
  })

  const sendMessageMutation = useMutation({
    mutationFn: async ({ jobId, content, imageUrl }: { jobId: string; content: string; imageUrl?: string | null }) => {
      await api.post('/messages/', {
        job_id: jobId,
        content,
        image_url: imageUrl,
        applicant_id: threadApplicantId || undefined,
      })
    },
    onSuccess: () => {
      refetchMessages()
      setMessageText('')
      setMessageImageFile(null)
      setMessageImagePreview(null)
    },
    onError: (err: any) => toast.error(extractError(err, 'Message failed')),
  })

  const scopeAmendMutation = useMutation({
    mutationFn: async () => {
      if (!contractRoomJobId || !amendReason || !amendNewPrice) return
      let imageUrl = ''
      if (amendImage) {
        try {
          imageUrl = await uploadFile(amendImage)
        } catch {
          return // upload failed, toast already shown
        }
      }
      await api.post(`/amendments/${contractRoomJobId}`, {
        job_id: contractRoomJobId,
        proposed_by: user?.id === contractRoomJob?.provider_id ? 'provider' : 'client',
        reason: amendReason,
        new_total_price: amendNewPrice,
        additional_cost: 0,
        image_url: imageUrl || undefined,
      })
    },
    onSuccess: () => {
      toast.success('Scope amendment proposed')
      setShowScopeAmend(false)
      setAmendReason('')
      setAmendNewPrice('')
      setAmendImage(null)
      setAmendImagePreview(null)
      refetchAmendments()
    },
    onError: (err: any) => toast.error(extractError(err, 'Amendment failed')),
  })

  const acceptAmendMutation = useMutation({
    mutationFn: async ({ id, accept }: { id: string; accept: boolean }) => {
      await api.post(`/amendments/${id}/accept`, { accept })
    },
    onSuccess: (_, variables) => {
      toast.success(variables.accept ? 'Amendment accepted!' : 'Amendment rejected!')
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      refetchAmendments()
      setContractRoomOpen(false)
    },
    onError: (err: any) => toast.error(extractError(err, 'Action failed')),
  })

  const submitWorkMutation = useMutation({
    mutationFn: async (jobId: string) => {
      const { data } = await api.post(`/jobs/${jobId}/submit-work`)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      toast.success('Project delivered for review! Client notified (1h auto-release window).')
    },
    onError: (err: any) => toast.error(extractError(err, 'Failed to deliver project')),
  })

  const cancelMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await api.post(`/jobs/${jobId}/cancel`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      toast.success('Job cancelled.')
    },
    onError: (err: any) => toast.error(extractError(err, 'Cancel failed')),
  })

  // Users own their data — the job poster can delete their own job as long as
  // no money is in escrow yet (open/requested/cancelled).
  const deleteJobMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await api.delete(`/jobs/${jobId}`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      toast.success('Job deleted')
    },
    onError: (err: any) => toast.error(extractError(err, 'Delete failed')),
  })

  // ── Milestone Escrows State & Mutations ──
  const [showAddMilestone, setShowAddMilestone] = useState(false)
  const [newMilestoneTitle, setNewMilestoneTitle] = useState('')
  const [newMilestoneAmount, setNewMilestoneAmount] = useState('')
  const [newMilestoneDesc, setNewMilestoneDesc] = useState('')

  const { data: jobMilestones, refetch: refetchMilestones } = useQuery<any[]>({
    queryKey: ['jobMilestones', contractRoomJobId],
    queryFn: async () => {
      if (!contractRoomJobId) return []
      const { data } = await api.get(`/jobs/${contractRoomJobId}/milestones`)
      return Array.isArray(data) ? data : []
    },
    enabled: !!contractRoomJobId && contractRoomOpen,
  })

  const createMilestoneMutation = useMutation({
    mutationFn: async ({ title, amount, description }: { title: string; amount: number; description?: string }) => {
      const { data } = await api.post(`/jobs/${contractRoomJobId}/milestones`, {
        title,
        amount,
        description,
      })
      return data
    },
    onSuccess: () => {
      toast.success('Milestone added!')
      setShowAddMilestone(false)
      setNewMilestoneTitle('')
      setNewMilestoneAmount('')
      setNewMilestoneDesc('')
      refetchMilestones()
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
    },
    onError: (err: any) => toast.error(extractError(err, 'Failed to add milestone')),
  })

  const fundMilestoneMutation = useMutation({
    mutationFn: async (milestoneId: string) => {
      if (isKora) {
        return { koraCheckout: await startKoraMilestoneCheckout(contractRoomJobId as string, milestoneId) }
      }
      if (isPayPal) {
        // Each milestone is its own PayPal approval; we leave for PayPal and
        // come back through /dashboard/paypal/return, which captures it.
        const checkout = await startMilestoneCheckout(contractRoomJobId as string, milestoneId)
        redirectToPayPal(checkout)
        return checkout
      }
      const { data } = await api.post(`/jobs/${contractRoomJobId}/milestones/${milestoneId}/fund`)
      return data
    },
    onSuccess: (res) => {
      if (isKora && res && 'koraCheckout' in res && res.koraCheckout) {
        setKoraCheckout({ checkout: res.koraCheckout, title: contractRoomJob?.title })
        return
      }
      if (isPayPal) {
        toast.success('Redirecting to PayPal to approve this milestone…')
        return
      }
      toast.success('Milestone escrow funded!')
      refetchMilestones()
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      queryClient.invalidateQueries({ queryKey: ['myJobs'] })
    },
    onError: (err: any) => toast.error(extractError(err, 'Failed to fund milestone')),
  })

  const releaseMilestoneMutation = useMutation({
    mutationFn: async (milestoneId: string) => {
      const { data } = await api.post(`/jobs/${contractRoomJobId}/milestones/${milestoneId}/release`)
      return data
    },
    onSuccess: () => {
      toast.success('Milestone payment released to the provider!')
      refetchMilestones()
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      queryClient.invalidateQueries({ queryKey: ['myJobs'] })
    },
    onError: (err: any) => toast.error(extractError(err, 'Failed to release milestone')),
  })

  const submitMilestoneWorkMutation = useMutation({
    mutationFn: async (milestoneId: string) => {
      const { data } = await api.post(`/jobs/${contractRoomJobId}/milestones/${milestoneId}/submit-work`)
      return data
    },
    onSuccess: () => {
      toast.success('Milestone delivered! 1-hour review timer has started.')
      refetchMilestones()
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      queryClient.invalidateQueries({ queryKey: ['myJobs'] })
    },
    onError: (err: any) => toast.error(extractError(err, 'Failed to deliver milestone')),
  })

  // Handlers
  const handlePostJob = async () => {
    if (!formData.title) return toast.error('Job title is required')
    if (!formData.price && !formData.min_price && !formData.max_price) {
      return toast.error('Please specify a fixed price or price range')
    }
    let imageUrl = null
    if (imageFile) {
      try { imageUrl = await uploadFile(imageFile) } catch { return }
    }
    createMutation.mutate({
      title: formData.title,
      description: formData.description,
      price: formData.price ? formData.price : (formData.min_price || '0'),
      min_price: formData.min_price || undefined,
      max_price: formData.max_price || undefined,
      image_url: imageUrl,
      category_id: formData.category_id || undefined,
      // Attach the poster's location so the job appears on the neighbourhood map
      latitude: useCustomLocation && customLocation ? customLocation.lat : geo.latitude ?? undefined,
      longitude: useCustomLocation && customLocation ? customLocation.lng : geo.longitude ?? undefined,
    })
  }

  const handleApply = async (job: Job) => {
    setApplyJobId(job.id)
    setApplyTargetJob(job)
    
    // If user has applied, fetch their application to edit
    if (appliedJobIds.has(job.id)) {
      try {
        const { data } = await api.get(`/applications/job/${job.id}/mine`)
        setApplyMessage(data.message || '')
        setApplyPrice(data.proposed_price || '')
        setApplyPortfolioUrl(data.portfolio_url || '')
        setIsEditingApplication(true)
        setEditingApplicationId(data.id)
      } catch (err) {
        console.error("Failed to fetch application to edit", err)
        setApplyMessage('')
        setApplyPrice('')
        setApplyPortfolioUrl('')
        setIsEditingApplication(false)
        setEditingApplicationId(null)
      }
    } else {
      setApplyMessage('')
      setApplyPrice('')
      setApplyPortfolioUrl('')
      setIsEditingApplication(false)
      setEditingApplicationId(null)
    }
    
    setApplyOpen(true)
  }

  const handleAssign = (jobId: string, providerId: string) => assignMutation.mutate({ jobId, providerId })

  const openContractRoom = (job: Job) => {
    setContractRoomJobId(job.id)
    setContractRoomJob(job)
    navigate(`/dashboard/messages?jobId=${job.id}`)
  }

  // Poster opens a specific applicant's discussion thread
  const openDiscussionThread = (job: Job, applicantId: string) => {
    setContractRoomJobId(job.id)
    setContractRoomJob(job)
    navigate(`/dashboard/messages?jobId=${job.id}&applicantId=${applicantId}`)
  }

  const handleSendMessage = async () => {
    if (sendMessageMutation.isPending) return
    if (!messageText.trim() && !messageImageFile || !contractRoomJobId) return
    let imageUrl = null
    if (messageImageFile) {
      try { imageUrl = await uploadFile(messageImageFile) } catch { return }
    }
    sendMessageMutation.mutate({ jobId: contractRoomJobId, content: messageText || 'Sent an image', imageUrl })
  }

  const acceptMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await api.post(`/jobs/${jobId}/accept-request`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      toast.success('Request accepted! Client can now fund.')
    },
    onError: (err: any) => toast.error(extractError(err, 'Failed to accept')),
  })
  
  const handleAccept = (jobId: string) => acceptMutation.mutate(jobId)

  // Derived filtered/sorted arrays. The open browse search is server-side
  // (debouncedSearch); My Jobs is filtered client-side so the search box works
  // on both tabs.
  const applyFiltersAndSort = (jobs: Job[]) => {
    const q = searchQuery.trim().toLowerCase()
    let result = q
      ? jobs.filter(j => j.title.toLowerCase().includes(q) || j.description.toLowerCase().includes(q))
      : [...jobs]
    result.sort((a, b) => {
      if (sortOrder === 'newest') return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      if (sortOrder === 'oldest') return new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      if (sortOrder === 'price_high') return parseFloat(b.price as string) - parseFloat(a.price as string)
      if (sortOrder === 'price_low') return parseFloat(a.price as string) - parseFloat(b.price as string)
      return 0
    })
    return result
  }

  const processedOpenJobs = applyFiltersAndSort(openJobs)
  const processedMyJobs = applyFiltersAndSort(myJobs || [])

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      {/* Header — one primary action, a search, and everything else folded. */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Jobs</h1>
          <p className="text-gray-500 dark:text-muted-foreground">Find work or get things done</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(activeTab === 'open' || activeTab === 'mine') && (
            <div className="relative flex-1 sm:flex-none">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 dark:text-muted-foreground" />
              <Input
                placeholder={activeTab === 'open' ? 'Search jobs...' : 'Search my jobs...'}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full sm:w-[220px] pl-9 bg-background border-border"
              />
            </div>
          )}
          {activeTab === 'open' && (
            <Button
              variant="outline"
              onClick={() => setShowFilters((value) => !value)}
              aria-expanded={showFilters}
              className="border-gray-200 dark:border-border"
            >
              <SlidersHorizontal className="w-4 h-4 mr-2" />
              Filters
              {activeFilterCount > 0 && (
                <span className="ml-2 inline-flex items-center justify-center min-w-[18px] h-[18px] rounded-full bg-black text-white dark:bg-white dark:text-black text-[10px] font-bold px-1">
                  {activeFilterCount}
                </span>
              )}
            </Button>
          )}
          <Button onClick={() => setCreateOpen(true)} className="gigr-cta border-0">
            <Plus className="w-4 h-4 mr-2" /> Post Job
          </Button>
        </div>
      </div>

      {activeTab === 'open' && showFilters && (
        <div className="flex flex-wrap gap-2 animate-in fade-in duration-200">
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="w-[160px] bg-background border-border">
              <SelectValue placeholder="All Categories" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">All Categories</SelectItem>
              {categories.map(c => (
                <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={sortOrder} onValueChange={setSortOrder}>
            <SelectTrigger className="w-[160px] bg-background border-border">
              <SelectValue placeholder="Sort by" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="newest">Newest First</SelectItem>
              <SelectItem value="oldest">Oldest First</SelectItem>
              <SelectItem value="price_high">Price: High to Low</SelectItem>
              <SelectItem value="price_low">Price: Low to High</SelectItem>
            </SelectContent>
          </Select>
          <Select value={String(mapRadius)} onValueChange={(val) => setMapRadius(Number(val))}>
            <SelectTrigger className="w-[160px] bg-background border-border">
              <SelectValue placeholder="Distance" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="2">Within 2 km</SelectItem>
              <SelectItem value="5">Within 5 km</SelectItem>
              <SelectItem value="10">Within 10 km</SelectItem>
              <SelectItem value="25">Within 25 km</SelectItem>
              <SelectItem value="50">Within 50 km</SelectItem>
              <SelectItem value="0">All / Nationwide</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {/* Two figures that matter while browsing; the rest stay one tap away. */}
      <div className="rounded-2xl border border-gray-100 dark:border-border bg-white dark:bg-card p-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-6 sm:gap-10">
            <div>
              <p className="text-2xl font-bold leading-none">{openJobs.length}</p>
              <p className="text-xs text-gray-500 dark:text-muted-foreground mt-1">Open jobs</p>
            </div>
            <div>
              <p className="text-2xl font-bold leading-none">{nearbyCount}</p>
              <p className="text-xs text-gray-500 dark:text-muted-foreground mt-1">
                Near you{geo.latitude ? ` (${mapRadius} km)` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowAllStats((value) => !value)}
            aria-expanded={showAllStats}
            className="shrink-0 text-xs font-medium text-gray-500 dark:text-muted-foreground hover:text-black dark:hover:text-white inline-flex items-center gap-1"
          >
            {showAllStats ? 'Less' : 'More stats'}
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAllStats ? 'rotate-180' : ''}`} />
          </button>
        </div>
        {showAllStats && (
          <div className="grid grid-cols-2 gap-3 mt-4 pt-4 border-t border-gray-100 dark:border-border animate-in fade-in duration-200">
            <div className="flex items-center gap-2">
              <Send className="w-4 h-4 text-gray-400" />
              <span className="text-lg font-bold leading-none">{appliedJobIds.size}</span>
              <span className="text-xs text-gray-500 dark:text-muted-foreground">You applied</span>
            </div>
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-gray-400" />
              <span className="text-lg font-bold leading-none">{activeWithYou}</span>
              <span className="text-xs text-gray-500 dark:text-muted-foreground">Active with you</span>
            </div>
          </div>
        )}
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'open' | 'mine')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList>
            <TabsTrigger value="open"><List className="w-3.5 h-3.5 mr-1.5" />Open Jobs</TabsTrigger>
            <TabsTrigger value="mine">My Jobs</TabsTrigger>
          </TabsList>
          <Link
            to="/dashboard/map?type=jobs"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-border text-xs font-medium text-gray-700 dark:text-foreground hover:bg-gray-50 dark:hover:bg-muted transition-colors"
          >
            <Map className="w-3.5 h-3.5" />
            <span>Open Map</span>
          </Link>
        </div>

        <TabsContent value="open" className="mt-6">
          <motion.div 
            className="grid gap-4 md:grid-cols-2"
            initial="hidden"
            animate="visible"
            variants={{
              hidden: { opacity: 0 },
              visible: { opacity: 1, transition: { staggerChildren: 0.05 } }
            }}
          >
            {openLoading ? (
              [1,2].map(i => <Card key={i}><CardHeader><Skeleton className="h-5 w-3/4" /></CardHeader></Card>)
            ) : processedOpenJobs.length ? (
              processedOpenJobs.map(job => (
                <motion.div key={job.id} variants={{ hidden: { opacity: 0, y: 20 }, visible: { opacity: 1, y: 0 } }}>
                  <JobCard
                    job={job}
                  user={user}
                  distanceKm={distanceKm(geo.latitude, geo.longitude, job.latitude, job.longitude)}
                  categoryName={job.category_id ? (categories.find(c => c.id === job.category_id)?.name ?? null) : null}
                  onApply={handleApply}
                  onAssign={handleAssign}
                  onFund={(jobId: string) => {
                    const j = openJobs?.find(j => j.id === jobId) || myJobs?.find(j => j.id === jobId)
                    if (j) setConfirmAction({ type: 'fund', jobId, title: j.title })
                  }}
                  onRelease={(jobId: string) => {
                    const j = openJobs?.find(j => j.id === jobId) || myJobs?.find(j => j.id === jobId)
                    if (j) setConfirmAction({ type: 'release', jobId, title: j.title })
                  }}
                  onAccept={(jobId: string) => {
                    const j = openJobs?.find(j => j.id === jobId) || myJobs?.find(j => j.id === jobId)
                    if (j) setConfirmAction({ type: 'accept', jobId, title: j.title })
                  }}
                  onCancel={(jobId: string, title: string) => setConfirmAction({ type: 'cancel', jobId, title })}
                  onDelete={(jobId, title) => setConfirmAction({ type: 'delete', jobId, title })}
                  onVouch={vouchMutation.mutate}
                  onDetail={setDetailJob}
                  onContractRoom={openContractRoom}
                  onOpenThread={openDiscussionThread}
                  hasApplied={appliedJobIds.has(job.id)}
                  hasVouched={vouchedJobIds.has(job.id)}
                  onImageClick={setLightboxSrc}
                  applyPending={applyMutation.isPending}
                  assignPending={assignMutation.isPending}
                  fundPending={fundMutation.isPending}
                  releasePending={releaseMutation.isPending}
                  vouchPending={vouchMutation.isPending}
                  onSubmitWork={submitWorkMutation.mutate}
                  submitWorkPending={submitWorkMutation.isPending}
                  onComplete={completeMutation.mutate}
                  completePending={completeMutation.isPending}
                  isNoneRail={isNone}
                  acceptPending={acceptMutation.isPending}
                />
                </motion.div>
              ))
            ) : (
              <div className="col-span-2 text-center py-12 text-gray-500 dark:text-muted-foreground">No open jobs nearby.</div>
            )}
          </motion.div>
          {hasMoreOpenJobs && (
            <div ref={loadMoreRef} className="flex justify-center mt-6 py-4">
              {loadingMoreOpenJobs ? (
                <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
              ) : (
                <div className="w-6 h-6" /> // spacer
              )}
            </div>
          )}
        </TabsContent>

        <TabsContent value="mine" className="mt-6">
          {/* Quick status filter pills for fast grouping */}
          {processedMyJobs.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-6">
              <button
                type="button"
                onClick={() => setMyJobGroupFilter('all')}
                className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                  myJobGroupFilter === 'all'
                    ? 'bg-black text-white dark:bg-white dark:text-black font-semibold'
                    : 'bg-gray-100 dark:bg-muted text-gray-600 dark:text-muted-foreground hover:bg-gray-200 dark:hover:bg-secondary'
                }`}
              >
                All ({processedMyJobs.length})
              </button>
              {MY_JOB_GROUPS.map((group) => {
                const count = processedMyJobs.filter((j) => group.statuses.includes(j.status)).length
                if (count === 0) return null
                const isSelected = myJobGroupFilter === group.key
                return (
                  <button
                    key={group.key}
                    type="button"
                    onClick={() => setMyJobGroupFilter(isSelected ? 'all' : group.key)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                      isSelected
                        ? 'bg-black text-white dark:bg-white dark:text-black font-semibold'
                        : 'bg-gray-100 dark:bg-muted text-gray-600 dark:text-muted-foreground hover:bg-gray-200 dark:hover:bg-secondary'
                    }`}
                  >
                    {group.label} ({count})
                  </button>
                )
              })}
            </div>
          )}

          {myLoading ? (
            <div className="grid gap-4 md:grid-cols-2">
              {[1, 2].map(i => <Card key={i}><CardHeader><Skeleton className="h-5 w-3/4" /></CardHeader></Card>)}
            </div>
          ) : processedMyJobs.length ? (
            <div className="space-y-8">
              {MY_JOB_GROUPS.map(group => {
                if (myJobGroupFilter !== 'all' && group.key !== myJobGroupFilter) return null
                const jobs = processedMyJobs.filter(j => group.statuses.includes(j.status))
                if (!jobs.length) return null
                const isGroupExpanded = expandedGroups[group.key] || myJobGroupFilter !== 'all'
                const displayJobs = isGroupExpanded ? jobs : jobs.slice(0, 4)
                return (
                  <section key={group.key}>
                    <div className="flex items-center gap-2 mb-3">
                      <span className="w-7 h-7 rounded-lg bg-gray-100 dark:bg-muted text-gray-600 dark:text-muted-foreground flex items-center justify-center">
                        {group.icon}
                      </span>
                      <h2 className="font-semibold text-gray-800 dark:text-foreground">{group.label}</h2>
                      <span className="text-xs bg-gray-100 dark:bg-muted text-gray-600 dark:text-muted-foreground rounded-full px-2 py-0.5 font-medium">{jobs.length}</span>
                    </div>
                    <motion.div
                      className="grid gap-4 md:grid-cols-2"
                      initial="hidden"
                      animate="visible"
                      variants={{
                        hidden: { opacity: 0 },
                        visible: { opacity: 1, transition: { staggerChildren: 0.05 } }
                      }}
                    >
                      {displayJobs.map(job => (
                        <motion.div key={job.id} variants={{ hidden: { opacity: 0, y: 20 }, visible: { opacity: 1, y: 0 } }}>
                          <JobCard
                            job={job}
                            user={user}
                            distanceKm={distanceKm(geo.latitude, geo.longitude, job.latitude, job.longitude)}
                            categoryName={job.category_id ? (categories.find(c => c.id === job.category_id)?.name ?? null) : null}
                            onApply={handleApply}
                            onAssign={handleAssign}
                            onFund={fundMutation.mutate}
                            onRelease={releaseMutation.mutate}
                            onVouch={vouchMutation.mutate}
                            onDetail={setDetailJob}
                            onContractRoom={openContractRoom}
                            onOpenThread={openDiscussionThread}
                            onAccept={handleAccept}
                            onCancel={(jobId, title) => setConfirmAction({ type: 'cancel', jobId, title })}
                            onDelete={(jobId, title) => setConfirmAction({ type: 'delete', jobId, title })}
                            hasApplied={appliedJobIds.has(job.id)}
                            hasVouched={vouchedJobIds.has(job.id)}
                            onImageClick={setLightboxSrc}
                            applyPending={applyMutation.isPending}
                            assignPending={assignMutation.isPending}
                            fundPending={fundMutation.isPending}
                            releasePending={releaseMutation.isPending}
                            vouchPending={vouchMutation.isPending}
                            acceptPending={acceptMutation.isPending}
                            onSubmitWork={submitWorkMutation.mutate}
                            submitWorkPending={submitWorkMutation.isPending}
                            onComplete={completeMutation.mutate}
                            completePending={completeMutation.isPending}
                            isNoneRail={isNone}
                          />
                        </motion.div>
                      ))}
                    </motion.div>
                    {jobs.length > 4 && myJobGroupFilter === 'all' && (
                      <div className="mt-3 flex justify-center">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => toggleGroup(group.key)}
                          className="text-xs text-gray-700 dark:text-muted-foreground hover:text-black dark:hover:text-white rounded-full px-4 h-8"
                        >
                          {isGroupExpanded ? `Show fewer ${group.label.toLowerCase()}` : `View all ${jobs.length} ${group.label.toLowerCase()} ↓`}
                        </Button>
                      </div>
                    )}
                  </section>
                )
              })}
            </div>
          ) : (
            <div className="text-center py-12 text-gray-500 dark:text-muted-foreground">No jobs yet.</div>
          )}
        </TabsContent>

      </Tabs>

      {/* Create Job Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg bg-background text-foreground">
          <DialogHeader><DialogTitle>Post a New Job</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <Input placeholder="Title *" value={formData.title} onChange={e => setFormData({...formData, title: e.target.value})} />
            <Select value={formData.category_id} onValueChange={v => setFormData({...formData, category_id: v})}>
              <SelectTrigger className="bg-background border-border">
                <SelectValue placeholder="Category (optional)" />
              </SelectTrigger>
              <SelectContent>
                {categories.map(c => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Textarea placeholder="Describe what you want done." value={formData.description} onChange={e => setFormData({...formData, description: e.target.value})} />
            <PriceInput placeholder="Price *" value={formData.price} onChange={v => setFormData({...formData, price: v})} />
            {/* Live NGN → USD (USDC on Solana) conversion hint (only when entering in Naira; the
                PriceInput already shows the ₦ equivalent in other currencies) */}
            {(isPayPal || isSolana) && displayCode === 'NGN' && ngnRate && formData.price && parseFloat(formData.price) > 0 && (
              <p className="text-xs text-gray-500 dark:text-muted-foreground -mt-2">
                {fmtPrice(parseFloat(formData.price))} ≈{' '}
                <span className="font-medium text-green-700 dark:text-green-400">
                  ${(parseFloat(formData.price) / ngnRate).toFixed(2)} {isPayPal ? 'USD via PayPal' : 'USDC'}
                </span>
                {' '}(rate: ₦{ngnRate.toFixed(0)}/USD)
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <PriceInput placeholder="Min price" value={formData.min_price} onChange={v => setFormData({...formData, min_price: v})} showEquivalent={false} />
              <PriceInput placeholder="Max price" value={formData.max_price} onChange={v => setFormData({...formData, max_price: v})} showEquivalent={false} />
            </div>
            {/* Image upload */}
            <div>
              <input type="file" accept="image/*, .heic, .heif, .webp" ref={fileRef} className="hidden"
                onChange={async e => {
                  const file = e.target.files?.[0]
                  if (file) { 
                    const processed = await processImageFile(file)
                    setImageFile(processed)
                    setImagePreview(URL.createObjectURL(processed)) 
                  }
                }}
              />
              {imagePreview ? (
                <div className="relative w-32 h-32">
                  <img src={imagePreview} className="rounded-lg object-cover w-full h-full" />
                  <X className="absolute top-1 right-1 h-4 w-4 bg-white dark:bg-card rounded-full cursor-pointer" onClick={() => { setImageFile(null); setImagePreview(null) }} />
                </div>
              ) : (
                <Button variant="outline" onClick={() => fileRef.current?.click()} className="w-full">
                  <ImagePlus className="w-4 h-4 mr-2" /> Add Photo (optional)
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2 mt-2">
              <input 
                type="checkbox" 
                id="custom-location-job" 
                checked={useCustomLocation} 
                onChange={(e) => {
                  setUseCustomLocation(e.target.checked)
                  if (e.target.checked && !customLocation && geo.latitude && geo.longitude) {
                    setCustomLocation({ lat: geo.latitude, lng: geo.longitude })
                  }
                }} 
              />
              <label htmlFor="custom-location-job" className="text-sm font-medium">Use custom location (instead of current GPS)</label>
            </div>
            {useCustomLocation && customLocation && (
              <div className="mt-2">
                <LocationPicker 
                  latitude={customLocation.lat} 
                  longitude={customLocation.lng} 
                  onChange={(lat, lng) => setCustomLocation({ lat, lng })} 
                />
              </div>
            )}
            <Button onClick={handlePostJob} disabled={createMutation.isPending} className="w-full bg-black text-white mt-4">
              {createMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              {createMutation.isPending ? 'Posting...' : 'Post Job'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Apply Dialog */}
      <Dialog open={applyOpen} onOpenChange={setApplyOpen}>
        <DialogContent className="sm:max-w-md bg-background text-foreground">
          <DialogHeader><DialogTitle>{isEditingApplication ? 'Edit Application' : `Apply for ${applyTargetJob?.title}`}</DialogTitle></DialogHeader>
          {applyTargetJob?.image_url && <img src={applyTargetJob.image_url} className="rounded-lg max-h-48 object-cover mb-4" />}
          <div className="space-y-4 py-4">
            <Textarea placeholder="Why are you a good fit?" value={applyMessage} onChange={e => setApplyMessage(e.target.value)} rows={4} />
            <PriceInput placeholder="Proposed price (optional)" value={applyPrice} onChange={setApplyPrice} />
            <Input placeholder="Portfolio URL (optional)" value={applyPortfolioUrl} onChange={e => setApplyPortfolioUrl(e.target.value)} />
            <Button onClick={() => applyMutation.mutate()} disabled={applyMutation.isPending} className="w-full bg-black text-white">
              {applyMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              {applyMutation.isPending ? 'Saving...' : isEditingApplication ? 'Save Changes' : 'Submit Application'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Contract Room / Discussion Dialog */}
      <Dialog open={contractRoomOpen} onOpenChange={(o) => { setContractRoomOpen(o); if (!o) setThreadApplicantId(null) }}>
        <DialogContent className="sm:max-w-lg bg-background text-foreground max-h-[80vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>
              {contractRoomJob?.title} – {threadApplicantId ? 'Discussion' : 'Contract Room'}
            </DialogTitle>
          </DialogHeader>
          {/* Show job details */}
          {contractRoomJob && (
            <div className="bg-gray-50 dark:bg-background rounded-lg p-3 text-sm space-y-1">
              <p>Status: {statusBadge(contractRoomJob.status)}</p>
              <p>Price: {fmtPrice(parseFloat(contractRoomJob.price as string))}</p>
              {contractRoomJob.escrow_address && !contractRoomJob.escrow_address.startsWith('paypal:') && <p className="text-xs text-green-600 dark:text-green-400">Escrow: {contractRoomJob.escrow_address.slice(0, 8)}...</p>}
              <PaymentTimeline jobId={contractRoomJob.id} />
              {contractRoomJob.image_url && <img src={contractRoomJob.image_url} className="rounded-lg w-20 h-20 object-cover mt-2 cursor-pointer" onClick={() => setLightboxSrc(contractRoomJob.image_url!)} />}
            </div>
          )}

          {/* Milestone Escrows Section — staged payments; each milestone is its own escrow on either rail */}
          <div className="rounded-xl border border-gray-200 dark:border-border bg-gray-50 dark:bg-card/60 p-3 space-y-2 mt-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-gray-800 dark:text-foreground" />
                <span className="font-semibold text-xs tracking-wide">
                  {isPayPal ? 'Milestone Payments (Staged Escrow)' : 'Milestone Escrows (Staged Payments)'}
                </span>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs px-2 border-gray-200 dark:border-border"
                onClick={() => setShowAddMilestone(!showAddMilestone)}
              >
                {showAddMilestone ? 'Cancel' : '+ Add Milestone'}
              </Button>
            </div>

            {/* Add Milestone Form */}
            {showAddMilestone && (
              <div className="p-2.5 rounded-lg border border-dashed border-gray-300 dark:border-border bg-gray-50/70 dark:bg-muted/40 space-y-2">
                <Input
                  placeholder="Milestone title (e.g. Deposit & Materials, Phase 1)"
                  value={newMilestoneTitle}
                  onChange={(e) => setNewMilestoneTitle(e.target.value)}
                  className="h-8 text-xs bg-white dark:bg-muted"
                />
                <PriceInput
                  placeholder="Milestone Amount"
                  value={newMilestoneAmount}
                  onChange={setNewMilestoneAmount}
                />
                <Input
                  placeholder="Description / deliverables (optional)"
                  value={newMilestoneDesc}
                  onChange={(e) => setNewMilestoneDesc(e.target.value)}
                  className="h-8 text-xs bg-white dark:bg-muted"
                />
                <Button
                  size="sm"
                  className="w-full h-7 text-xs bg-black text-white dark:bg-white dark:text-black hover:bg-gray-800 dark:hover:bg-gray-200"
                  disabled={!newMilestoneTitle || !newMilestoneAmount || createMilestoneMutation.isPending}
                  onClick={() =>
                    createMilestoneMutation.mutate({
                      title: newMilestoneTitle,
                      amount: parseFloat(newMilestoneAmount),
                      description: newMilestoneDesc || undefined,
                    })
                  }
                >
                  {createMilestoneMutation.isPending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : null}
                  Create Milestone
                </Button>
              </div>
            )}

            {/* Milestones List */}
            {jobMilestones && jobMilestones.length > 0 ? (
              <div className="space-y-1.5 pt-1">
                {jobMilestones.map((m: any) => {
                  const isClient = contractRoomJob?.client_id === user?.id
                  return (
                    <div
                      key={m.id}
                      className="flex items-center justify-between p-2 rounded-lg bg-white dark:bg-muted border border-gray-100 dark:border-border text-xs"
                    >
                      <div className="space-y-0.5 max-w-[55%]">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-gray-900 dark:text-foreground truncate">{m.title}</span>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                              m.status === 'released'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                : m.status === 'under_review' || m.status === 'submitted'
                                ? 'bg-amber-50 text-amber-700 border border-amber-300 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300 font-semibold'
                                : m.status === 'funded'
                                ? 'bg-blue-50 text-blue-700 border border-blue-200 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300'
                                : m.status === 'refunded'
                                ? 'bg-rose-50 text-rose-700 border border-rose-200 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-300'
                                : 'bg-gray-100 text-gray-700 dark:bg-secondary dark:text-muted-foreground'
                            }`}
                          >
                            {m.status === 'under_review' ? 'Under Review (1h)' : m.status.replace('_', ' ').replace(/\b\w/g, (c: string) => c.toUpperCase())}
                          </span>
                        </div>
                        <p className="font-semibold text-gray-900 dark:text-foreground">
                          {fmtPrice(parseFloat(m.amount))}
                          {isPayPal && m.paypal_amount != null && (
                            <span className="ml-1.5 font-normal text-[10px] text-gray-500 dark:text-muted-foreground">
                              · ${Number(m.paypal_amount).toFixed(2)} via PayPal
                            </span>
                          )}
                        </p>
                      </div>

                      {/* Action buttons */}
                      <div className="flex items-center gap-1">
                        {isClient && m.status === 'pending' && (
                          isNone ? (
                            <NoRailPaymentButton label="Fund Milestone" />
                          ) : (
                            <Button
                              size="sm"
                              className="h-7 text-xs bg-black text-white dark:bg-white dark:text-black hover:bg-gray-800 dark:hover:bg-gray-200"
                              onClick={() => fundMilestoneMutation.mutate(m.id)}
                              disabled={fundMilestoneMutation.isPending}
                            >
                              {fundMilestoneMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : null}
                              {isPayPal ? 'Fund with PayPal' : 'Fund Escrow'}
                            </Button>
                          )
                        )}
                        {/* Provider: Deliver Milestone */}
                        {!isClient && m.status === 'funded' && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs border-black text-black hover:bg-black hover:text-white dark:border-white dark:text-white font-mono"
                            onClick={() => submitMilestoneWorkMutation.mutate(m.id)}
                            disabled={submitMilestoneWorkMutation.isPending}
                          >
                            {submitMilestoneWorkMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : null}
                            Deliver Milestone
                          </Button>
                        )}
                        {/* Client: Approve & Release or Dispute */}
                        {isClient && (m.status === 'funded' || m.status === 'under_review' || m.status === 'submitted') && (
                          <div className="flex items-center gap-1">
                            <Button
                              size="sm"
                              className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-mono"
                              onClick={() => releaseMilestoneMutation.mutate(m.id)}
                              disabled={releaseMilestoneMutation.isPending}
                            >
                              {releaseMilestoneMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : null}
                              Approve & Release
                            </Button>
                            {(m.status === 'under_review' || m.status === 'submitted') && (
                              <Link
                                to={`/dashboard/disputes?job=${contractRoomJobId}`}
                                className="h-7 text-xs border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 px-2 py-1 rounded font-mono inline-flex items-center"
                              >
                                Dispute
                              </Link>
                            )}
                          </div>
                        )}
                        {!isClient && (m.status === 'under_review' || m.status === 'submitted') && (
                          <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400">
                            [Under 1h Review]
                          </span>
                        )}
                        {m.status === 'released' && (
                          <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium font-mono">[RELEASED ✓]</span>
                        )}
                        {m.status === 'refunded' && (
                          <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium font-mono">[REFUNDED]</span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <p className="text-[11px] text-gray-400">No milestone escrows created yet. Use + Add Milestone for staged job payments.</p>
            )}
          </div>
          {/* Pending Amendments */}
          {contractAmendments?.filter(a => a.is_accepted === null).map((amend) => (
            <div key={amend.id} className="bg-yellow-50 dark:bg-yellow-950/40 border border-yellow-200 dark:border-yellow-800 rounded-lg p-3 text-sm space-y-2 mt-2">
              <p className="font-bold text-yellow-800 dark:text-yellow-400">Scope Amendment Proposed</p>
              <p><strong>Reason:</strong> {amend.reason}</p>
              <p><strong>New Price:</strong> {fmtPrice(parseFloat(amend.new_total_price as string))}</p>
              {(amend as any).image_url && <img src={(amend as any).image_url} className="rounded-lg w-full max-h-32 object-cover mt-2 cursor-pointer" onClick={() => setLightboxSrc((amend as any).image_url)} />}
              {contractRoomJob?.client_id === user?.id && (
                <div className="flex gap-2 pt-2">
                  <Button
                    size="sm"
                    className="bg-green-600 text-white"
                    onClick={() => acceptAmendMutation.mutate({ id: amend.id, accept: true })}
                    disabled={acceptAmendMutation.isPending}
                  >
                    {acceptAmendMutation.isPending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <CheckCircle className="w-3 h-3 mr-1" />}
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => acceptAmendMutation.mutate({ id: amend.id, accept: false })}
                    disabled={acceptAmendMutation.isPending}
                  >
                    {acceptAmendMutation.isPending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : null}
                    Reject
                  </Button>
                </div>
              )}
              {contractRoomJob?.provider_id === user?.id && (
                <p className="text-xs text-yellow-600 dark:text-yellow-400">Waiting for client to accept...</p>
              )}
            </div>
          ))}
          {/* Messages */}
          <div className="flex-1 overflow-y-auto space-y-2 py-2">
            {contractMessages?.map(msg => (
              <div key={msg.id} className={`flex ${msg.sender_id === user?.id ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[75%] rounded-lg p-3 ${msg.sender_id === user?.id ? 'bg-black text-white' : 'bg-gray-100 dark:bg-muted text-black dark:text-foreground'}`}>
                  {msg.image_url && (
                    <img src={msg.image_url} className="rounded-lg max-h-40 object-cover mb-2 cursor-pointer" onClick={() => setLightboxSrc(msg.image_url!)} />
                  )}
                  <ChatMessageContent content={msg.content} onImageClick={setLightboxSrc} />
                  <span className="text-xs opacity-70">{new Date(msg.created_at).toLocaleTimeString()}</span>
                </div>
              </div>
            ))}
          </div>
          {/* Scope Amendment toggle */}
          {!showScopeAmend ? (
            <div className="border-t pt-2 flex flex-col gap-2">
              {messageImagePreview && (
                <div className="relative w-16 h-16">
                  <img src={messageImagePreview} className="rounded-lg object-cover w-full h-full" />
                  <X className="absolute -top-2 -right-2 h-4 w-4 bg-white dark:bg-card text-black dark:text-foreground border border-gray-300 dark:border-border rounded-full cursor-pointer" onClick={() => { setMessageImageFile(null); setMessageImagePreview(null) }} />
                </div>
              )}
              <div className="flex gap-2 items-center">
                <Button variant="outline" size="sm" onClick={() => document.getElementById('msgImageInput')?.click()}>
                  <ImagePlus className="w-4 h-4" />
                </Button>
                <input id="msgImageInput" type="file" accept="image/*, .heic, .heif, .webp" className="hidden" onChange={async e => {
                  const file = e.target.files?.[0]
                  if (file) { 
                    const processed = await processImageFile(file)
                    setMessageImageFile(processed)
                    setMessageImagePreview(URL.createObjectURL(processed)) 
                  }
                }} />
                <Input placeholder="Type a message..." value={messageText} onChange={e => setMessageText(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleSendMessage()} />
                <Button size="sm" onClick={handleSendMessage} disabled={(!messageText.trim() && !messageImageFile) || sendMessageMutation.isPending} className="bg-black text-white">
                  {sendMessageMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3 h-3" />}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setShowScopeAmend(true)}><FileText className="w-4 h-4 mr-1" /> Amend</Button>
              </div>
            </div>
          ) : (
            <div className="border-t pt-2 space-y-2">
              <Textarea placeholder="Reason for amendment..." value={amendReason} onChange={e => setAmendReason(e.target.value)} />
              <PriceInput placeholder="New total price" value={amendNewPrice} onChange={setAmendNewPrice} />
              <div className="flex items-center gap-2">
                <Button variant="outline" onClick={() => document.getElementById('amendImageInput')?.click()}>
                  <ImagePlus className="w-4 h-4 mr-1" /> Attach Image
                </Button>
                <input id="amendImageInput" type="file" accept="image/*, .heic, .heif, .webp" className="hidden" onChange={async e => {
                  const file = e.target.files?.[0]
                  if (file) { 
                    const processed = await processImageFile(file)
                    setAmendImage(processed)
                    setAmendImagePreview(URL.createObjectURL(processed)) 
                  }
                }} />
                {amendImagePreview && <img src={amendImagePreview} className="w-12 h-12 rounded-lg object-cover" />}
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => scopeAmendMutation.mutate()} disabled={!amendReason || !amendNewPrice} className="bg-black text-white">Submit Amendment</Button>
                <Button size="sm" variant="outline" onClick={() => setShowScopeAmend(false)}>Cancel</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Job Detail Modal */}
      {detailJob && (
        <Dialog open={!!detailJob} onOpenChange={() => setDetailJob(null)}>
          <DialogContent className="sm:max-w-2xl bg-background text-foreground max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="text-xl font-bold">{detailJob.title}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              {detailJob.image_url && (
                <img
                  src={detailJob.image_url}
                  className="rounded-xl max-h-64 w-full object-cover cursor-pointer"
                  onClick={() => setLightboxSrc(detailJob.image_url!)}
                />
              )}
              <p className="text-sm text-gray-700 dark:text-muted-foreground leading-relaxed whitespace-pre-wrap">
                {detailJob.description}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm py-2.5 border-y border-border">
                <div className="flex items-baseline gap-2">
                  <span className="text-base font-bold">
                    Price: {fmtPrice(parseFloat(detailJob.price as string || '0'))}
                  </span>
                  {detailJob.min_price && detailJob.max_price && (
                    <span className="text-xs text-muted-foreground">
                      ({fmtPrice(detailJob.min_price)} – {fmtPrice(detailJob.max_price)})
                    </span>
                  )}
                </div>
                <div>{statusBadge(detailJob.status)}</div>
              </div>

              {/* Milestones & Escrow Manager */}
              <MilestonesManager
                jobId={detailJob.id}
                jobTitle={detailJob.title}
                jobPrice={parseFloat(detailJob.price as string || '0')}
                jobStatus={detailJob.status}
                isClient={user?.id === detailJob.client_id}
                isProvider={user?.id === detailJob.provider_id}
                onUpdated={() => {
                  queryClient.invalidateQueries({ queryKey: ['jobs'] })
                  queryClient.invalidateQueries({ queryKey: ['myJobs'] })
                }}
              />

              {/* Modal footer actions */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setDetailJob(null)}
                >
                  Close
                </Button>
                <Button
                  size="sm"
                  className="bg-black text-white hover:bg-gray-800 dark:hover:bg-muted dark:bg-white dark:text-black"
                  onClick={() => {
                    const j = detailJob
                    setDetailJob(null)
                    openContractRoom(j)
                  }}
                >
                  <MessageCircle className="w-3.5 h-3.5 mr-1.5" />
                  Open Contract Room & Chat
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Confirmation Dialogs */}
      <ConfirmDialog
        open={confirmAction !== null}
        onOpenChange={() => setConfirmAction(null)}
        title={
          confirmAction?.type === 'fund' ? 'Fund Escrow' :
          confirmAction?.type === 'release' ? 'Release Payment' :
          confirmAction?.type === 'accept' ? 'Accept Request' :
          confirmAction?.type === 'cancel' ? 'Cancel Job' :
          confirmAction?.type === 'delete' ? 'Delete Job' : ''
        }
        description={
          confirmAction?.type === 'fund'
            ? (isNone
              ? 'Payments are not configured on this build.'
              : isPayPal
              ? `Fund "${confirmAction?.title}" through PayPal? You'll approve the payment on PayPal and it is held in escrow until you release it.`
              : isKora
              ? `Fund "${confirmAction?.title}" via NGN escrow?`
              : `Are you sure you want to fund "${confirmAction?.title}"? USDC will be locked in a smart contract.`)
            : confirmAction?.type === 'release'
            ? (isNone
              ? 'Payments are not configured on this build.'
              : isPayPal
              ? `Release payment for "${confirmAction?.title}"? The held funds will be sent to the provider's PayPal account.`
              : isKora
              ? `Release payment for "${confirmAction?.title}" to the provider?`
              : `Are you sure you want to release payment for "${confirmAction?.title}"? This will transfer USDC to the provider.`)
            : confirmAction?.type === 'accept'
            ? `Accept "${confirmAction?.title}"? The client can then fund the escrow.`
            : confirmAction?.type === 'cancel'
            ? `Are you sure you want to cancel "${confirmAction?.title}"? This action cannot be undone.`
            : confirmAction?.type === 'delete'
            ? `Delete "${confirmAction?.title}"? This permanently removes the job, its applications and its messages. This cannot be undone.`
            : ''
        }
        onConfirm={() => {
          if (!confirmAction) return
          const { type, jobId } = confirmAction
          if (type === 'fund') fundMutation.mutate(jobId)
          else if (type === 'release') releaseMutation.mutate(jobId)
          else if (type === 'accept') acceptMutation.mutate(jobId)
          else if (type === 'cancel') cancelMutation.mutate(jobId)
          else if (type === 'delete') deleteJobMutation.mutate(jobId)
          setConfirmAction(null)
        }}
        confirmLabel="Proceed"
        cancelLabel="Cancel"
        loading={
          confirmAction?.type === 'fund' ? fundMutation.isPending :
          confirmAction?.type === 'release' ? releaseMutation.isPending :
          confirmAction?.type === 'accept' ? acceptMutation.isPending :
          confirmAction?.type === 'cancel' ? cancelMutation.isPending :
          confirmAction?.type === 'delete' ? deleteJobMutation.isPending :
          false
        }
      />
      {lightboxSrc && (
        <ImageViewer open={!!lightboxSrc} onClose={() => setLightboxSrc(null)} src={lightboxSrc} />
      )}
      {isKora && (
        <KoraCheckoutModal
          checkout={koraCheckout?.checkout ?? null}
          jobTitle={koraCheckout?.title}
          onClose={() => setKoraCheckout(null)}
          onFunded={() => {
            refetchMilestones()
            queryClient.invalidateQueries({ queryKey: ['jobs'] })
            queryClient.invalidateQueries({ queryKey: ['myJobs'] })
          }}
        />
      )}
    </div>
  )
}

// ─── JobCard ─────────────────────────────────────────
function JobCard({
  job, user,
  onApply, onAssign, onFund, onRelease, onVouch, onDetail, onContractRoom, onOpenThread, onAccept, onCancel, onDelete,
  hasApplied, hasVouched, onImageClick,
  distanceKm, categoryName,
  applyPending, assignPending, fundPending, releasePending, vouchPending, acceptPending,
  onSubmitWork, submitWorkPending, onComplete, completePending, isNoneRail,
}: {
  job: Job
  user: any
  onApply: (job: Job) => void
  onAssign: (jobId: string, providerId: string) => void
  onFund: (jobId: string) => void
  onRelease: (jobId: string) => void
  onVouch: (jobId: string) => void
  onDetail: (job: Job) => void
  onContractRoom: (job: Job) => void
  onOpenThread: (job: Job, applicantId: string) => void
  onAccept: (jobId: string) => void
  onCancel: (jobId: string, title: string) => void
  onDelete?: (jobId: string, title: string) => void
  hasApplied?: boolean
  hasVouched?: boolean
  onImageClick?: (url: string) => void
  distanceKm?: number | null
  categoryName?: string | null
  applyPending?: boolean
  assignPending?: boolean
  fundPending?: boolean
  releasePending?: boolean
  vouchPending?: boolean
  acceptPending?: boolean
  onSubmitWork?: (jobId: string) => void
  submitWorkPending?: boolean
  onComplete?: (jobId: string) => void
  completePending?: boolean
  isNoneRail?: boolean
}) {
  const isClient = user?.id === job.client_id
  const isProvider = user?.id === job.provider_id
  const navigate = useNavigate()
  const [showAssign, setShowAssign] = useState(false)
  const [showFullDesc, setShowFullDesc] = useState(false)
  const [expandedApps, setExpandedApps] = useState<Set<string>>(new Set())

  const toggleAppMessage = (appId: string) => {
    setExpandedApps(prev => {
      const next = new Set(prev)
      if (next.has(appId)) next.delete(appId)
      else next.add(appId)
      return next
    })
  }

  // Show the counterparty — the person you're interacting WITH, not yourself.
  // If you're the client → show the provider. If you're the provider → show the client.
  // If you're neither (browsing open jobs) → show the client (poster) as usual.
  const counterpartyId = user?.id === job.client_id
    ? (job.provider_id ?? job.client_id)
    : job.client_id
  const { data: counterparty } = useUserInfo(counterpartyId)
  // Applicant count comes from the list endpoint (applications_count) — avoids
  // a per-card request for every job on the page.
  const appCount = job.applications_count ?? undefined
  // "Hot" = engaged AND fresh (3+ applicants within the last 3 days).
  const isHot = appCount !== undefined && appCount >= 3
    && (Date.now() - new Date(job.created_at).getTime()) < 3 * 24 * 3600 * 1000
  const { data: applicants, isLoading: appsLoading } = useQuery<Application[]>({
    queryKey: ['applicants', job.id],
    queryFn: async () => {
      const { data } = await api.get(`/applications/job/${job.id}`)
      return data
    },
    enabled: showAssign && isClient,
  })

  return (
    <Card className="bg-card text-card-foreground border-border shadow-sm hover:shadow-md hover:-translate-y-0.5 transition-all duration-200">
      <CardHeader className="pb-2">
        {/* Counterparty info — always shows the OTHER party, not yourself */}
        <div className="mb-2">
          <UserChip
            userId={counterpartyId}
            name={counterparty?.display_name}
            avatarUrl={counterparty?.profile_image_url}
            lastSeenAt={(counterparty as any)?.last_seen_at}
          />
        </div>
        <div className="flex justify-between items-start">
          <div className="flex flex-col items-start gap-1">
            <CardTitle className="text-lg cursor-pointer hover:underline" onClick={() => onDetail(job)}>{job.title}</CardTitle>
            <div className="flex items-center gap-2 flex-wrap">
              {isClient ? (
                <Badge className="bg-gray-100 dark:bg-muted text-gray-700 dark:text-muted-foreground border border-gray-200 dark:border-border font-normal text-xs">You are the client</Badge>
              ) : isProvider ? (
                <Badge className="bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-normal text-xs">You are the worker</Badge>
              ) : null}
              {job.service_listing_id && (
                <Link
                  to={`/dashboard/services/${job.service_listing_id}`}
                  className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:underline font-medium"
                  onClick={(e: React.MouseEvent) => e.stopPropagation()}
                >
                  <Briefcase className="w-3 h-3" />
                  <span>Service Listing</span>
                  <ExternalLink className="w-2.5 h-2.5 ml-0.5 opacity-70" />
                </Link>
              )}
            </div>
          </div>
          {statusBadge(job.status)}
        </div>
      </CardHeader>
      <CardContent className="text-sm text-gray-600 dark:text-muted-foreground">
        <div>
          <p className={`mb-1 ${!showFullDesc ? 'line-clamp-2' : ''}`}>{job.description}</p>
          {job.description && job.description.length > 100 && (
            <button className="text-xs text-blue-600 dark:text-blue-400 hover:underline" onClick={() => setShowFullDesc(!showFullDesc)}>
              {showFullDesc ? 'See less' : 'See more'}
            </button>
          )}
        </div>
        {job.image_url && (
          <div className="mb-3">
            <img
              src={job.image_url}
              className="rounded-lg w-full h-40 object-cover hover:opacity-90 transition-opacity cursor-pointer"
              onClick={() => onImageClick?.(job.image_url!)}
            />
          </div>
        )}
        <div className="flex justify-between items-center">
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="text-lg font-bold text-gray-900 dark:text-white">
              {(() => {
                const p = job.price ? parseFloat(job.price as string) : 0
                const minP = job.min_price ? Number(job.min_price) : null
                const maxP = job.max_price ? Number(job.max_price) : null
                if (p > 0) return fmtPrice(p)
                if (minP && maxP && minP > 0 && maxP > 0) return `${fmtPrice(minP)} – ${fmtPrice(maxP)}`
                if (minP && minP > 0) return `From ${fmtPrice(minP)}`
                if (maxP && maxP > 0) return `Up to ${fmtPrice(maxP)}`
                return 'Negotiable'
              })()}
            </span>
            {parseFloat(job.price as string) > 0 && job.min_price && job.max_price && (
              <span className="text-xs text-gray-400">({fmtPrice(Number(job.min_price))}–{fmtPrice(Number(job.max_price))})</span>
            )}
          </div>
          {job.escrow_address && <span className="text-xs bg-green-100 dark:bg-green-950/50 text-green-700 dark:text-green-400 px-2 rounded">Escrowed</span>}
        </div>
        {/* Indicators */}
        <div className="flex items-center gap-2 mt-2 flex-wrap">
          {isHot && (
            <span className="inline-flex items-center gap-1 text-xs bg-orange-100 dark:bg-orange-950/50 text-orange-700 dark:text-orange-400 px-2 py-0.5 rounded-full font-medium">
              <Flame className="w-3 h-3" /> Hot
            </span>
          )}
          {appCount !== undefined && (
            <span className="inline-flex items-center gap-1 text-xs bg-gray-100 dark:bg-muted text-gray-700 dark:text-muted-foreground px-2 py-0.5 rounded-full">
              <UserPlus className="w-3 h-3" /> {appCount} application{appCount !== 1 ? 's' : ''}
            </span>
          )}
          {categoryName && (
            <span className="inline-flex items-center gap-1 text-xs bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400 border border-blue-100 dark:border-blue-800 px-2 py-0.5 rounded-full">
              {categoryName}
            </span>
          )}
          {distanceKm != null && (
            <span className="inline-flex items-center gap-1 text-xs bg-gray-50 dark:bg-background text-gray-600 dark:text-muted-foreground border border-gray-200 dark:border-border px-2 py-0.5 rounded-full">
              <MapPin className="w-3 h-3" /> {distanceKm < 1 ? `${Math.round(distanceKm * 1000)} m` : `${distanceKm} km`} away
            </span>
          )}
          <Link
            to={`/dashboard/map?job=${job.id}`}
            onClick={(e: React.MouseEvent) => e.stopPropagation()}
            className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline px-1.5 py-0.5"
          >
            <MapPin className="w-3 h-3" /> View on map
          </Link>
          {hasApplied && (
            <span className="inline-flex items-center gap-1 text-xs bg-black text-white px-2 py-0.5 rounded-full">
              <CheckCircle className="w-3 h-3" /> You applied
            </span>
          )}
          <span className="inline-flex items-center gap-1 text-xs text-gray-400 px-1">
            <Clock className="w-3 h-3" /> {formatDistanceToNow(new Date(job.created_at), { addSuffix: true })}
          </span>
        </div>
      </CardContent>
      <CardFooter className="pt-4 flex gap-2 flex-wrap">
        {/* Participants on an active job get a direct Message button into the
            contract room. Open jobs are handled by the Message/Apply pair below. */}
        {job.status !== 'open' && (isClient || isProvider) && (
          <Button size="sm" variant="outline" onClick={() => onContractRoom(job)}>
            <MessageCircle className="w-3 h-3 mr-1" /> Message
          </Button>
        )}
        {/* On an OPEN job the poster (client) discusses per-applicant via the
            "View Applicants" list, so only non-clients get the top-level
            Message button (opens their own thread with the poster). */}
        {job.status === 'open' && !isClient && (
          <Button size="sm" variant="outline" onClick={() => onContractRoom(job)}>
            <MessageCircle className="w-3 h-3 mr-1" /> Message
          </Button>
        )}
        {job.status === 'open' && !isClient && (
          <Button size="sm" onClick={() => onApply(job)} disabled={applyPending} className={hasApplied ? "bg-white dark:bg-card text-black dark:text-foreground border border-black dark:border-foreground hover:bg-gray-100 dark:hover:bg-muted disabled:opacity-60" : "bg-black text-white disabled:opacity-60"}>
            {applyPending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : hasApplied ? <Edit2 className="w-3 h-3 mr-1" /> : <Send className="w-3 h-3 mr-1" />}
            {hasApplied ? 'Edit Application' : applyPending ? 'Sending...' : 'Apply'}
          </Button>
        )}
        {job.status === 'open' && isClient && (
          <>
            <Button size="sm" variant="outline" className="border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40" onClick={() => onCancel(job.id, job.title)}>
              Cancel
            </Button>
            <Button size="sm" variant="outline" onClick={() => setShowAssign(!showAssign)}>
              <UserPlus className="w-3 h-3 mr-1" /> {showAssign ? 'Hide' : 'View Applicants'}
            </Button>
            {showAssign && (
              <div className="w-full mt-2 space-y-2">
                {appsLoading ? <Skeleton className="h-12 w-full" /> : applicants?.length ? (
                  applicants.map(app => (
                    <div key={app.id} className="flex items-center justify-between bg-gray-50 dark:bg-background rounded-lg p-3">
                      <div className="flex items-center gap-3">
                        <UserChip
                          userId={app.applicant_id}
                          name={app.applicant_name}
                          avatarUrl={app.applicant_profile_image}
                        />
                        <div>
                          {app.applicant_vouch_count !== undefined && (
                            <p className="text-xs text-gray-500 dark:text-muted-foreground">{app.applicant_vouch_count} vouch{app.applicant_vouch_count !== 1 ? 'es' : ''}</p>
                          )}
                          {app.message && (
                            <div className="mt-1">
                              <p className={`text-xs text-gray-600 dark:text-muted-foreground whitespace-pre-wrap ${!expandedApps.has(app.id) ? 'line-clamp-2' : ''}`}>{app.message}</p>
                              {app.message.length > 80 && (
                                <button className="text-[10px] text-blue-600 dark:text-blue-400 hover:underline" onClick={() => toggleAppMessage(app.id)}>
                                  {expandedApps.has(app.id) ? 'See less' : 'See more'}
                                </button>
                              )}
                            </div>
                          )}
                          {app.proposed_price && <p className="text-xs font-medium mt-1">Proposed: {fmtPrice(parseFloat(app.proposed_price))}</p>}
                        </div>
                        {app.portfolio_url && (
                          <div className="ml-2">
                            <a href={app.portfolio_url} target="_blank" rel="noopener noreferrer" className="text-blue-600 dark:text-blue-400 hover:underline flex items-center text-xs">
                              <ExternalLink className="w-3 h-3 mr-0.5" /> Portfolio
                            </a>
                          </div>
                        )}
                      </div>
                      <div className="flex gap-1.5">
                        <Button size="sm" variant="outline" onClick={() => onOpenThread(job, app.applicant_id)}>
                          <MessageCircle className="w-3 h-3 mr-1" /> Discuss
                        </Button>
                        <Button size="sm" onClick={() => onAssign(job.id, app.applicant_id)} disabled={assignPending}>
                          Hire
                        </Button>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-gray-500 dark:text-muted-foreground">No applicants yet.</p>
                )}
              </div>
            )}
          </>
        )}
        {job.status === 'assigned' && isClient && (
          <>
            <Button size="sm" variant="outline" className="border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40" onClick={() => onCancel(job.id, job.title)}>
              Cancel
            </Button>
            {isNoneRail ? (
              <>
                <NoRailPaymentButton label="Fund Escrow" />
                {onComplete && (
                  <Button size="sm" onClick={() => onComplete(job.id)} disabled={completePending} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                    {completePending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <CheckCircle className="w-3 h-3 mr-1" />}
                    Mark Complete
                  </Button>
                )}
              </>
            ) : (
              <Button size="sm" onClick={() => onFund(job.id)} disabled={fundPending} className="bg-green-600 text-white">
                {fundPending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Shield className="w-3 h-3 mr-1" />}
                {fundPending ? 'Funding...' : 'Fund Escrow'}
              </Button>
            )}
          </>
        )}
        {(job.status === 'funded' || job.status === 'in_progress' || job.status === 'submitted') && isClient && (
          <>
            {isNoneRail ? (
              onComplete && (
                <Button
                  size="sm"
                  onClick={() => onComplete(job.id)}
                  disabled={completePending}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-mono text-xs"
                >
                  {completePending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <CheckCircle className="w-3 h-3 mr-1" />}
                  {completePending ? 'Completing...' : 'Mark Complete'}
                </Button>
              )
            ) : (
              <Button
                size="sm"
                onClick={() => onRelease(job.id)}
                disabled={releasePending}
                className={job.status === 'submitted' ? "bg-emerald-600 hover:bg-emerald-700 text-white font-mono text-xs" : "bg-black hover:bg-gray-800 dark:hover:bg-muted text-white font-mono text-xs"}
              >
                {releasePending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <CheckCircle className="w-3 h-3 mr-1" />}
                {releasePending ? 'Releasing...' : job.status === 'submitted' ? 'Approve & Release' : 'Release Funds'}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => onDetail(job)}
              className="text-xs border-gray-200 dark:border-border font-medium"
            >
              <Shield className="w-3 h-3 mr-1" /> Milestones & Escrow
            </Button>
            {job.status === 'submitted' && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate(`/dashboard/disputes?job=${job.id}`)}
                className="border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 font-mono text-xs"
              >
                Dispute
              </Button>
            )}
          </>
        )}
        {job.status === 'completed' && isClient && (
          <Button
            size="sm"
            onClick={() => onVouch(job.id)}
            disabled={vouchPending || hasVouched}
            className="bg-yellow-600 text-white disabled:opacity-60"
          >
            {hasVouched ? (
              <><CheckCircle className="w-3 h-3 mr-1" /> Already Vouched</>
            ) : vouchPending ? (
              <><Loader2 className="w-3 h-3 mr-1 animate-spin" /> Vouching...</>
            ) : (
              <><Star className="w-3 h-3 mr-1" /> Vouch</>
            )}
          </Button>
        )}
        {job.status === 'assigned' && isProvider && (
          <Button size="sm" variant="outline" className="border-black dark:border-foreground text-black dark:text-foreground hover:bg-black hover:text-white" onClick={() => onContractRoom(job)}>
            <Play className="w-3 h-3 mr-1" /> Start Working
          </Button>
        )}
        {(job.status === 'funded' || job.status === 'in_progress' || (isNoneRail && job.status === 'assigned')) && isProvider && onSubmitWork && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onSubmitWork(job.id)}
            disabled={submitWorkPending}
            className="border-black dark:border-foreground text-black dark:text-foreground hover:bg-black hover:text-white font-mono text-xs"
          >
            {submitWorkPending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <CheckCircle className="w-3 h-3 mr-1" />}
            {submitWorkPending ? 'Delivering...' : 'Deliver Project (1h Review)'}
          </Button>
        )}
        {job.status === 'requested' && isProvider && (
          <>
            <Button size="sm" variant="outline" className="border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40" onClick={() => onCancel(job.id, job.title)}>
              Decline
            </Button>
            <Button size="sm" onClick={() => onAccept(job.id)} disabled={acceptPending} className="bg-green-600 text-white">
              {acceptPending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <CheckCircle className="w-3 h-3 mr-1" />}
              {acceptPending ? 'Accepting...' : 'Accept'}
            </Button>
          </>
        )}
        {/* Users own their data: the poster can delete their own job while no
            money is in escrow (open / requested / cancelled). */}
        {isClient && ['open', 'requested', 'cancelled'].includes(job.status) && (
          <Button
            size="sm"
            variant="outline"
            className="border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 ml-auto"
            onClick={() => onDelete?.(job.id, job.title)}
          >
            <Trash2 className="w-3 h-3 mr-1" /> Delete
          </Button>
        )}
      </CardFooter>
    </Card>
  )
}