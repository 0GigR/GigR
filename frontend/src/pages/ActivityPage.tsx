import { useState, useMemo, type ReactNode } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNow } from 'date-fns'
import { toast } from 'sonner'
import api, { extractError } from '@/lib/api'
import { useRail } from '@/lib/config'
import { startPayPalCheckout, redirectToPayPal } from '@/lib/paypal'
import { startKoraCheckout, type KoraCheckoutInit } from '@/lib/kora'
import { KoraCheckoutModal } from '@/components/KoraCheckoutModal'
import { PaymentTimeline } from '@/components/PaymentTimeline'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { PriceInput } from '@/components/PriceInput'
import { Textarea } from '@/components/ui/textarea'
// import { Separator } from '@/components/ui/separator'
// import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Link } from 'react-router-dom'
import UserChip from '@/components/UserChip'
import { useAuthStore } from '@/store/authStore'
import {
  MessageCircle,
  Shield,
  CheckCircle,
  Star,
  FileText,
  ImagePlus,
  Loader2,
  Send,
  Flag,
  Briefcase,
  ExternalLink,
  Sparkles,
  UserPlus,
  Zap,
  X,
  ChevronDown,
} from 'lucide-react'
import type { components } from '@/types/api'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ImageViewer } from '@/components/ImageViewer'
import ChatMessageContent from '@/components/ChatMessageContent'
import { EmptyState } from '@/components/EmptyState'
import { NoRailPaymentButton } from '@/components/NoRailPaymentButton'
import { processImageFile } from '@/lib/imageUtils'
import { motion } from 'framer-motion'

type Job = components['schemas']['JobOut']
type Message = components['schemas']['MessageOut']
type ScopeAmendment = components['schemas']['ScopeAmendmentOut']
type Vouch = components['schemas']['VouchOut']

// Helper to fetch user info
function useUserInfo(userId: string | undefined) {
  return useQuery({
    queryKey: ['user', userId],
    queryFn: async () => {
      const { data } = await api.get(`/users/${userId}`)
      return data
    },
    enabled: !!userId,
  })
}

function ActivityJobCard({ job, tab, onOpenContractRoom, onFund, onSubmitWork, onAccept, onComplete, onCancel, onVouch, onLightbox, onDispute, onRate, fundPending, submitPending, acceptPending, completePending, cancelPending, vouchPending, vouched, rated, isNoneRail }: any) {
  const { user } = useAuthStore()
  
  // Determine counterpart ID
  let counterpartId = null
  let roleLabel = ''
  
  if (tab === 'clienting') {
    counterpartId = job.provider_id
    roleLabel = 'Provider'
  } else if (tab === 'providing') {
    counterpartId = job.client_id
    roleLabel = 'Client'
  } else {
    // For completed/cancelled, guess based on our ID
    if (job.client_id === user?.id) {
      counterpartId = job.provider_id
      roleLabel = 'Provider'
    } else {
      counterpartId = job.client_id
      roleLabel = 'Client'
    }
  }

  const { data: counterpart } = useUserInfo(counterpartId)

  return (
    <Card className="bg-card text-card-foreground border-border relative">
      <CardHeader className="pb-2">
        <div className="flex justify-between items-start">
          <div>
            <CardTitle className="text-base mb-2">{job.title}</CardTitle>
            {counterpart && (
              <div className="mb-2 hover:opacity-80 transition-opacity w-fit">
                <Link to={`/dashboard/user/${counterpartId}`}>
                  <UserChip
                    userId={counterpartId}
                    name={counterpart.display_name}
                    avatarUrl={counterpart.profile_image_url}
                    lastSeenAt={(counterpart as any)?.last_seen_at}
                  />
                </Link>
                <span className="text-[10px] text-gray-400 ml-1 uppercase tracking-wider">{roleLabel}</span>
              </div>
            )}
          </div>
          {statusBadge(job.status)}
        </div>
      </CardHeader>
      <CardContent className="text-sm">
        <p className="text-gray-600 dark:text-muted-foreground mb-2">₦{parseFloat(job.price as string).toLocaleString()}</p>
        {job.escrow_address && <p className="text-xs text-green-600 dark:text-green-400 mb-2">Escrow: {job.escrow_address.slice(0, 8)}...</p>}
        {job.image_url && <img src={job.image_url} className="rounded-lg w-20 h-20 object-cover mb-2 cursor-pointer" onClick={() => onLightbox(job.image_url)} />}
        
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" variant="outline" onClick={() => onOpenContractRoom(job)}>
            <MessageCircle className="w-3 h-3 mr-1" /> Contract Room
          </Button>
          {tab === 'clienting' && job.status === 'assigned' && (
            isNoneRail ? (
              <>
                <NoRailPaymentButton label="Fund" />
                <Button size="sm" onClick={() => onComplete(job.id)} className="bg-emerald-600 text-white" disabled={completePending}>
                  <CheckCircle className="w-3 h-3 mr-1" /> Mark Complete
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={() => onFund({ type: 'fund', jobId: job.id, title: job.title })} className="bg-green-600 text-white" disabled={fundPending}>
                {fundPending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Shield className="w-3 h-3 mr-1" />} Fund
              </Button>
            )
          )}
          {tab === 'providing' && (job.status === 'funded' || (isNoneRail && job.status === 'assigned')) && (
            <Button size="sm" onClick={() => onSubmitWork({ type: 'submit', jobId: job.id, title: job.title })} className="bg-purple-600 text-white" disabled={submitPending}>
              {submitPending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <CheckCircle className="w-3 h-3 mr-1" />} Submit Work
            </Button>
          )}
          {tab === 'clienting' && (job.status === 'funded' || job.status === 'in_progress') && (
            <>
              {isNoneRail ? (
                <Button size="sm" onClick={() => onComplete(job.id)} className="bg-emerald-600 text-white" disabled={completePending}>
                  <CheckCircle className="w-3 h-3 mr-1" /> Mark Complete
                </Button>
              ) : (
                <Button size="sm" onClick={() => onAccept({ type: 'release', jobId: job.id, title: job.title })} className="bg-black text-white" disabled={acceptPending}>
                  <CheckCircle className="w-3 h-3 mr-1" /> Accept & Pay
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => onDispute(job.id)} className="text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-400">
                <Flag className="w-3 h-3 mr-1" /> Dispute
              </Button>
            </>
          )}
          {(job.status === 'open' || job.status === 'assigned') && tab === 'clienting' && (
            <Button size="sm" variant="outline" onClick={() => onCancel({ type: 'cancel', jobId: job.id, title: job.title })} className="text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-400" disabled={cancelPending}>
              {cancelPending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : null}
              Cancel
            </Button>
          )}
          {job.status === 'completed' && (
            <>
              <Button size="sm" variant={rated ? "secondary" : "outline"} onClick={() => onRate(job.id)} disabled={rated}>
                <Star className="w-3 h-3 mr-1" /> {rated ? 'Rated' : 'Rate'}
              </Button>
              {/* Only the client can vouch (backend enforces); hide for the provider */}
              {job.client_id === user?.id && (
                <Button size="sm" variant={vouched ? "secondary" : "outline"} onClick={() => onVouch(job.id)} disabled={vouched || vouchPending}>
                  <Shield className="w-3 h-3 mr-1" /> {vouched ? 'Vouched' : 'Vouch & Mint'}
                </Button>
              )}
            </>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Activity feed (story timeline) ────────────────────────────
// Synthesized entirely client-side from jobs + applications: every state
// transition of a job you touched becomes one timeline entry, newest first.
type FeedEvent = {
  id: string
  at: Date
  type: 'posted' | 'applied' | 'hired' | 'assigned' | 'funded' | 'submitted' | 'completed' | 'cancelled'
  jobTitle: string
  text: string
  job: Job | null
  counterpartId?: string
  price?: string | null
}

const FEED_META: Record<FeedEvent['type'], { icon: ReactNode; color: string }> = {
  posted: { icon: <Briefcase className="w-4 h-4" />, color: 'bg-blue-100 dark:bg-blue-950/50 text-blue-700 dark:text-blue-400' },
  applied: { icon: <Send className="w-4 h-4" />, color: 'bg-indigo-100 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-400' },
  hired: { icon: <UserPlus className="w-4 h-4" />, color: 'bg-green-100 dark:bg-green-950/50 text-green-700 dark:text-green-400' },
  assigned: { icon: <Zap className="w-4 h-4" />, color: 'bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400' },
  funded: { icon: <Shield className="w-4 h-4" />, color: 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400' },
  submitted: { icon: <CheckCircle className="w-4 h-4" />, color: 'bg-purple-100 dark:bg-purple-950/50 text-purple-700 dark:text-purple-400' },
  completed: { icon: <Star className="w-4 h-4" />, color: 'bg-black text-white' },
  cancelled: { icon: <X className="w-4 h-4" />, color: 'bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-400' },
}

function FeedEventRow({ event, isLast }: { event: FeedEvent; isLast: boolean }) {
  const meta = FEED_META[event.type]
  const { data: counterpart } = useUserInfo(event.counterpartId)
  return (
    <div className="relative flex gap-4 pb-6 last:pb-0">
      {!isLast && <div className="absolute left-5 top-11 bottom-0 w-px bg-gray-200 dark:bg-muted" />}
      <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${meta.color}`}>
        {meta.icon}
      </div>
      <div className="min-w-0 flex-1 pt-1">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <p className="text-sm font-medium text-gray-900 dark:text-white leading-snug">
            {event.text}
          </p>
          <span className="text-xs text-gray-400 shrink-0">
            {formatDistanceToNow(event.at, { addSuffix: true })}
          </span>
        </div>
        <div className="flex items-center gap-2 mt-1.5 flex-wrap">
          {event.counterpartId && counterpart && (
            <UserChip
              userId={event.counterpartId}
              name={counterpart.display_name}
              avatarUrl={counterpart.profile_image_url}
            />
          )}
          {event.price ? (
            <span className="text-xs font-semibold text-gray-700 dark:text-muted-foreground">
              ₦{parseFloat(event.price).toLocaleString()}
            </span>
          ) : null}
          {event.job?.status ? statusBadge(event.job.status) : null}
        </div>
      </div>
    </div>
  )
}

// Cloudinary upload helper
async function uploadFile(file: File): Promise<string> {
  const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME
  const preset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET
  const formData = new FormData()
  formData.append('file', file)
  formData.append('upload_preset', preset)
  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
    { method: 'POST', body: formData }
  )
  const data = await res.json()
  if (!res.ok) {
    toast.error('Upload failed: ' + (data.error?.message || ''))
    throw new Error(data.error?.message || 'Upload failed')
  }
  toast.success('Image uploaded')
  return data.secure_url
}

const statusBadge = (status: string) => {
  switch (status) {
    case 'open':
      return <Badge className="bg-blue-100 dark:bg-blue-950/50 text-blue-800 dark:text-blue-400">Open</Badge>
    case 'assigned':
      return <Badge className="bg-yellow-100 dark:bg-yellow-950/50 text-yellow-800 dark:text-yellow-400">Assigned</Badge>
    case 'funded':
      return <Badge className="bg-green-100 dark:bg-green-950/50 text-green-800 dark:text-green-400">Funded</Badge>
    case 'in_progress':
      return <Badge className="bg-purple-100 dark:bg-purple-950/50 text-purple-800 dark:text-purple-400">In Progress</Badge>
    case 'completed':
      return <Badge className="bg-black text-white">Completed</Badge>
    case 'cancelled':
      return <Badge className="bg-red-100 dark:bg-red-950/50 text-red-800 dark:text-red-400">Canceled</Badge>
    default:
      return <Badge>{status}</Badge>
  }
}

export default function ActivityPage() {
  const { user } = useAuthStore()
  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = useState<'feed' | 'clienting' | 'providing' | 'completed' | 'cancelled' | 'applications'>('feed')
  // Progressive disclosure: two headline figures stay visible, the rest sit
  // behind a tap.
  const [showAllStats, setShowAllStats] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')

  // Contract room state
  const [contractRoomOpen, setContractRoomOpen] = useState(false)
  const [contractRoomJob, setContractRoomJob] = useState<Job | null>(null)
  const [messageText, setMessageText] = useState('')
  const [showScopeAmend, setShowScopeAmend] = useState(false)
  const [amendReason, setAmendReason] = useState('')
  const [amendNewPrice, setAmendNewPrice] = useState('')
  const [amendImage, setAmendImage] = useState<File | null>(null)
  const [amendImagePreview, setAmendImagePreview] = useState<string | null>(null)
  const [confirmAction, setConfirmAction] = useState<{ type: string; jobId: string; title: string } | null>(null)
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const [disputeReason, setDisputeReason] = useState('')
  const [disputeJobId, setDisputeJobId] = useState<string | null>(null)
  const [ratingJobId, setRatingJobId] = useState<string | null>(null)
  const [ratingScore, setRatingScore] = useState(5)
  const [ratingComment, setRatingComment] = useState('')

  const { data: myVouchJobIds } = useQuery<string[]>({
    queryKey: ['myVouchJobIds'],
    queryFn: async () => {
      const { data } = await api.get('/vouches/user/' + user?.id)
      return (data as Vouch[]).map(v => v.job_id)
    },
    enabled: !!user?.id,
  })
  const vouchedJobIds = new Set(myVouchJobIds || [])

  const { data: myRatedJobIds } = useQuery<string[]>({
    queryKey: ['myRatedJobIds'],
    queryFn: async () => {
      const { data } = await api.get('/ratings/mine')
      return data
    },
    enabled: !!user?.id,
  })
  const ratedJobIds = new Set(myRatedJobIds || [])

  // Fetch all my jobs
  const { data: allJobs, isLoading } = useQuery<Job[]>({
    queryKey: ['myActivity'],
    queryFn: async () => {
      const [c, p] = await Promise.all([
        api.get('/jobs/', { params: { my: 'client' } }),
        api.get('/jobs/', { params: { my: 'provider' } }),
      ])
      return [...c.data, ...p.data]
    },
  })

  // Fetch my applications
  const { data: myActivityFull, isLoading: activityLoading } = useQuery({
    queryKey: ['myFullActivity'],
    queryFn: async () => {
      const { data } = await api.get('/users/me/activity')
      return data
    },
    enabled: !!user?.id,
  })

  // Categorize and filter jobs
  const filterJobs = (jobs: Job[] | undefined) => {
    if (!jobs) return []
    return jobs.filter((j) => {
      const matchesSearch = j.title.toLowerCase().includes(searchQuery.toLowerCase())
      const matchesStatus = statusFilter === 'all' || j.status === statusFilter
      return matchesSearch && matchesStatus
    })
  }

  const safeJobs = Array.isArray(allJobs) ? allJobs : []
  const clientingJobs = filterJobs(safeJobs.filter((j) => j.client_id === user?.id && !['completed', 'cancelled'].includes(j.status)))
  const providingJobs = filterJobs(safeJobs.filter((j) => j.provider_id === user?.id && !['completed', 'cancelled'].includes(j.status)))
  const completedJobs = filterJobs(safeJobs.filter((j) => j.status === 'completed'))
  const cancelledJobs = filterJobs(safeJobs.filter((j) => j.status === 'cancelled'))

  // Deduplicated job set (the client + provider lists can overlap) + stats.
  const uniqueJobs = useMemo(() => [...new Map(safeJobs.map(j => [j.id, j])).values()], [safeJobs])
  const activeJobsCount = uniqueJobs.filter(j => !['completed', 'cancelled'].includes(j.status)).length
  const escrowTotal = uniqueJobs
    .filter(j => ['funded', 'in_progress'].includes(j.status))
    .reduce((sum, j) => sum + parseFloat((j.price as string) || '0'), 0)

  // Story feed: one entry per event, newest first. Built from the state
  // transitions of every job you touched plus your applications.
  const feedEvents = useMemo<FeedEvent[]>(() => {
    const events: FeedEvent[] = []
    const byId = new Map<string, Job>(uniqueJobs.map(j => [j.id, j]))
    const ts = (s?: string | null) => (s ? new Date(s) : null)

    for (const j of uniqueJobs) {
      const iAmClient = j.client_id === user?.id
      const iAmProvider = j.provider_id === user?.id
      const created = ts(j.created_at) ?? new Date()
      const updated = ts(j.updated_at) ?? created

      if (j.status === 'cancelled') {
        events.push({ id: `${j.id}-cancelled`, at: updated, type: 'cancelled', job: j, jobTitle: j.title, text: `“${j.title}” was cancelled`, price: j.price as string })
        continue
      }
      if (iAmClient) {
        events.push({ id: `${j.id}-posted`, at: created, type: 'posted', job: j, jobTitle: j.title, text: `You posted “${j.title}”`, price: j.price as string })
      }
      if (j.provider_id && ['assigned', 'funded', 'in_progress', 'completed'].includes(j.status)) {
        if (iAmClient) {
          events.push({ id: `${j.id}-hired`, at: updated, type: 'hired', job: j, jobTitle: j.title, counterpartId: j.provider_id, text: `You hired a provider for “${j.title}”`, price: j.price as string })
        } else if (iAmProvider) {
          events.push({ id: `${j.id}-assigned`, at: updated, type: 'assigned', job: j, jobTitle: j.title, counterpartId: j.client_id, text: `You were hired for “${j.title}”`, price: j.price as string })
        }
      }
      if (j.escrow_address && ['funded', 'in_progress'].includes(j.status)) {
        events.push({ id: `${j.id}-funded`, at: updated, type: 'funded', job: j, jobTitle: j.title, text: `Escrow funded for “${j.title}”`, price: j.price as string })
      }
      if (j.work_submitted_at) {
        events.push({
          id: `${j.id}-submitted`, at: ts(j.work_submitted_at) ?? updated, type: 'submitted', job: j, jobTitle: j.title,
          counterpartId: iAmClient ? (j.provider_id ?? undefined) : undefined,
          text: iAmClient ? `Work was submitted for “${j.title}”` : `You submitted work for “${j.title}”`,
          price: j.price as string,
        })
      }
      if (j.status === 'completed') {
        events.push({
          id: `${j.id}-completed`, at: updated, type: 'completed', job: j, jobTitle: j.title,
          counterpartId: iAmClient ? (j.provider_id ?? undefined) : j.client_id,
          text: iAmClient ? `You completed “${j.title}”` : `“${j.title}” was completed`,
          price: j.price as string,
        })
      }
    }

    for (const app of (myActivityFull?.applications ?? [])) {
      events.push({
        id: `app-${app.id}`,
        at: new Date(app.created_at),
        type: 'applied',
        job: byId.get(app.job_id) ?? null,
        jobTitle: app.job_title,
        text: `You applied to “${app.job_title}”`,
        price: app.proposed_price ?? undefined,
      })
    }

    events.sort((a, b) => b.at.getTime() - a.at.getTime())
    return events.slice(0, 60)
  }, [uniqueJobs, myActivityFull, user?.id])

  // Contract room messages
  const { data: contractMessages, refetch: refetchMessages } = useQuery<Message[]>({
    queryKey: ['messages', contractRoomJob?.id],
    queryFn: async () => {
      if (!contractRoomJob?.id) return []
      const { data } = await api.get(`/messages/job/${contractRoomJob.id}`)
      return data
    },
    enabled: !!contractRoomJob?.id && contractRoomOpen,
    refetchInterval: 5000,
  })

  // Contract room amendments
  const { data: contractAmendments, refetch: refetchAmendments } = useQuery<ScopeAmendment[]>({
    queryKey: ['amendments', contractRoomJob?.id],
    queryFn: async () => {
      if (!contractRoomJob?.id) return []
      const { data } = await api.get(`/amendments/job/${contractRoomJob.id}`)
      return data
    },
    enabled: !!contractRoomJob?.id && contractRoomOpen,
    refetchInterval: 5000,
  })

  // Mutations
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
    onSuccess: (res) => {
      if (isKora && res && 'koraCheckout' in res && res.koraCheckout) {
        setKoraCheckout({ checkout: res.koraCheckout, title: contractRoomJob?.title })
        return
      }
      if (res && 'checkout' in res && res.checkout) {
        toast.success('Opening PayPal to approve your payment…')
        redirectToPayPal(res.checkout)
        return
      }
      queryClient.invalidateQueries({ queryKey: ['myActivity'] })
      toast.success(isSolana ? 'Escrow funded on Solana!' : 'Escrow funded!')
    },
    onError: (err: any) => toast.error(extractError(err, 'Funding failed')),
  })

  const releaseMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await api.post(`/jobs/${jobId}/release`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['myActivity'] })
      toast.success('Payment released!')
    },
    onError: (err: any) => toast.error(extractError(err, 'Release failed')),
  })

  const completeMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await api.post(`/jobs/${jobId}/complete`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['myActivity'] })
      toast.success('Job marked as completed!')
    },
    onError: (err: any) => toast.error(extractError(err, 'Could not complete job')),
  })

  const submitWorkMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await api.post(`/jobs/${jobId}/submit-work`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['myActivity'] })
      toast.success('Work submitted — the client has been notified.')
    },
    onError: (err: any) => toast.error(extractError(err, 'Submit failed')),
  })

  const vouchMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await api.post('/vouches/', { job_id: jobId })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['myActivity'] })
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
        queryClient.invalidateQueries({ queryKey: ['myActivity'] })
        queryClient.invalidateQueries({ queryKey: ['myVouchJobIds'] })
        toast.success('cNFT minted on Solana!', { id: 'cnft-minted' })
      }, 5000)
    },
    onError: (err: any) => toast.error(extractError(err, 'Vouch failed')),
  })

  const sendMessageMutation = useMutation({
    mutationFn: async ({
      jobId,
      content,
    }: {
      jobId: string
      content: string
    }) => {
      await api.post('/messages/', { job_id: jobId, content })
    },
    onSuccess: () => {
      refetchMessages()
      setMessageText('')
    },
    onError: (err: any) => toast.error(extractError(err, 'Message failed')),
  })

  const scopeAmendMutation = useMutation({
    mutationFn: async () => {
      if (!contractRoomJob?.id || !amendReason || !amendNewPrice) return
      let imageUrl: string | undefined
      if (amendImage) {
        imageUrl = await uploadFile(amendImage)
      }
      await api.post(`/amendments/${contractRoomJob.id}`, {
        job_id: contractRoomJob.id,
        proposed_by: user?.id === contractRoomJob?.provider_id ? 'provider' : 'client',
        reason: amendReason,
        new_total_price: amendNewPrice,
        additional_cost: '0',
        image_url: imageUrl,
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
    onError: (err: any) =>
      toast.error(extractError(err, 'Amendment failed')),
  })

  const cancelMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await api.post(`/jobs/${jobId}/cancel`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['myActivity'] })
      toast.success('Job cancelled.')
    },
    onError: (err: any) => toast.error(extractError(err, 'Cancel failed')),
  })

  const acceptAmendMutation = useMutation({
    mutationFn: async ({ id, accept }: { id: string; accept: boolean }) => {
      await api.post(`/amendments/${id}/accept`, { accept })
    },
    onSuccess: (_, variables) => {
      toast.success(variables.accept ? 'Amendment accepted!' : 'Amendment rejected!')
      queryClient.invalidateQueries({ queryKey: ['myActivity'] })
      refetchAmendments()
      setContractRoomOpen(false)
    },
    onError: (err: any) => toast.error(extractError(err, 'Action failed')),
  })

  const ratingMutation = useMutation({
    mutationFn: async ({ jobId, score, comment }: { jobId: string; score: number; comment: string }) => {
      await api.post('/ratings/', { job_id: jobId, score, comment: comment || undefined })
    },
    onSuccess: () => {
      toast.success('Rating submitted — thank you!')
      setRatingJobId(null)
      setRatingComment('')
      setRatingScore(5)
      queryClient.invalidateQueries({ queryKey: ['myActivity'] })
      queryClient.invalidateQueries({ queryKey: ['myRatedJobIds'] })
    },
    onError: (err: any) => toast.error(extractError(err, 'Rating failed')),
  })

  const raiseDisputeMutation = useMutation({
    mutationFn: async ({ jobId, reason }: { jobId: string; reason: string }) => {
      await api.post('/disputes/', { job_id: jobId, reason })
    },
    onSuccess: () => {
      toast.success('Dispute raised — a jury will be selected to review it.')
      queryClient.invalidateQueries({ queryKey: ['myActivity'] })
      setContractRoomOpen(false)
    },
    onError: (err: any) => toast.error(extractError(err, 'Failed to raise dispute')),
  })

  const openContractRoom = (job: Job) => {
    setContractRoomJob(job)
    setContractRoomOpen(true)
    setShowScopeAmend(false)
  }

  const handleSendMessage = () => {
    if (!messageText.trim() || !contractRoomJob?.id) return
    sendMessageMutation.mutate({
      jobId: contractRoomJob.id,
      content: messageText,
    })
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">My Activity</h1>
          <p className="text-gray-500 dark:text-muted-foreground">
            Track your jobs, escrow, and reputation
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-center gap-2 w-full md:w-auto mt-2 md:mt-0">
          <Input 
            placeholder="Search by title..." 
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full sm:w-64 bg-background"
          />
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-full sm:w-[140px] bg-background">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="open">Open</SelectItem>
              <SelectItem value="assigned">Assigned</SelectItem>
              <SelectItem value="funded">Funded</SelectItem>
              <SelectItem value="in_progress">In Progress</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Two figures worth a glance; the rest stay one tap away. */}
      <div className="rounded-2xl border border-gray-100 dark:border-border bg-white dark:bg-card p-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-6 sm:gap-10">
            <div>
              <p className="text-2xl font-bold leading-none">{activeJobsCount}</p>
              <p className="text-xs text-gray-500 dark:text-muted-foreground mt-1">Active jobs</p>
            </div>
            <div>
              <p className="text-2xl font-bold leading-none">
                {escrowTotal ? `₦${escrowTotal.toLocaleString()}` : '—'}
              </p>
              <p className="text-xs text-gray-500 dark:text-muted-foreground mt-1">In escrow</p>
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
              <CheckCircle className="w-4 h-4 text-gray-400" />
              <span className="text-lg font-bold leading-none">{completedJobs.length}</span>
              <span className="text-xs text-gray-500 dark:text-muted-foreground">Completed</span>
            </div>
            <div className="flex items-center gap-2">
              <Send className="w-4 h-4 text-gray-400" />
              <span className="text-lg font-bold leading-none">{myActivityFull?.applications?.length || 0}</span>
              <span className="text-xs text-gray-500 dark:text-muted-foreground">Applications sent</span>
            </div>
          </div>
        )}
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as typeof activeTab)}
        className="w-full"
      >
        <div className="w-full overflow-x-auto pb-2 -mb-2 no-scrollbar">
          <TabsList className="inline-flex w-full sm:w-auto justify-start">
            <TabsTrigger value="feed" className="whitespace-nowrap shrink-0">
              <Sparkles className="w-3.5 h-3.5 mr-1.5" /> Feed
            </TabsTrigger>
            <TabsTrigger value="clienting" className="whitespace-nowrap shrink-0">
              I'm hiring ({clientingJobs.length})
            </TabsTrigger>
            <TabsTrigger value="providing" className="whitespace-nowrap shrink-0">
              I'm working ({providingJobs.length})
            </TabsTrigger>
            <TabsTrigger value="applications" className="whitespace-nowrap shrink-0">
              Applied ({myActivityFull?.applications?.length || 0})
            </TabsTrigger>
            <TabsTrigger value="completed" className="whitespace-nowrap shrink-0">
              Completed ({completedJobs.length})
            </TabsTrigger>
            <TabsTrigger value="cancelled" className="whitespace-nowrap shrink-0">
              Cancelled ({cancelledJobs.length})
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="feed" className="mt-4">
          {isLoading ? (
            <Skeleton className="h-20 w-full" />
          ) : !feedEvents.length ? (
            <EmptyState
              icon={<Sparkles className="w-8 h-8" />}
              title="Nothing here yet"
              description="Your journey will show up here as a story — every job you post, apply to, fund, and complete, in order."
              actionLabel="Browse Jobs"
              actionHref="/dashboard/jobs"
            />
          ) : (
            <div className="bg-card border border-border rounded-2xl p-5 shadow-sm">
              {feedEvents.map((ev, i) => (
                <FeedEventRow key={ev.id} event={ev} isLast={i === feedEvents.length - 1} />
              ))}
            </div>
          )}
        </TabsContent>

        {(['clienting', 'providing', 'completed', 'cancelled'] as const).map((tab) => (
          <TabsContent key={tab} value={tab} className="mt-4">
            {isLoading ? (
              <Skeleton className="h-20 w-full" />
            ) : (
              (tab === 'clienting'
                ? clientingJobs
                : tab === 'providing'
                ? providingJobs
                : tab === 'completed' 
                ? completedJobs 
                : cancelledJobs
              ).length === 0 ? (
                <EmptyState
                  icon={<Briefcase className="w-8 h-8" />}
                  title={tab === 'clienting' ? "No requests yet" : tab === 'providing' ? "No active jobs" : "No jobs"}
                  description={tab === 'clienting' 
                    ? "You haven't requested any services yet. Go find someone to help you!" 
                    : tab === 'providing'
                    ? "You aren't providing any services right now. Apply for a job!"
                    : "There are no jobs matching this status."}
                  actionLabel={tab === 'clienting' ? "Browse Services" : tab === 'providing' ? "Browse Jobs" : undefined}
                  actionHref={tab === 'clienting' ? "/dashboard/services" : tab === 'providing' ? "/dashboard/jobs" : undefined}
                />
              ) : (
                <motion.div 
                  className="space-y-3"
                  initial="hidden"
                  animate="visible"
                  variants={{
                    hidden: { opacity: 0 },
                    visible: { opacity: 1, transition: { staggerChildren: 0.05 } }
                  }}
                >
                  {(tab === 'clienting'
                    ? clientingJobs
                    : tab === 'providing'
                    ? providingJobs
                    : tab === 'completed'
                    ? completedJobs
                    : cancelledJobs
                  ).map((job) => (
                    <motion.div key={job.id} variants={{ hidden: { opacity: 0, x: -20 }, visible: { opacity: 1, x: 0 } }}>
                      <ActivityJobCard
                        key={job.id}
                      job={job}
                      tab={tab}
                      onOpenContractRoom={openContractRoom}
                      onFund={setConfirmAction}
                      onSubmitWork={setConfirmAction}
                      onAccept={setConfirmAction}
                      onCancel={setConfirmAction}
                      onVouch={(id: string) => vouchMutation.mutate(id)}
                      onLightbox={setLightboxSrc}
                      onDispute={(id: string) => { setDisputeJobId(id); setContractRoomOpen(false) }}
                      onRate={(id: string) => setRatingJobId(id)}
                      fundPending={fundMutation.isPending}
                      submitPending={submitWorkMutation.isPending}
                      acceptPending={releaseMutation.isPending}
                      onComplete={(id: string) => completeMutation.mutate(id)}
                      completePending={completeMutation.isPending}
                      isNoneRail={isNone}
                      vouchPending={vouchMutation.isPending}
                      vouched={vouchedJobIds.has(job.id)}
                      rated={ratedJobIds.has(job.id)}
                    />
                    </motion.div>
                  ))}
                </motion.div>
              )
            )}
          </TabsContent>
        ))}

        <TabsContent value="applications" className="mt-4">
          {activityLoading ? (
            <Skeleton className="h-20 w-full" />
          ) : !myActivityFull?.applications?.length ? (
            <EmptyState
              icon={<Briefcase className="w-8 h-8" />}
              title="No applications yet"
              description="You haven't applied to any jobs yet."
              actionLabel="Browse Jobs"
              actionHref="/dashboard/jobs"
            />
          ) : (
            <motion.div 
              className="space-y-3"
              initial="hidden"
              animate="visible"
              variants={{
                hidden: { opacity: 0 },
                visible: { opacity: 1, transition: { staggerChildren: 0.05 } }
              }}
            >
              {myActivityFull.applications.map((app: any) => (
                <motion.div key={app.id} variants={{ hidden: { opacity: 0, x: -20 }, visible: { opacity: 1, x: 0 } }} className="bg-white dark:bg-card border border-gray-200 dark:border-border rounded-xl p-4 shadow-sm">
                  <div className="flex justify-between items-start">
                    <h3 className="font-semibold text-lg">{app.job_title}</h3>
                    <Badge variant="outline">Applied</Badge>
                  </div>
                  <p className="text-sm text-gray-500 dark:text-muted-foreground mt-2 whitespace-pre-wrap">{app.message}</p>
                  <div className="flex items-center gap-4 mt-3 pt-3 border-t border-gray-100 dark:border-border">
                    {app.proposed_price && <span className="text-sm font-medium">Proposed: ₦{parseFloat(app.proposed_price).toLocaleString()}</span>}
                    {app.portfolio_url && (
                      <a href={app.portfolio_url} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center">
                        <ExternalLink className="w-3 h-3 mr-1" /> Portfolio
                      </a>
                    )}
                    <span className="text-xs text-gray-400 ml-auto">{new Date(app.created_at).toLocaleDateString()}</span>
                  </div>
                </motion.div>
              ))}
            </motion.div>
          )}
        </TabsContent>
      </Tabs>

      {/* Contract Room Dialog */}
      {contractRoomJob && (
        <Dialog
          open={contractRoomOpen}
          onOpenChange={setContractRoomOpen}
        >
          <DialogContent className="sm:max-w-lg bg-background text-foreground max-h-[80vh] flex flex-col">
            <DialogHeader>
              <DialogTitle>
                {contractRoomJob.title} — Contract Room
              </DialogTitle>
            </DialogHeader>

            {/* Job info */}
            <div className="bg-gray-50 dark:bg-background rounded-lg p-3 text-sm space-y-1">
              <p>Status: {statusBadge(contractRoomJob.status)}</p>
              <p>
                Price: ₦
                {parseFloat(
                  contractRoomJob.price as string
                ).toLocaleString()}
              </p>
              {contractRoomJob.escrow_address && !contractRoomJob.escrow_address.startsWith('paypal:') && (
                <p className="text-xs text-green-600 dark:text-green-400">
                  Escrow: {contractRoomJob.escrow_address.slice(0, 8)}...
                </p>
              )}
              <PaymentTimeline jobId={contractRoomJob.id} />
              {contractRoomJob.image_url && (
                <img
                  src={contractRoomJob.image_url}
                  className="rounded-lg w-20 h-20 object-cover mt-2 cursor-pointer"
                  onClick={() => setLightboxSrc(contractRoomJob.image_url!)}
                />
              )}
            </div>

            {/* Pending Amendments */}
            {contractAmendments?.filter(a => a.is_accepted === null).map((amend) => (
              <div key={amend.id} className="bg-yellow-50 dark:bg-yellow-950/40 border border-yellow-200 dark:border-yellow-800 rounded-lg p-3 text-sm space-y-2 mt-2">
                <p className="font-bold text-yellow-800 dark:text-yellow-400">Scope Amendment Proposed</p>
                <p><strong>Reason:</strong> {amend.reason}</p>
                <p><strong>New Price:</strong> ₦{parseFloat(amend.new_total_price as string).toLocaleString()}</p>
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
              {contractMessages?.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${
                    msg.sender_id === user?.id
                      ? 'justify-end'
                      : 'justify-start'
                  }`}
                >
                  <div
                    className={`max-w-[75%] rounded-lg p-3 ${
                      msg.sender_id === user?.id
                        ? 'bg-black text-white'
                        : 'bg-gray-100 dark:bg-muted text-black dark:text-foreground'
                    }`}
                  >
                    <ChatMessageContent
                      content={msg.content}
                      imageUrl={(msg as any).image_url}
                      onImageClick={setLightboxSrc}
                    />
                    <span className="text-xs opacity-70">
                      {new Date(msg.created_at).toLocaleTimeString()}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Message input or amendment form */}
            {!showScopeAmend ? (
              <div className="border-t pt-2 flex flex-col gap-2">
                <div className="flex gap-2 items-center">
                  <label className="cursor-pointer">
                    <ImagePlus className="w-5 h-5 text-gray-500 dark:text-muted-foreground hover:text-black dark:hover:text-foreground" />
                    <input
                      type="file"
                      accept="image/*, .heic, .heif, .webp"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0]
                        if (file && contractRoomJob?.id) {
                          try {
                            const processed = await processImageFile(file)
                            const url = await uploadFile(processed)
                            await api.post('/messages/', {
                              job_id: contractRoomJob.id,
                              content: url,
                            })
                            refetchMessages()
                            toast.success('Image sent')
                          } catch {
                            // upload failed
                          }
                        }
                      }}
                    />
                  </label>
                  <Input
                    placeholder="Type a message..."
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
                  />
                  <Button
                    size="sm"
                    onClick={handleSendMessage}
                    disabled={!messageText.trim() || sendMessageMutation.isPending}
                    className="bg-black text-white"
                  >
                    {sendMessageMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setShowScopeAmend(true)}
                  >
                    <FileText className="w-4 h-4 mr-1" /> Amend
                  </Button>
                  {(contractRoomJob.status === 'funded' ||
                    contractRoomJob.status === 'in_progress') && (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => setConfirmAction({ type: 'dispute', jobId: contractRoomJob.id, title: contractRoomJob.title })}
                      disabled={raiseDisputeMutation.isPending}
                    >
                      <Shield className="w-4 h-4 mr-1" /> Dispute
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <div className="border-t pt-2 space-y-2">
                <Textarea
                  placeholder="Reason for amendment..."
                  value={amendReason}
                  onChange={(e) => setAmendReason(e.target.value)}
                />
                <PriceInput placeholder="New total price" value={amendNewPrice} onChange={setAmendNewPrice} />
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    onClick={() =>
                      document
                        .getElementById('activityAmendImage')
                        ?.click()
                    }
                  >
                    <ImagePlus className="w-4 h-4 mr-1" /> Attach
                    Image
                  </Button>
                  <input
                    id="activityAmendImage"
                    type="file"
                    accept="image/*, .heic, .heif, .webp"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0]
                      if (file) {
                        const processed = await processImageFile(file)
                        setAmendImage(processed)
                        setAmendImagePreview(URL.createObjectURL(processed))
                      }
                    }}
                  />
                  {amendImagePreview && (
                    <img
                      src={amendImagePreview}
                      className="w-12 h-12 rounded-lg object-cover"
                    />
                  )}
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() => scopeAmendMutation.mutate()}
                    disabled={!amendReason || !amendNewPrice}
                    className="bg-black text-white"
                  >
                    Submit Amendment
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setShowScopeAmend(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>
      )}

      <ConfirmDialog
        open={confirmAction !== null}
        onOpenChange={() => setConfirmAction(null)}
        title={
          confirmAction?.type === 'fund' ? 'Fund Escrow' :
          confirmAction?.type === 'release' ? 'Release Payment' :
          confirmAction?.type === 'submit' ? 'Submit Work' :
          confirmAction?.type === 'dispute' ? 'Raise Dispute' :
          confirmAction?.type === 'cancel' ? 'Cancel Job' : ''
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
            : confirmAction?.type === 'submit'
            ? `Submit work for "${confirmAction?.title}"? The client will be notified and auto-release will start.`
            : confirmAction?.type === 'dispute'
            ? `Raise a dispute for "${confirmAction?.title}"? A reason will be requested next.`
            : confirmAction?.type === 'cancel'
            ? `Are you sure you want to cancel "${confirmAction?.title}"? This action cannot be undone.`
            : ''
        }
        onConfirm={() => {
          if (!confirmAction) return
          const { type, jobId } = confirmAction
          if (type === 'fund') fundMutation.mutate(jobId)
          else if (type === 'release') releaseMutation.mutate(jobId)
          else if (type === 'submit') submitWorkMutation.mutate(jobId)
          else if (type === 'cancel') cancelMutation.mutate(jobId)
          else if (type === 'dispute') {
            setDisputeJobId(jobId)
            setDisputeReason('')
            setConfirmAction(null)
            setTimeout(() => document.getElementById('dispute-reason-dialog')?.focus(), 100)
          }
          if (type !== 'dispute') setConfirmAction(null)
        }}
        confirmLabel="Proceed"
        cancelLabel="Cancel"
        loading={
          confirmAction?.type === 'fund' ? fundMutation.isPending :
          confirmAction?.type === 'release' ? releaseMutation.isPending :
          confirmAction?.type === 'submit' ? submitWorkMutation.isPending :
          confirmAction?.type === 'cancel' ? cancelMutation.isPending :
          false
        }
      />
      {lightboxSrc && <ImageViewer open={!!lightboxSrc} onClose={() => setLightboxSrc(null)} src={lightboxSrc} />}

        {/* Rating Dialog */}
      <Dialog open={ratingJobId !== null} onOpenChange={() => setRatingJobId(null)}>
        <DialogContent className="sm:max-w-md bg-background text-foreground">
          <DialogHeader><DialogTitle>Rate your experience</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div className="flex justify-center gap-2">
              {[1,2,3,4,5].map(n => (
                <button key={n} onClick={() => setRatingScore(n)} aria-label={`${n} star${n > 1 ? 's' : ''}`}
                  className={`transition-transform hover:scale-110 ${n <= ratingScore ? 'text-amber-400' : 'text-gray-200'}`}>
                  <Star className="w-7 h-7" fill="currentColor" />
                </button>
              ))}
            </div>
            <p className="text-center text-sm text-gray-500 dark:text-muted-foreground">
              {ratingScore === 5 ? 'Excellent' : ratingScore === 4 ? 'Good' : ratingScore === 3 ? 'Average' : ratingScore === 2 ? 'Poor' : 'Terrible'}
            </p>
            <textarea
              placeholder="Leave a comment (optional)..."
              value={ratingComment}
              onChange={e => setRatingComment(e.target.value)}
              rows={3}
              className="w-full rounded-md border border-gray-200 dark:border-border px-3 py-2 text-sm resize-none focus:outline-none"
            />
            <div className="flex gap-2 justify-end">
              <Button variant="outline" onClick={() => setRatingJobId(null)}>Cancel</Button>
              <Button
                className="bg-black text-white"
                disabled={ratingMutation.isPending}
                onClick={() => ratingJobId && ratingMutation.mutate({ jobId: ratingJobId, score: ratingScore, comment: ratingComment })}
              >
                {ratingMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : null}
                Submit Rating
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Dispute Reason Dialog */}
      <Dialog open={disputeJobId !== null} onOpenChange={() => setDisputeJobId(null)}>
        <DialogContent className="sm:max-w-md bg-background text-foreground">
          <DialogHeader>
            <DialogTitle>Describe the problem</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <Textarea
              id="dispute-reason-dialog"
              placeholder="Briefly describe the problem you want the jury to review..."
              value={disputeReason}
              onChange={(e) => setDisputeReason(e.target.value)}
              rows={4}
            />
            <div className="flex gap-2 justify-end">
              <Button variant="outline" onClick={() => setDisputeJobId(null)} className="border-gray-200 dark:border-border">
                Cancel
              </Button>
              <Button
                onClick={() => {
                  if (!disputeReason.trim() || !disputeJobId) return
                  raiseDisputeMutation.mutate({ jobId: disputeJobId, reason: disputeReason })
                  setDisputeJobId(null)
                  setDisputeReason('')
                }}
                disabled={!disputeReason.trim() || raiseDisputeMutation.isPending}
                className="bg-black text-white"
              >
                Submit Dispute
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      {isKora && (
        <KoraCheckoutModal
          checkout={koraCheckout?.checkout ?? null}
          jobTitle={koraCheckout?.title}
          onClose={() => setKoraCheckout(null)}
          onFunded={() => queryClient.invalidateQueries({ queryKey: ['myActivity'] })}
        />
      )}
    </div>
  )
}