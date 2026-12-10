// ── Precache & clean outdated caches (workbox) ─────────
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching'
precacheAndRoute(self.__WB_MANIFEST || [])
cleanupOutdatedCaches()

// ── Immediate activation on install ──────────────────────
self.addEventListener('install', () => {
  self.skipWaiting()
})

// ── Take control of all tabs on activate ────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

// ── Listen for skip-waiting from client ──────────────────
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
})

// ── IndexedDB Auth Token (localStorage is unavailable in SW) ──
const AUTH_DB_NAME = 'gigr_auth'
const AUTH_STORE_NAME = 'auth'
const AUTH_TOKEN_KEY = 'session_token'

function getStoredAuthToken() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null)
      return
    }
    try {
      const req = indexedDB.open(AUTH_DB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(AUTH_STORE_NAME)) {
          db.createObjectStore(AUTH_STORE_NAME)
        }
      }
      req.onsuccess = () => {
        try {
          const tx = req.result.transaction(AUTH_STORE_NAME, 'readonly')
          const getReq = tx.objectStore(AUTH_STORE_NAME).get(AUTH_TOKEN_KEY)
          getReq.onsuccess = () => resolve(getReq.result || null)
          getReq.onerror = () => resolve(null)
        } catch {
          resolve(null)
        }
      }
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

function clearStoredAuthToken() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve()
      return
    }
    try {
      const req = indexedDB.open(AUTH_DB_NAME, 1)
      req.onsuccess = () => {
        try {
          const tx = req.result.transaction(AUTH_STORE_NAME, 'readwrite')
          const delReq = tx.objectStore(AUTH_STORE_NAME).delete(AUTH_TOKEN_KEY)
          delReq.onsuccess = () => resolve()
          delReq.onerror = () => resolve()
        } catch {
          resolve()
        }
      }
      req.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

// Track recently executed notification actions so rapid double-taps are ignored.
const _inFlightSwActions = new Set()

const resolveAsset = (path) => new URL(path || '/icon.png', self.location.origin).href

const EXECUTE_ACTION_VERBS = [
  'accept_application',
  'decline_application',
  'apply_job',
  'mark_complete',
  'dismiss',
  'mark_read',
]

function isExecuteAction(actionId, matchedAction) {
  if (matchedAction && (matchedAction.kind === 'execute' || matchedAction.type === 'execute')) {
    return true
  }
  if (matchedAction && (matchedAction.kind === 'open' || matchedAction.type === 'open')) {
    return false
  }
  return EXECUTE_ACTION_VERBS.includes(String(actionId || '').toLowerCase())
}

async function openAppAt(urlToOpen, platformHint) {
  const origin = self.location.origin
  const ua = (self.navigator && self.navigator.userAgent) || ''
  const isMobile =
    platformHint === 'android' ||
    platformHint === 'ios' ||
    /android/i.test(ua) ||
    /iphone|ipad|ipod/i.test(ua)

  if (isMobile && self.clients.openWindow) {
    await self.clients.openWindow(urlToOpen)
    return
  }

  const windowClients = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  })

  for (const client of windowClients) {
    try {
      if (new URL(client.url).origin !== origin) continue
      if (client.url !== urlToOpen && 'navigate' in client) {
        await client.navigate(urlToOpen)
      }
      if ('focus' in client) await client.focus()
      return
    } catch {
      // Fall through to next client or openWindow
    }
  }

  if (self.clients.openWindow) {
    await self.clients.openWindow(urlToOpen)
  }
}

// ── Rich Push notifications ──────────────────────────────
self.addEventListener('push', (event) => {
  if (!event.data) return

  let data = {}
  try {
    data = event.data.json()
  } catch {
    data = { title: 'Gigr', body: event.data.text() }
  }

  const extraData = data.data && typeof data.data === 'object' ? data.data : {}
  const type = data.type || extraData.type || 'system'
  const vibrate = Array.isArray(data.vibrate) ? data.vibrate : [100, 50, 100]
  const rawActions = Array.isArray(data.actions)
    ? data.actions
    : Array.isArray(extraData.actions)
    ? extraData.actions
    : []
  const actions = rawActions.slice(0, 2)
  const image = resolveAsset(data.image || extraData.image || '/banners/gigr-notification-banner.png')

  const options = {
    body: data.body || 'You have a new update.',
    icon: resolveAsset(data.icon || '/icon.png'),
    badge: resolveAsset(data.badge || '/icon.png'),
    image,
    vibrate,
    timestamp: data.timestamp || Date.now(),
    renotify: !!data.renotify || !!data.tag,
    data: {
      url: data.url || extraData.url || '/',
      type,
      platform: data.platform || extraData.platform || '',
      tag: data.tag || extraData.tag || '',
      event_key: data.event_key || extraData.event_key || '',
      notification_id: data.notification_id || extraData.notification_id || null,
      job_id: data.job_id || extraData.job_id || null,
      provider_id: data.provider_id || extraData.provider_id || null,
      application_id: data.application_id || extraData.application_id || null,
      applicant_id: data.applicant_id || extraData.applicant_id || null,
      actions,
      image,
    },
  }

  if (data.tag) options.tag = data.tag
  if (data.requireInteraction) options.requireInteraction = true
  if (actions.length) options.actions = actions

  event.waitUntil(
    self.registration.showNotification(data.title || 'Gigr', options)
  )
})

// ── Execute notification button or inline reply in background ──
async function executeNotificationAction(actionId, matchedAction, data, replyText, fallbackUrl) {
  const token = await getStoredAuthToken()
  if (!token) {
    // Missing token: fail into opening the app instead of doing nothing.
    await openAppAt(fallbackUrl, data.platform)
    return
  }

  const idemBase = data.event_key || data.notification_id || data.tag || data.job_id || 'action'
  const idempotencyKey = `${idemBase}:${actionId}:${replyText ? replyText.slice(0, 24) : 'tap'}`
  if (_inFlightSwActions.has(idempotencyKey)) {
    return
  }
  _inFlightSwActions.add(idempotencyKey)

  try {
    const body = {
      action_id: actionId,
      idempotency_key: idempotencyKey,
      job_id: (matchedAction && matchedAction.job_id) || data.job_id || null,
      provider_id: (matchedAction && matchedAction.provider_id) || data.provider_id || null,
      application_id: (matchedAction && matchedAction.application_id) || data.application_id || null,
      applicant_id: (matchedAction && matchedAction.applicant_id) || data.applicant_id || null,
      notification_id: data.notification_id || null,
      reply_text: replyText || null,
    }

    const res = await fetch(new URL('/api/v1/notifications/sw-action', self.location.origin).href, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(body),
    })

    if (res.status === 401 || res.status === 403) {
      // Stale / expired token: clear IndexedDB copy and fail into opening the app.
      await clearStoredAuthToken()
      await openAppAt(fallbackUrl, data.platform)
      return
    }

    if (!res.ok) {
      await openAppAt(fallbackUrl, data.platform)
      return
    }

    const out = await res.json().catch(() => ({}))
    const confirmUrl = (out && out.url) || fallbackUrl
    await self.registration.showNotification(out.title || 'Action Confirmed', {
      body: out.body || (matchedAction && matchedAction.successMessage) || 'Updated in Gigr.',
      icon: resolveAsset('/icon.png'),
      badge: resolveAsset('/icon.png'),
      tag: data.tag || `confirm:${idempotencyKey}`,
      renotify: true,
      actions: [{ action: 'open', kind: 'open', title: 'View' }],
      data: { url: confirmUrl, platform: data.platform || '' },
    })
  } catch {
    await openAppAt(fallbackUrl, data.platform)
  } finally {
    setTimeout(() => _inFlightSwActions.delete(idempotencyKey), 5000)
  }
}

// ── Notification click handler ───────────────────────────
self.addEventListener('notificationclick', (event) => {
  event.notification.close()

  const data = event.notification.data || {}
  const fallbackUrl = new URL(data.url || '/', self.location.origin).href
  const replyText = event.reply ? String(event.reply).trim() : ''

  if (replyText) {
    event.waitUntil(executeNotificationAction('reply', null, data, replyText, fallbackUrl))
    return
  }

  const actionId = event.action || 'open'
  const actionsList = Array.isArray(data.actions) ? data.actions : []
  const matchedAction = actionsList.find((a) => a && a.action === actionId) || null

  if (actionId !== 'open' && isExecuteAction(actionId, matchedAction)) {
    event.waitUntil(executeNotificationAction(actionId, matchedAction, data, '', fallbackUrl))
    return
  }

  const targetUrl =
    matchedAction && matchedAction.url
      ? new URL(matchedAction.url, self.location.origin).href
      : fallbackUrl
  event.waitUntil(openAppAt(targetUrl, data.platform))
})
