import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import api, { saveToken, saveRefreshToken, clearTokens } from '@/lib/api'
import { setStoredAuthToken } from '@/lib/authStorage'

interface User {
  id: string
  email: string
  display_name: string
  username?: string | null
  phone_number?: string | null
  profile_image_url?: string | null
  google_id?: string | null
  is_verified: boolean
  created_at: string
  role?: string | null
  ai_enabled?: boolean
  subscription_tier?: string | null
  location_public?: boolean
  location_lat?: number | null
  location_lng?: number | null
  permissions?: string[] | null
  /** PayPal account released escrow is paid to (PayPal rail). */
  paypal_email?: string | null
  /** Kora verified bank / mobile money payout fields (Kora rail). */
  kora_payout_type?: string | null
  kora_bank_code?: string | null
  kora_bank_name?: string | null
  kora_account_number?: string | null
  kora_account_name?: string | null
  kora_bank_country?: string | null
  kora_currency?: string | null
  kora_mobile_operator?: string | null
  kora_mobile_number?: string | null
  kora_payout_verified?: boolean
  /** Server-side UI preferences (onboarding dismissal and similar). */
  ui_settings?: Record<string, unknown> | null
}

interface AuthState {
  user: User | null
  isLoading: boolean
  login: (email: string, password: string) => Promise<void>
  register: (data: {
    email: string
    password?: string
    display_name: string
    phone_number?: string
  }) => Promise<void>
  googleAuth: (cred: string | { token?: string; access_token?: string }) => Promise<void>
  logout: () => Promise<void>
  fetchUser: () => Promise<void>
}

function getInitialUser(): User | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem('gigr:auth_store')
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed?.state?.user || null
  } catch {
    return null
  }
}

const initialCachedUser = getInitialUser()

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: initialCachedUser,
      isLoading: !initialCachedUser,

      fetchUser: async () => {
        if (typeof window !== 'undefined') {
          const existing = localStorage.getItem('baros_access_token')
          if (existing) void setStoredAuthToken(existing)
        }
        try {
          const res = await api.get('/auth/me')
          set({ user: res.data, isLoading: false })
        } catch {
          const token = typeof window !== 'undefined' ? localStorage.getItem('baros_access_token') : null
          const refresh = typeof window !== 'undefined' ? localStorage.getItem('baros_refresh_token') : null
          if (!token && !refresh) {
            set({ user: null, isLoading: false })
          } else {
            set({ isLoading: false })
          }
        }
      },

      login: async (email, password) => {
        // Backend returns { access_token, token_type } AND sets HttpOnly cookies.
        // We also save to localStorage so the Bearer header fallback works in
        // cross-site deployments (Vercel + Render) where Chrome blocks cookies.
        const res = await api.post('/auth/login', { email, password })
        if (res.data?.access_token) {
          saveToken(res.data.access_token)
        }
        // Persist the rotating refresh token too, so the session survives even where
        // third-party cookies are blocked.
        if (res.data?.refresh_token) {
          saveRefreshToken(res.data.refresh_token)
        }
        const userRes = await api.get('/auth/me')
        set({ user: userRes.data, isLoading: false })
      },

      register: async (data) => {
        await api.post('/auth/register', data)
        if (data.password) {
          const res = await api.post('/auth/login', { email: data.email, password: data.password })
          if (res.data?.access_token) {
            saveToken(res.data.access_token)
          }
          if (res.data?.refresh_token) {
            saveRefreshToken(res.data.refresh_token)
          }
        }
        const userRes = await api.get('/auth/me')
        set({ user: userRes.data, isLoading: false })
      },

      googleAuth: async (cred) => {
        // Accepts either an ID token (classic button) or an OAuth access token
        // (custom useGoogleLogin button). Backend handles both.
        const body = typeof cred === 'string' ? { token: cred } : cred
        const res = await api.post('/auth/google', body)
        if (res.data?.access_token) {
          saveToken(res.data.access_token)
        }
        if (res.data?.refresh_token) {
          saveRefreshToken(res.data.refresh_token)
        }
        const userRes = await api.get('/auth/me')
        set({ user: userRes.data, isLoading: false })
      },

      logout: async () => {
        try {
          await api.post('/auth/logout')
        } catch {}
        clearTokens()
        set({ user: null, isLoading: false })
      },
    }),
    {
      name: 'gigr:auth_store',
      partialize: (state) => ({ user: state.user }),
    }
  )
)