import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import api, { extractError } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
// import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuthStore } from '@/store/authStore'
import { Clock, Coins, RefreshCw, Trash2 } from 'lucide-react'
import { FundWalletButton } from '@/components/FundWalletButton'
import { WalletTransferModal } from '@/components/WalletTransferModal'
import { PayoutAccountCard } from '@/components/PayoutAccountCard'
import { useRail } from '@/lib/config'
import { vouchProof, VOUCH_TONE_CLASS } from '@/lib/vouch'
import { Turnstile } from '@marsidev/react-turnstile'
import { CurrencySelect } from '@/components/CurrencySelect'
import { fmtPrice, useCurrencyStore } from '@/store/currencyStore'
import { symbolFor } from '@/lib/currency'
import { ConfirmDialog } from '@/components/ConfirmDialog'

import { Link } from 'react-router-dom'
import {
  Mail, Phone, Key, Copy, Star, Calendar, MapPin, Shield, Camera, Edit3, CheckCircle, XCircle, Eye, EyeOff, ChevronDown, Share2, ExternalLink, Send
} from 'lucide-react'
import type { components } from '@/types/api'
import { processImageFile } from '@/lib/imageUtils'

type Vouch = components['schemas']['VouchOut']
type Job = components['schemas']['JobOut']
type Service = components['schemas']['ServiceOut']

// Cloudinary upload helper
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
  if (!res.ok) throw new Error(data.error?.message || 'Upload failed')
  return data.secure_url
}

export default function ProfilePage() {
  const { user, fetchUser, logout } = useAuthStore()
  const queryClient = useQueryClient()
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false)
  const deleteAccountMutation = useMutation({
    mutationFn: async () => {
      await api.delete('/users/me')
    },
    onSuccess: async () => {
      toast.success('Your account and data have been deleted. Goodbye!')
      setConfirmDeleteAccount(false)
      await logout()
      window.location.href = '/'
    },
    onError: (err: any) => toast.error(extractError(err, 'Could not delete account')),
  })
  // Progressive disclosure: two headline figures, the rest on tap.
  const [showAllStats, setShowAllStats] = useState(false)
  const [editing, setEditing] = useState(false)
  const [displayName, setDisplayName] = useState(user?.display_name || '')
  const [username, setUsername] = useState(user?.username || '')
  const [phoneNumber, setPhoneNumber] = useState(user?.phone_number || '')
  const [bio, setBio] = useState((user as any)?.bio || '')
  const [skillsInput, setSkillsInput] = useState('')
  const [skills, setSkills] = useState<string[]>((user as any)?.skills || [])
  const [profileImageFile, setProfileImageFile] = useState<File | null>(null)
  const [profileImagePreview, setProfileImagePreview] = useState<string | null>(null)

  const portfolioSlug =
    user?.username ||
    (user?.display_name
      ? user.display_name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
      : '') ||
    user?.id ||
    ''

  // Fetch all relevant data
  const { data: vouchesReceived, isLoading: vouchesLoading } = useQuery<Vouch[]>({
    queryKey: ['vouches', user?.id],
    queryFn: async () => {
      if (!user?.id) return []
      const { data } = await api.get(`/vouches/user/${user.id}`)
      return data
    },
    enabled: !!user?.id,
  })

  const { data: myJobs } = useQuery<Job[]>({
    queryKey: ['myJobsForProfile'],
    queryFn: async () => {
      const [c, p] = await Promise.all([
        api.get('/jobs/', { params: { my: 'client' } }),
        api.get('/jobs/', { params: { my: 'provider' } }),
      ])
      return [...c.data, ...p.data]
    },
  })

  const { data: myServices} = useQuery<Service[]>({
    queryKey: ['myServices'],
    queryFn: async () => {
      const { data } = await api.get('/services/')
      return data
    },
  })

  // Which payment rail is live: wallet/USDC UI only exists on the Solana rail.
  const { isSolana, isPayPal, isNone, isKora } = useRail()

  const { data: walletInfo } = useQuery<{ wallet_public_key: string }>({
    queryKey: ['wallet'],
    queryFn: async () => {
      const { data } = await api.get('/users/me/wallet')
      return data
    },
    enabled: isSolana,
  })

  // Live USDC balance — polled every 10 seconds
  const { data: walletBalance, isLoading: balanceLoading } = useQuery<{ sol: number; usdc: string }>({
    queryKey: ['wallet-balance'],
    queryFn: async () => {
      const { data } = await api.get('/users/me/balance')
      return data
    },
    refetchInterval: 10000,
    staleTime: 8000,
    enabled: isSolana,
  })

  // NGN/USD exchange rate for balance display
  const { data: rateData } = useQuery<{ ngn_per_usd: number }>({
    queryKey: ['exchange-rate'],
    queryFn: async () => {
      const { data } = await api.get('/jobs/exchange-rate')
      return data
    },
    staleTime: 60000,
  })

  const [showUSDC, setShowUSDC] = useState(false)
  const [showWalletAddress, setShowWalletAddress] = useState(false)
  const [showTransferModal, setShowTransferModal] = useState(false)

  const usdcFloat = parseFloat(walletBalance?.usdc ?? '0')
  const ngnRate = rateData?.ngn_per_usd ?? null
  const displayCode = useCurrencyStore((s) => s.code)
  const displayRates = useCurrencyStore((s) => s.rates)

  // NGN value of the USDC balance. The backend rate is primary; while it's
  // loading, derive NGN from the cached USD rate (USDC is pegged 1:1 to USD) so
  // the wallet still converts without a page reload.
  const ngnBalance =
    ngnRate != null
      ? usdcFloat * ngnRate
      : displayRates?.USD && displayRates.USD > 0
        ? usdcFloat / displayRates.USD
        : null

  // Currency the balance is rendered in: the chosen display currency once a rate
  // is available for it, otherwise Naira — never guess a number.
  const fiatCode = displayCode !== 'NGN' && displayRates?.[displayCode] != null ? displayCode : 'NGN'
  const fiatValue =
    fiatCode === 'NGN'
      ? ngnBalance
      : ngnBalance != null
        ? ngnBalance * (displayRates?.[fiatCode] as number)
        : null

  const completedJobs = myJobs?.filter(j => j.status === 'completed') || []
  const pendingJobs = myJobs?.filter(j => !['completed', 'cancelled'].includes(j.status)) || []

  // Update profile mutation
  const updateMutation = useMutation({
    mutationFn: async (data: {
      display_name?: string
      username?: string
      phone_number?: string
      profile_image_url?: string
      bio?: string
      skills?: string[]
    }) => {
      await api.patch('/users/me', data)
    },
    onSuccess: async () => {
      await fetchUser()
      queryClient.invalidateQueries({ queryKey: ['auth'] })
      toast.success('Profile updated')
      setEditing(false)
    },
    onError: (err: any) => toast.error(extractError(err, 'Update failed')),
  })

  const handleUpdateProfile = async () => {
    let imageUrl: string | undefined
    if (profileImageFile) {
      try {
        imageUrl = await uploadFile(profileImageFile)
      } catch {
        toast.error('Image upload failed')
        return
      }
    }
    updateMutation.mutate({
      display_name: displayName,
      username: username.trim().replace(/^@/, '') || undefined,
      phone_number: phoneNumber,
      profile_image_url: imageUrl,
      bio: bio || undefined,
      skills: skills.length > 0 ? skills : undefined,
    })
  }

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text)
    toast.success('Copied!')
  }

  // Load Google Identity if available
  return (
    <div className="space-y-8 animate-in fade-in duration-500 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Profile</h1>
          <p className="text-gray-500 dark:text-muted-foreground">Your public identity and on‑chain reputation</p>
        </div>
        {user?.id && (
          <div className="flex items-center gap-2">
            <Link
              to={`/profile/${encodeURIComponent(portfolioSlug)}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 dark:border-border bg-white dark:bg-muted text-gray-800 dark:text-foreground hover:bg-gray-100 dark:hover:bg-secondary transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              View Public Portfolio
            </Link>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const portfolioUrl = `${window.location.origin}/profile/${encodeURIComponent(portfolioSlug)}`
                if (navigator.clipboard) {
                  navigator.clipboard.writeText(portfolioUrl)
                  toast.success('Public portfolio link copied to clipboard!')
                }
              }}
              className="text-xs h-8 border-gray-200 dark:border-border"
            >
              <Share2 className="w-3.5 h-3.5 mr-1.5" />
              Copy Share Link
            </Button>
          </div>
        )}
      </div>

      {/* Basic Info Card with Edit */}
      <Card>
        <CardHeader>
          <CardTitle className="text-xl flex items-center gap-2">
            <Edit3 className="w-5 h-5" /> Personal Info
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex flex-col md:flex-row gap-6 items-start">
            {/* Avatar section */}
            <div className="relative">
              <Avatar className="h-24 w-24">
                <AvatarImage src={profileImagePreview || user?.profile_image_url || undefined} />
                <AvatarFallback className="text-2xl bg-black text-white">
                  {displayName?.[0]?.toUpperCase() || '?'}
                </AvatarFallback>
              </Avatar>
              {editing && (
                <label className="absolute bottom-0 right-0 bg-black text-white p-1 rounded-full cursor-pointer">
                  <Camera className="w-4 h-4" />
                  <input
                    type="file"
                    accept="image/*, .heic, .heif, .webp"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0]
                      if (file) {
                        const processed = await processImageFile(file)
                        setProfileImageFile(processed)
                        setProfileImagePreview(URL.createObjectURL(processed))
                      }
                    }}
                  />
                </label>
              )}
            </div>

            {/* Fields */}
            <div className="flex-1 space-y-3 w-full">
              {editing ? (
                <>
                  <div>
                    <label className="text-xs text-gray-500 dark:text-muted-foreground mb-1 block">Display Name</label>
                    <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Display name" />
                  </div>
                  <div>
                    <label className="text-xs text-gray-500 dark:text-muted-foreground mb-1 block">Username (Portfolio handle)</label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">@</span>
                      <Input
                        value={username}
                        onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                        placeholder="yourname"
                        className="pl-7 font-mono text-sm"
                      />
                    </div>
                    <p className="text-[11px] text-gray-400 mt-1">
                      Public portfolio: {window.location.origin}/profile/{username ? username : (user?.username || 'handle')}
                    </p>
                  </div>
                  <div>
                    <label className="text-xs text-gray-500 dark:text-muted-foreground mb-1 block">Phone Number</label>
                    <Input value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} placeholder="Phone" />
                  </div>
                  <div>
                    <label className="text-xs text-gray-500 dark:text-muted-foreground mb-1 block">Bio</label>
                    <textarea
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                      placeholder="Write a short bio (max 500 chars)..."
                      maxLength={500}
                      rows={3}
                      className="w-full rounded-md border border-gray-200 dark:border-border bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-black dark:focus:ring-white resize-none"
                    />
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 dark:text-muted-foreground mb-1.5">Skills (press Enter to add)</p>
                    <div className="flex flex-wrap gap-1.5 mb-2">
                      {skills.map(s => (
                        <span key={s} className="inline-flex items-center gap-1 bg-gray-100 dark:bg-muted text-gray-700 dark:text-muted-foreground text-xs px-2.5 py-1 rounded-full">
                          {s}
                          <button onClick={() => setSkills(prev => prev.filter(x => x !== s))} className="text-gray-400 hover:text-red-500">×</button>
                        </span>
                      ))}
                    </div>
                    <Input
                      value={skillsInput}
                      onChange={(e) => setSkillsInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && skillsInput.trim()) {
                          e.preventDefault()
                          const tag = skillsInput.trim().toLowerCase()
                          if (!skills.includes(tag) && skills.length < 15) setSkills(prev => [...prev, tag])
                          setSkillsInput('')
                        }
                      }}
                      placeholder="e.g. plumbing, electrical, welding…"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={handleUpdateProfile} disabled={updateMutation.isPending} className="bg-black text-white">
                      {updateMutation.isPending ? 'Saving...' : 'Save'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setEditing(false)}>
                      Cancel
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                    <span>{user?.display_name}</span>
                    {user?.username && (
                      <span className="text-xs font-mono text-gray-500 dark:text-muted-foreground font-normal">
                        @{user.username}
                      </span>
                    )}
                    {user?.is_verified && <Badge className="bg-green-100 dark:bg-green-950/50 text-green-700 dark:text-green-400">Verified</Badge>}
                  </div>
                  {(user as any)?.bio && (
                    <p className="text-sm text-gray-700 dark:text-muted-foreground leading-relaxed">{(user as any).bio}</p>
                  )}
                  {(user as any)?.skills?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {(user as any).skills.map((s: string) => (
                        <span key={s} className="bg-gray-100 dark:bg-muted text-gray-700 dark:text-muted-foreground text-xs px-2.5 py-1 rounded-full">{s}</span>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm text-gray-600 dark:text-muted-foreground">
                    <div className="flex items-center gap-2"><Mail className="w-4 h-4" /> {user?.email}</div>
                    {user?.phone_number && (
                      <div className="flex items-center gap-2"><Phone className="w-4 h-4" /> {user.phone_number}</div>
                    )}
                    <div className="flex items-center gap-2"><Calendar className="w-4 h-4" /> Joined {user?.created_at ? new Date(user.created_at).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : 'Unknown'}</div>
                  </div>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setDisplayName(user?.display_name || '')
                      setUsername(user?.username || '')
                      setPhoneNumber(user?.phone_number || '')
                      setBio((user as any)?.bio || '')
                      setSkills((user as any)?.skills || [])
                      setEditing(true)
                    }}
                  >
                    Edit Profile
                  </Button>
                </>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Wallet Card */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Key className="w-5 h-5" /> {isSolana ? 'Solana Wallet' : 'Payments'}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {isPayPal && <PayoutAccountCard />}
          {isNone && (
            <p className="text-sm text-gray-600 dark:text-muted-foreground rounded-lg border border-dashed border-gray-200 dark:border-border p-3">
              No payment rail is configured on this build. Job posting, applying, and completion remain available.
            </p>
          )}
          {isKora && (
            <p className="text-sm text-gray-600 dark:text-muted-foreground rounded-lg border border-gray-200 dark:border-border p-3">
              NGN payments run on the active payment rail.
            </p>
          )}
          {isSolana && <p className="text-sm text-gray-500 dark:text-muted-foreground">Your invisible on‑chain identity — powered by Solana</p>}
          {isSolana && (walletInfo?.wallet_public_key ? (
            <div className="bg-gray-50 dark:bg-background rounded-lg p-3 flex items-center justify-between">
              <code className="text-xs break-all">
                {showWalletAddress
                  ? walletInfo.wallet_public_key
                  : `${walletInfo.wallet_public_key.slice(0, 6)}…${walletInfo.wallet_public_key.slice(-4)}`}
              </code>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowWalletAddress((v) => !v)}
                  title={showWalletAddress ? 'Hide wallet address' : 'Show wallet address'}
                >
                  {showWalletAddress ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => copyToClipboard(walletInfo.wallet_public_key)}>
                  <Copy className="w-3 h-3" />
                </Button>
                <FundWalletButton walletAddress={walletInfo.wallet_public_key} />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs font-semibold gap-1 bg-white hover:bg-gray-100 dark:hover:bg-muted dark:bg-card"
                  onClick={() => setShowTransferModal(true)}
                >
                  <Send className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  Transfer
                </Button>
              </div>
            </div>
          ) : (
            <Skeleton className="h-10 w-full" />
          ))}

          <WalletTransferModal
            open={showTransferModal}
            onClose={() => setShowTransferModal(false)}
            currentSolBalance={walletBalance?.sol ?? 0}
            currentUsdcBalance={walletBalance?.usdc ?? '0.00'}
          />

          {/* Display currency — how prices across Gigr are shown */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 dark:border-border bg-gray-50 dark:bg-background px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-sm font-medium text-gray-800 dark:text-foreground">Display currency</p>
              <p className="text-xs text-gray-500 dark:text-muted-foreground">Prices are stored in Naira — shown converted.</p>
            </div>
            <CurrencySelect />
          </div>

          {/* Live balance — rendered in the display currency (Naira until rates load) */}
          {isSolana && (<>
          <div className="bg-gradient-to-br from-green-50 to-emerald-50 border border-green-100 dark:border-green-800 rounded-xl p-4">
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="flex items-center gap-2">
                <Coins className="w-4 h-4 text-green-600 dark:text-green-400" />
                <span className="text-xs font-medium text-green-700 dark:text-green-400">Wallet Balance</span>
              </div>
              <button
                onClick={() => setShowUSDC((v) => !v)}
                className="flex items-center gap-1 text-xs text-green-600 dark:text-green-400 hover:text-green-800 dark:hover:text-green-400"
              >
                <RefreshCw className="w-3 h-3" />
                {showUSDC ? `Show ${fiatCode}` : 'Show USDC'}
              </button>
            </div>
            {balanceLoading ? (
              <Skeleton className="h-8 w-32" />
            ) : showUSDC ? (
              <p className="text-2xl font-bold text-green-900 dark:text-green-400">
                {usdcFloat.toFixed(2)}
                <span className="text-sm font-normal text-green-600 dark:text-green-400 ml-1">USDC</span>
              </p>
            ) : (
              <p className="text-2xl font-bold text-green-900 dark:text-green-400">
                {fiatValue != null
                  ? fiatCode === 'NGN'
                    ? `₦${fiatValue.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                    : `${symbolFor(fiatCode)}${fiatValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                  : fiatCode === 'NGN'
                    ? '₦—'
                    : `${symbolFor(fiatCode)}—`}
                {fiatValue != null && (
                  <span className="text-xs font-normal text-green-600 dark:text-green-400 ml-2">
                    ≈ {usdcFloat.toFixed(2)} USDC
                  </span>
                )}
              </p>
            )}
          </div>
          <p className="text-xs text-gray-400">Balance refreshes every 10 seconds • Devnet</p>
          </>)}
        </CardContent>
      </Card>

      {/* Two figures worth a glance; the rest stay one tap away. */}
      <div className="rounded-2xl border border-gray-100 dark:border-border bg-white dark:bg-card p-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-6 sm:gap-10">
            <div>
              <p className="text-2xl font-bold leading-none">{vouchesReceived?.length || 0}</p>
              <p className="text-xs text-gray-500 dark:text-muted-foreground mt-1">Vouches</p>
            </div>
            <div>
              <p className="text-2xl font-bold leading-none">{completedJobs.length}</p>
              <p className="text-xs text-gray-500 dark:text-muted-foreground mt-1">Jobs completed</p>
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
              <MapPin className="w-4 h-4 text-gray-400" />
              <span className="text-lg font-bold leading-none">{myServices?.length || 0}</span>
              <span className="text-xs text-gray-500 dark:text-muted-foreground">Services listed</span>
            </div>
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-gray-400" />
              <span className="text-lg font-bold leading-none">{pendingJobs.length}</span>
              <span className="text-xs text-gray-500 dark:text-muted-foreground">Active jobs</span>
            </div>
          </div>
        )}
      </div>

      {/* Identity Verification */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Shield className="w-5 h-5" /> Human Verification
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-gray-600 dark:text-muted-foreground">
          {user?.is_verified ? (
            <div className="flex items-center gap-2 text-green-700 dark:text-green-400 font-medium bg-green-50 dark:bg-green-950/40 px-4 py-3 rounded-xl border border-green-200 dark:border-green-800">
              <CheckCircle className="w-5 h-5" /> Human verified.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-yellow-700 dark:text-yellow-400 font-medium bg-yellow-50 dark:bg-yellow-950/40 px-4 py-3 rounded-xl border border-yellow-200 dark:border-yellow-800 mb-4">
                <XCircle className="w-5 h-5" /> Not yet verified. Please verify you are human to unlock all features.
              </div>
              <Turnstile
                siteKey="1x00000000000000000000AA" // Cloudflare dummy test key (always passes)
                onSuccess={async (token) => {
                  try {
                    await api.post('/users/me/verify-identity', { turnstile_token: token })
                    toast.success('Successfully verified!')
                    queryClient.invalidateQueries({ queryKey: ['auth'] })
                    await fetchUser()
                  } catch (err: any) {
                    toast.error('Verification failed: ' + (err.response?.data?.detail || err.message))
                  }
                }}
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Location privacy */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <MapPin className="w-5 h-5" /> Location Privacy
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">Share my location on my public profile</p>
              <p className="text-xs text-gray-500 dark:text-muted-foreground mt-0.5">
                When enabled, other users can see roughly where you are and how far they are from you.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={(user as any)?.location_public ?? false}
              onClick={async (e) => {
                e.preventDefault()
                const current = (user as any)?.location_public ?? false
                await api.patch('/users/me', { location_public: !current })
                await fetchUser()
              }}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                (user as any)?.location_public ? 'bg-black' : 'bg-gray-200 dark:bg-secondary'
              }`}
            >
              <span className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-card transition-transform ${
                (user as any)?.location_public ? 'translate-x-6' : 'translate-x-1'
              }`} />
            </button>
          </div>
        </CardContent>
      </Card>

      {/* Vouches History */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Star className="w-5 h-5" /> Vouch History ({vouchesReceived?.length || 0})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {vouchesLoading ? (
            <Skeleton className="h-20 w-full" />
          ) : vouchesReceived?.length ? (
            <div className="space-y-2">
              {vouchesReceived.map(v => (
                <div key={v.id} className="flex items-center justify-between bg-gray-50 dark:bg-background rounded-lg p-3">
                  <div>
                    <p className="text-sm text-gray-700 dark:text-muted-foreground">Vouched for completed work</p>
                    {v.cnf_nft_id && (
                      <span className={`text-xs px-1.5 py-0.5 rounded-full border ${VOUCH_TONE_CLASS[vouchProof(v.cnf_nft_id).tone]}`}>
                        {vouchProof(v.cnf_nft_id).label}
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-gray-400">{new Date(v.created_at).toLocaleDateString()}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-gray-500 dark:text-muted-foreground">No vouches yet. Complete jobs to build your on‑chain reputation.</p>
          )}
        </CardContent>
      </Card>

      {/* Full Activity History */}
      <ActivityHistory userId={user?.id} />

      {/* Danger Zone — users own their data, including the right to leave. */}
      <Card className="border-red-200 dark:border-red-900">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2 text-red-600 dark:text-red-400">
            <Trash2 className="w-5 h-5" /> Danger Zone
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-gray-900 dark:text-foreground">Delete account</p>
            <p className="text-xs text-gray-500 dark:text-muted-foreground mt-0.5">
              Permanently deletes your profile, jobs, services, messages and vouches. This cannot be undone.
            </p>
          </div>
          <Button
            variant="outline"
            className="border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 shrink-0"
            onClick={() => setConfirmDeleteAccount(true)}
          >
            <Trash2 className="w-4 h-4 mr-1" /> Delete my account
          </Button>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmDeleteAccount}
        onOpenChange={setConfirmDeleteAccount}
        title="Delete your account?"
        description="This permanently deletes your profile, your jobs, services, messages and vouches. Your wallet remains yours, but everything on Gigr goes away. This cannot be undone."
        confirmLabel="Delete forever"
        cancelLabel="Keep my account"
        loading={deleteAccountMutation.isPending}
        onConfirm={() => deleteAccountMutation.mutate()}
      />
    </div>
  )
}

// ─── Full Activity History ────────────────────────────────────────────────────

type ActivityItem = {
  id: string; kind: string; title: string; status?: string;
  price?: string; date: string; detail?: string
}

function ActivityHistory({ userId }: { userId?: string }) {
  const [filter, setFilter] = useState<'all' | 'jobs_client' | 'jobs_provider' | 'applications' | 'vouches' | 'disputes'>('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc')

  const { data, isLoading } = useQuery<any>({
    queryKey: ['myActivity'],
    queryFn: async () => { const { data } = await api.get('/users/me/activity'); return data },
    enabled: !!userId,
  })

  const allItems: ActivityItem[] = []
  if (data) {
    data.jobs_as_client?.forEach((j: any) => allItems.push({
      id: j.id, kind: 'jobs_client', title: j.title, status: j.status,
      price: j.price, date: j.created_at, detail: 'Client'
    }))
    data.jobs_as_provider?.forEach((j: any) => allItems.push({
      id: j.id, kind: 'jobs_provider', title: j.title, status: j.status,
      price: j.price, date: j.created_at, detail: 'Provider'
    }))
    data.applications?.forEach((a: any) => allItems.push({
      id: a.id, kind: 'applications', title: `Applied: ${a.job_title || 'Job ' + a.job_id?.slice(0, 8)}`,
      price: a.proposed_price, date: a.created_at, detail: a.message?.slice(0, 60)
    }))
    data.vouches_given?.forEach((v: any) => allItems.push({
      id: v.id, kind: 'vouches', title: `Vouch given for ${v.job_title || 'Job'}`, date: v.created_at,
      detail: vouchProof(v.cnf_nft_id).tone === 'pending' ? 'Pending' : vouchProof(v.cnf_nft_id).label
    }))
    data.vouches_received?.forEach((v: any) => allItems.push({
      id: v.id, kind: 'vouches', title: `Vouch received for ${v.job_title || 'Job'}`, date: v.created_at,
      detail: vouchProof(v.cnf_nft_id).tone === 'pending' ? 'Pending' : vouchProof(v.cnf_nft_id).label
    }))
    data.disputes?.forEach((d: any) => allItems.push({
      id: d.id, kind: 'disputes', title: `Dispute on ${d.job_title || 'Job'}`, status: d.status,
      date: d.created_at, detail: d.reason?.slice(0, 60)
    }))
  }

  let visible = allItems
  if (filter !== 'all') visible = visible.filter(i => i.kind === filter)
  if (statusFilter !== 'all') visible = visible.filter(i => i.status === statusFilter)
  visible = visible.sort((a, b) => {
    const diff = new Date(a.date).getTime() - new Date(b.date).getTime()
    return sortDir === 'desc' ? -diff : diff
  })

  const kindLabel: Record<string, string> = {
    jobs_client: 'Job (Client)', jobs_provider: 'Job (Provider)',
    applications: 'Application', vouches: 'Vouch', disputes: 'Dispute'
  }
  const kindColor: Record<string, string> = {
    jobs_client: 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-800',
    jobs_provider: 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-400 border-purple-200 dark:border-purple-800',
    applications: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-800',
    vouches: 'bg-yellow-50 dark:bg-yellow-950/40 text-yellow-700 dark:text-yellow-400 border-yellow-200 dark:border-yellow-800',
    disputes: 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400 border-red-200 dark:border-red-800',
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <Clock className="w-5 h-5" /> Full Activity History
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex flex-wrap gap-2 mb-4">
          {(['all','jobs_client','jobs_provider','applications','vouches','disputes'] as const).map(f => (
            <button key={f} onClick={() => setFilter(f)}
              className={`text-xs px-3 py-1 rounded-full border transition-colors ${filter === f ? 'bg-black text-white border-black dark:border-foreground' : 'bg-white dark:bg-card text-gray-600 dark:text-muted-foreground border-gray-200 dark:border-border hover:border-gray-400 dark:hover:border-border'}`}>
              {f === 'all' ? 'All' : f === 'jobs_client' ? 'As Client' : f === 'jobs_provider' ? 'As Provider' : f === 'applications' ? 'Applications' : f === 'vouches' ? 'Vouches' : 'Disputes'}
            </button>
          ))}
          <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
            className="text-xs px-2 py-1 rounded-full border border-gray-200 dark:border-border bg-white dark:bg-card text-gray-600 dark:text-muted-foreground focus:outline-none">
            <option value="all">All Status</option>
            {['open','assigned','funded','in_progress','completed','cancelled','disputed','open','resolved'].map(s => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <button onClick={() => setSortDir(d => d === 'desc' ? 'asc' : 'desc')}
            className="text-xs px-3 py-1 rounded-full border border-gray-200 dark:border-border hover:border-gray-400 dark:hover:border-border">
            {sortDir === 'desc' ? '↓ Newest' : '↑ Oldest'}
          </button>
        </div>
        {isLoading ? (
          <Skeleton className="h-32 w-full" />
        ) : visible.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-muted-foreground py-4 text-center">No activity matching the current filters.</p>
        ) : (
          <div className="space-y-2 max-h-[500px] overflow-y-auto pr-1">
            {visible.map(item => (
              <div key={`${item.kind}-${item.id}`} className="flex items-start justify-between gap-3 bg-gray-50 dark:bg-background rounded-xl p-3 border border-gray-100 dark:border-border">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge className={`text-[10px] border ${kindColor[item.kind] || ''}`}>{kindLabel[item.kind] || item.kind}</Badge>
                    <span className="text-sm font-medium truncate">{item.title}</span>
                  </div>
                  {item.detail && <p className="text-xs text-gray-500 dark:text-muted-foreground mt-0.5 truncate">{item.detail}</p>}
                  {item.price && <p className="text-xs text-gray-600 dark:text-muted-foreground mt-0.5">{fmtPrice(parseFloat(item.price))}</p>}
                </div>
                <div className="shrink-0 text-right">
                  {item.status && <Badge variant="outline" className="text-[10px] mb-1">{item.status}</Badge>}
                  <p className="text-[10px] text-gray-400">{item.date ? new Date(item.date).toLocaleDateString() : ''}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}