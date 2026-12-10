/**
 * IndexedDB bearer token storage for the Gigr Service Worker.
 *
 * Service Workers run in ServiceWorkerGlobalScope where synchronous Web Storage
 * (`localStorage` / `sessionStorage`) is forbidden. Mirroring the active access
 * token into IndexedDB lets the Service Worker execute notification action
 * buttons (Accept, Decline, Apply, Mark complete, Reply) directly from a
 * lockscreen notification without opening the app first.
 */

const DB_NAME = 'gigr_auth'
const DB_VERSION = 1
const STORE_NAME = 'auth'
const TOKEN_KEY = 'session_token'

function openAuthDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB not available'))
      return
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function setStoredAuthToken(token: string): Promise<void> {
  if (!token) return
  try {
    const db = await openAuthDB()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const req = tx.objectStore(STORE_NAME).put(token, TOKEN_KEY)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
    })
  } catch {
    // Non-fatal in private browsing / SSR / test runners without IndexedDB
  }
}

export async function getStoredAuthToken(): Promise<string | null> {
  try {
    const db = await openAuthDB()
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).get(TOKEN_KEY)
      req.onsuccess = () => resolve((req.result as string) || null)
      req.onerror = () => reject(req.error)
    })
  } catch {
    return null
  }
}

export async function clearStoredAuthToken(): Promise<void> {
  try {
    const db = await openAuthDB()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const req = tx.objectStore(STORE_NAME).delete(TOKEN_KEY)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
    })
  } catch {
    // Ignore cleanup errors
  }
}
