import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  clearStoredAuthToken,
  getStoredAuthToken,
  setStoredAuthToken,
} from '@/lib/authStorage'
import { clearTokens, saveToken } from '@/lib/api'

function installFakeIndexedDB() {
  const backing = new Map<string, string>()

  const makeReq = <T,>(executor: () => T) => {
    const req: { result?: T; error?: Error; onsuccess?: () => void; onerror?: () => void } = {}
    queueMicrotask(() => {
      try {
        req.result = executor()
        req.onsuccess?.()
      } catch (err) {
        req.error = err as Error
        req.onerror?.()
      }
    })
    return req
  }

  const fakeDb = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => ({}),
    transaction: () => ({
      objectStore: () => ({
        put: (val: string, key: string) => makeReq(() => { backing.set(key, val); return undefined }),
        get: (key: string) => makeReq(() => backing.get(key)),
        delete: (key: string) => makeReq(() => { backing.delete(key); return undefined }),
      }),
    }),
  }

  vi.stubGlobal('indexedDB', {
    open: () => {
      const req: {
        result: typeof fakeDb
        onupgradeneeded?: () => void
        onsuccess?: () => void
        onerror?: () => void
      } = { result: fakeDb }
      queueMicrotask(() => {
        req.onupgradeneeded?.()
        req.onsuccess?.()
      })
      return req
    },
  })
  return backing
}

describe('authStorage IndexedDB bearer token', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
  })

  it('stores, reads, and clears bearer token in IndexedDB for Service Worker access', async () => {
    const backing = installFakeIndexedDB()
    await setStoredAuthToken('jwt-demo-token-123')
    expect(backing.get('session_token')).toBe('jwt-demo-token-123')
    expect(await getStoredAuthToken()).toBe('jwt-demo-token-123')

    await clearStoredAuthToken()
    expect(backing.has('session_token')).toBe(false)
    expect(await getStoredAuthToken()).toBeNull()
  })

  it('fails gracefully to null when indexedDB is unavailable', async () => {
    await setStoredAuthToken('ignored')
    expect(await getStoredAuthToken()).toBeNull()
    await clearStoredAuthToken()
  })

  it('mirrors saveToken and clearTokens from api.ts into IndexedDB', async () => {
    const ls = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => ls.get(k) ?? null,
      setItem: (k: string, v: string) => ls.set(k, v),
      removeItem: (k: string) => ls.delete(k),
    })
    const backing = installFakeIndexedDB()

    saveToken('mirrored-jwt-456')
    await new Promise((r) => setTimeout(r, 10))
    expect(ls.get('baros_access_token')).toBe('mirrored-jwt-456')
    expect(backing.get('session_token')).toBe('mirrored-jwt-456')

    clearTokens()
    await new Promise((r) => setTimeout(r, 10))
    expect(ls.has('baros_access_token')).toBe(false)
    expect(backing.has('session_token')).toBe(false)
  })
})
