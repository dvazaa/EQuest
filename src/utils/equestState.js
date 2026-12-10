// State Management EQuest sesuai skema SDD dan Desain Figma
// Menyimpan progres secara permanen per akun (berdasarkan email unik masing-masing pengguna)
// Autentikasi sesi & kepemilikan data diverifikasi melalui JWT backend.

import { DEFAULT_AVATAR_ID, isValidAvatarId, resolveAvatarId } from './avatarCatalog.js'
import { segmentQuestionsFromText } from './questionParser.js'

export const API_BASE_URL =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL
    ? String(import.meta.env.VITE_API_BASE_URL).trim().replace(/\/+$/, '')
    : '') || 'http://localhost:3000'
export const AUTH_TOKEN_KEY = 'equestToken'

export function getAuthToken() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(AUTH_TOKEN_KEY) || '' : ''
  } catch (_) {
    return ''
  }
}

export function setAuthToken(token) {
  try {
    if (typeof localStorage === 'undefined') return
    if (token) {
      localStorage.setItem(AUTH_TOKEN_KEY, String(token))
    } else {
      localStorage.removeItem(AUTH_TOKEN_KEY)
    }
  } catch (e) {
    console.error('Error writing auth token:', e)
  }
}

export function clearAuthToken() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(AUTH_TOKEN_KEY)
    }
  } catch (_) {}
}

export function getAuthHeaders() {
  const token = getAuthToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

export function hasValidSession() {
  return Boolean(getCurrentUser()?.email && getAuthToken())
}

function sanitizeLocalUserRecord(user) {
  if (!user) return null
  return {
    id: user.id,
    name: user.name,
    email: (user.email || '').trim().toLowerCase(),
    avatar: resolveAvatarId(user.avatar),
    provider: user.provider || 'email',
    picture: null,
    createdAt: user.createdAt || new Date().toLocaleDateString('id-ID'),
  }
}

function applyAuthoritativeStreakFromServer(email, streakInfo) {
  if (!email || !streakInfo || typeof streakInfo !== 'object') return
  const normalized = email.trim().toLowerCase()
  const key = getStatsKey(normalized)
  const existing = readStorage(key, null)
  if (!existing || typeof existing !== 'object') return

  const nextStreak = Math.max(1, Math.floor(Number(streakInfo.streak) || 1))
  const changed =
    existing.streak !== nextStreak ||
    existing.lastLoginDate !== streakInfo.lastLoginDate ||
    existing.streakAuthoritative !== true

  existing.streak = nextStreak
  existing.previousStreak = Math.max(0, Math.floor(Number(streakInfo.previousStreak) || 0))
  existing.lastLoginDate = streakInfo.lastLoginDate || getMakassarDateKey()
  existing.streakStartedDate = streakInfo.streakStartedDate || existing.streakStartedDate || null
  existing.streakIncreasedDate = streakInfo.streakIncreasedDate ?? null
  existing.streakResetDate = streakInfo.streakResetDate ?? null
  if (Array.isArray(streakInfo.loginDates)) {
    existing.loginDates = streakInfo.loginDates
  }
  existing.streakTimezone = STREAK_TIMEZONE
  existing.streakAuthoritative = true
  existing.badges = evaluateBadges(existing)
  writeStorage(key, existing)

  if (changed && typeof window !== 'undefined') {
    window.dispatchEvent(new Event('equest-stats-updated'))
  }
}

function applyAuthoritativePremiumFromServer(email, premiumInfo) {
  if (!email || !premiumInfo || typeof premiumInfo !== 'object') return
  const normalized = email.trim().toLowerCase()
  const key = getStatsKey(normalized)
  const existing = readStorage(key, null)
  if (!existing || typeof existing !== 'object') return

  const isActive = Boolean(
    premiumInfo.isPremium &&
      (premiumInfo.premiumPlan === 'monthly' || premiumInfo.premiumPlan === 'semester')
  )
  const nextPlan = isActive ? premiumInfo.premiumPlan : 'free'
  const changed =
    existing.isPremium !== isActive ||
    existing.premiumPlan !== nextPlan ||
    existing.premiumInvoice !== (isActive ? premiumInfo.premiumInvoice || null : null) ||
    existing.premiumAuthoritative !== true

  existing.isPremium = isActive
  existing.premiumPlan = nextPlan
  existing.premiumActivatedAt = isActive ? premiumInfo.premiumActivatedAt || null : null
  existing.premiumExpiresAt = isActive ? premiumInfo.premiumExpiresAt || null : null
  existing.premiumPaymentMethod = isActive ? premiumInfo.premiumPaymentMethod || null : null
  existing.premiumInvoice = isActive ? premiumInfo.premiumInvoice || null : null
  existing.premiumPayerInfo = isActive ? premiumInfo.premiumPayerInfo || null : null
  existing.lastPremiumBonusTickets = isActive
    ? Math.max(0, Math.floor(Number(premiumInfo.lastPremiumBonusTickets) || 0))
    : 0
  existing.premiumAuthoritative = true
  existing.badges = evaluateBadges(existing)
  writeStorage(key, existing)

  if (changed && typeof window !== 'undefined') {
    window.dispatchEvent(new Event('equest-stats-updated'))
  }
}

let currentAccountSyncPromise = null

export function syncAccountToServer(email) {
  if (!email) return Promise.resolve(false)
  try {
    const normalized = email.trim().toLowerCase()
    const token = getAuthToken()
    const currentEmail = getCurrentUser()?.email?.trim().toLowerCase()
    if (!token || currentEmail !== normalized) return Promise.resolve(false)

    const stats = readStorage(getStatsKey(normalized), null)
    const tasks = readStorage(getTaskKey(normalized), null)
    const history = readStorage(getHistoryKey(normalized), null)

    const runPromise = fetch(`${API_BASE_URL}/api/account-data`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ email: normalized, stats, tasks, history }),
    })
      .then(async (resp) => {
        if (resp.status === 401) {
          logoutUser()
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('equest-auth-expired', { detail: 'expired' }))
          }
          return false
        }
        if (resp.ok) {
          const data = await resp.json().catch(() => null)
          if (data?.streakInfo) {
            applyAuthoritativeStreakFromServer(normalized, data.streakInfo)
          }
          if (data?.premiumInfo) {
            applyAuthoritativePremiumFromServer(normalized, data.premiumInfo)
          }
          if (typeof data?.authoritativeTickets === 'number') {
            const stKey = getStatsKey(normalized)
            const curSt = readStorage(stKey, null)
            if (curSt && typeof curSt === 'object' && curSt.tickets !== data.authoritativeTickets) {
              curSt.tickets = data.authoritativeTickets
              writeStorage(stKey, curSt)
              if (typeof window !== 'undefined') {
                window.dispatchEvent(new Event('equest-stats-updated'))
              }
            }
          }
          return true
        }
        return false
      })
      .catch(() => false)
      .finally(() => {
        if (currentAccountSyncPromise === runPromise) {
          currentAccountSyncPromise = null
        }
      })

    currentAccountSyncPromise = runPromise
    return runPromise
  } catch (_) {
    // Abaikan jika server sedang offline, data tetap aman di localStorage per akun
    return Promise.resolve(false)
  }
}

export function readStorage(key, fallback) {
  try {
    const value = localStorage.getItem(key)
    return value ? JSON.parse(value) : fallback
  } catch (e) {
    console.error(`Error reading ${key}:`, e)
    return fallback
  }
}

export function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch (e) {
    console.error(`Error writing ${key}:`, e)
  }
}

export const DEMO_EMAIL = 'diva.novaliza@equest.edu'

export function isDemoAccount(email) {
  return Boolean(email && email.trim().toLowerCase() === DEMO_EMAIL.toLowerCase())
}

// User session management
export function getCurrentUser() {
  return readStorage('equestUser', null)
}

export function setCurrentUser(user, options = {}) {
  const { skipServerSync = false } = options
  const cleanUser = sanitizeLocalUserRecord(user)
  writeStorage('equestUser', cleanUser)
  if (cleanUser?.email) {
    // Terapkan tema spesial milik akun ini
    applySavedTheme(cleanUser.email)
    // Saat login awal (skipServerSync=true), tunggu hydrateAccountFromServer mengambil data otoritatif MySQL lebih dulu
    if (!skipServerSync) {
      checkAndUpdateDailyStreak(cleanUser.email, { skipServerSync: false })
      syncAccountToServer(cleanUser.email)
    }
  }
}

export function logoutUser() {
  clearAuthToken()
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem('equestUser')
  }
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-equest-theme', 'blue')
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('equest-theme-changed', { detail: 'blue' }))
    window.dispatchEvent(new Event('equest-stats-updated'))
  }
}

function mergeStatsSafely(localStats, serverStats, email) {
  if (!localStats && !serverStats) return null
  if (!localStats) {
    const copy = { ...serverStats }
    normalizeAccountCollections(copy, email)
    copy.badges = evaluateBadges(copy)
    return copy
  }
  if (!serverStats) return localStats

  const localXp = Number(localStats.xp) || 0
  const serverXp = Number(serverStats.xp) || 0
  const localFigCount = Array.isArray(localStats.unlockedFigures) ? localStats.unlockedFigures.length : 0
  const serverFigCount = Array.isArray(serverStats.unlockedFigures) ? serverStats.unlockedFigures.length : 0

  const base =
    serverXp > localXp || serverFigCount > localFigCount
      ? { ...localStats, ...serverStats }
      : { ...serverStats, ...localStats }

  // Kepemilikan figur, tema spesial, tiket, dan riwayat Blind Box selalu menjadikan MySQL sebagai sumber kebenaran utama
  if (Array.isArray(serverStats.unlockedFigures)) {
    base.unlockedFigures = Array.from(new Set(serverStats.unlockedFigures.filter(Boolean)))
  } else {
    base.unlockedFigures = Array.from(
      new Set(Array.isArray(localStats.unlockedFigures) ? localStats.unlockedFigures : [])
    )
  }

  if (Array.isArray(serverStats.unlockedThemes)) {
    base.unlockedThemes = Array.from(new Set(['blue', ...serverStats.unlockedThemes.filter(Boolean)]))
  } else {
    base.unlockedThemes = Array.from(
      new Set(['blue', ...(Array.isArray(localStats.unlockedThemes) ? localStats.unlockedThemes : [])])
    )
  }

  if (serverStats.tickets !== undefined) {
    base.tickets = Math.max(0, Math.floor(Number(serverStats.tickets) || 0))
  }
  if (Array.isArray(serverStats.rewards)) {
    base.rewards = serverStats.rewards
  }
  if (typeof serverStats.blindBoxBadgeUnlocked === 'boolean') {
    base.blindBoxBadgeUnlocked = serverStats.blindBoxBadgeUnlocked
  }

  base.xp = Math.max(localXp, serverXp)
  base.xpMonth = Math.max(Number(localStats.xpMonth) || 0, Number(serverStats.xpMonth) || 0)
  // Streak selalu mengikuti nilai otoritatif server (zona waktu Asia/Makassar) agar tidak bisa dimanipulasi di localStorage
  if (serverStats.streakAuthoritative || serverStats.streak !== undefined) {
    base.streak = Math.max(1, Math.floor(Number(serverStats.streak) || 1))
    base.previousStreak = Math.max(0, Math.floor(Number(serverStats.previousStreak) || 0))
    base.lastLoginDate = serverStats.lastLoginDate || localStats.lastLoginDate || getMakassarDateKey()
    base.streakStartedDate = serverStats.streakStartedDate || localStats.streakStartedDate || null
    base.streakIncreasedDate = serverStats.streakIncreasedDate ?? null
    base.streakResetDate = serverStats.streakResetDate ?? null
    if (Array.isArray(serverStats.loginDates)) {
      base.loginDates = serverStats.loginDates
    }
    base.streakTimezone = STREAK_TIMEZONE
    base.streakAuthoritative = true
  } else {
    base.streak = Math.max(Number(localStats.streak) || 0, Number(serverStats.streak) || 0)
  }
  base.soalSelesai = Math.max(Number(localStats.soalSelesai) || 0, Number(serverStats.soalSelesai) || 0)
  base.completedLatihan = Math.max(
    Number(localStats.completedLatihan) || 0,
    Number(serverStats.completedLatihan) || 0
  )
  base.openedBoxes =
    serverStats.openedBoxes !== undefined
      ? Math.max(0, Math.floor(Number(serverStats.openedBoxes) || 0))
      : Math.max(Number(localStats.openedBoxes) || 0, 0)
  base.activeTheme =
    (localStats.activeTheme && localStats.activeTheme !== 'blue'
      ? localStats.activeTheme
      : serverStats.activeTheme) || 'blue'

  // Status Premium selalu mengikuti nilai otoritatif server (tidak bisa diaktifkan lewat localStorage)
  if (serverStats.premiumAuthoritative || serverStats.isPremium !== undefined) {
    const serverActive = Boolean(
      serverStats.isPremium &&
        (serverStats.premiumPlan === 'monthly' || serverStats.premiumPlan === 'semester')
    )
    base.isPremium = serverActive
    base.premiumPlan = serverActive ? serverStats.premiumPlan : 'free'
    base.premiumActivatedAt = serverActive ? serverStats.premiumActivatedAt || null : null
    base.premiumExpiresAt = serverActive ? serverStats.premiumExpiresAt || null : null
    base.premiumPaymentMethod = serverActive ? serverStats.premiumPaymentMethod || null : null
    base.premiumInvoice = serverActive ? serverStats.premiumInvoice || null : null
    base.premiumPayerInfo = serverActive ? serverStats.premiumPayerInfo || null : null
    base.lastPremiumBonusTickets = serverActive
      ? Math.max(0, Math.floor(Number(serverStats.lastPremiumBonusTickets) || 0))
      : 0
    base.premiumAuthoritative = true
  }

  normalizeAccountCollections(base, email)
  base.badges = evaluateBadges(base)
  return base
}

export async function hydrateAccountFromServer(email) {
  if (!email) return false
  const normalized = email.trim().toLowerCase()
  const token = getAuthToken()
  const currentEmail = getCurrentUser()?.email?.trim().toLowerCase()
  if (!token || currentEmail !== normalized) return false

  try {
    // Tunggu sinkronisasi lokal yang sedang berjalan (bila ada) agar data baru tidak tertimpa
    if (currentAccountSyncPromise) {
      await currentAccountSyncPromise.catch(() => {})
    }

    const resp = await fetch(`${API_BASE_URL}/api/account-data/${encodeURIComponent(normalized)}`, {
      method: 'GET',
      headers: {
        ...getAuthHeaders(),
      },
    })

    if (resp.status === 401) {
      logoutUser()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('equest-auth-expired', { detail: 'expired' }))
      }
      return false
    }

    if (!resp.ok) return false
    const result = await resp.json()

    if (result?.streakInfo) {
      applyAuthoritativeStreakFromServer(normalized, result.streakInfo)
    }
    if (result?.premiumInfo) {
      applyAuthoritativePremiumFromServer(normalized, result.premiumInfo)
    }

    if (result?.found && result?.data) {
      const serverData = result.data

      if (serverData.stats) {
        const localStats = readStorage(getStatsKey(normalized), null)
        const mergedStats = mergeStatsSafely(localStats, serverData.stats, normalized)
        if (mergedStats) {
          writeStorage(getStatsKey(normalized), mergedStats)
        }
      }

      // MySQL adalah sumber data utama (authoritative): sinkronkan daftar tugas & riwayat langsung dari MySQL
      if (Array.isArray(serverData.tasks)) {
        writeStorage(getTaskKey(normalized), serverData.tasks)
      }

      if (Array.isArray(serverData.history)) {
        const localHistory = readStorage(getHistoryKey(normalized), null)
        if (!Array.isArray(localHistory) || serverData.history.length > 0 || localHistory.length === 0) {
          writeStorage(getHistoryKey(normalized), serverData.history)
        }
      }

      applySavedTheme(normalized)
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('equest-tasks-updated'))
        window.dispatchEvent(new Event('equest-stats-updated'))
      }
      return true
    }

    // Jika server belum punya backup progres akun ini, kirim progres lokal ke server
    syncAccountToServer(normalized)
    return false
  } catch (_) {
    return false
  }
}

export function saveAuthSession(user, token, options = {}) {
  const { skipServerSync = false } = options
  const cleanUser = sanitizeLocalUserRecord(user)
  if (!cleanUser?.email || !token) return null

  setAuthToken(token)

  // Simpan profil publik tanpa password ke cache leaderboard & sesi
  const users = readStorage('equestUsers', [])
  const normalizedEmail = cleanUser.email
  const existingIdx = users.findIndex((u) => u.email?.trim().toLowerCase() === normalizedEmail)
  if (existingIdx >= 0) {
    const updated = { ...users[existingIdx], ...cleanUser }
    delete updated.password
    delete updated.passwordHash
    users[existingIdx] = updated
  } else {
    users.push(cleanUser)
  }
  writeStorage('equestUsers', users)

  // Pastikan struktur progres ada tanpa menimpa data lokal yang sudah tersimpan
  initNewUserStats(normalizedEmail)
  initNewUserTasks(normalizedEmail)
  initNewUserHistory(normalizedEmail)

  setCurrentUser(cleanUser, { skipServerSync })
  return cleanUser
}

export async function registerWithBackend({ name, email, password, avatar = DEFAULT_AVATAR_ID }) {
  try {
    const resp = await fetch(`${API_BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: String(name || '').trim(),
        email: String(email || '').trim().toLowerCase(),
        password,
        avatar,
      }),
    })
    const data = await resp.json()
    if (!resp.ok || !data?.success) {
      return {
        success: false,
        code: data?.code,
        message: data?.message || 'Registrasi gagal. Periksa kembali data yang dimasukkan.',
      }
    }

    // Siapkan cache profil publik (tanpa password!) & progres awal dari 0
    const normalized = data.user.email.trim().toLowerCase()
    const users = readStorage('equestUsers', [])
    if (!users.some((u) => u.email?.trim().toLowerCase() === normalized)) {
      users.push(sanitizeLocalUserRecord(data.user))
      writeStorage('equestUsers', users)
    }
    initNewUserStats(normalized)
    initNewUserTasks(normalized)
    initNewUserHistory(normalized)
    if (data.streakInfo) {
      applyAuthoritativeStreakFromServer(normalized, data.streakInfo)
    }

    return {
      success: true,
      token: data.token,
      user: data.user,
      message: data.message || 'Registrasi berhasil!',
    }
  } catch (err) {
    return {
      success: false,
      message: 'Tidak dapat terhubung ke server autentikasi. Pastikan server backend sedang berjalan.',
    }
  }
}

export async function loginWithBackend({ email, password }) {
  const normalizedEmail = String(email || '').trim().toLowerCase()
  try {
    const resp = await fetch(`${API_BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: normalizedEmail,
        password,
      }),
    })
    const data = await resp.json()

    if (resp.ok && data?.success && data?.token && data?.user) {
      const cleanUser = saveAuthSession(data.user, data.token, { skipServerSync: true })
      if (data.streakInfo) {
        applyAuthoritativeStreakFromServer(cleanUser.email, data.streakInfo)
      }
      await hydrateAccountFromServer(cleanUser.email)
      return {
        success: true,
        token: data.token,
        user: cleanUser,
      }
    }

    // Strategi migrasi aman untuk akun lama dari localStorage sebelum sistem JWT
    if (resp.status === 401 && data?.code === 'INVALID_CREDENTIALS') {
      const legacyUsers = readStorage('equestUsers', [])
      const matchedLegacy = legacyUsers.find(
        (u) =>
          u.email?.trim().toLowerCase() === normalizedEmail &&
          u.provider !== 'google' &&
          typeof u.password === 'string' &&
          u.password.length > 0 &&
          u.password === password
      )

      if (matchedLegacy) {
        const migrateResp = await fetch(`${API_BASE_URL}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: matchedLegacy.name || normalizedEmail.split('@')[0],
            email: normalizedEmail,
            password,
            avatar: matchedLegacy.avatar || '🎓',
          }),
        })
        const migrateData = await migrateResp.json()
        if (migrateResp.ok && migrateData?.success && migrateData?.token && migrateData?.user) {
          const cleanUser = saveAuthSession(migrateData.user, migrateData.token)
          await hydrateAccountFromServer(cleanUser.email)
          syncAccountToServer(cleanUser.email)
          return {
            success: true,
            migrated: true,
            token: migrateData.token,
            user: cleanUser,
          }
        }
      }
    }

    return {
      success: false,
      code: data?.code,
      message:
        data?.message ||
        'Email atau kata sandi salah. Periksa kembali atau daftar akun terlebih dahulu.',
    }
  } catch (err) {
    return {
      success: false,
      message: 'Tidak dapat terhubung ke server autentikasi. Pastikan server backend sedang berjalan.',
    }
  }
}

export async function loginWithGoogleAccessToken(accessToken) {
  if (!accessToken) {
    return { success: false, message: 'Token Google tidak tersedia.' }
  }
  try {
    const resp = await fetch(`${API_BASE_URL}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessToken }),
    })
    const data = await resp.json()
    if (!resp.ok || !data?.success || !data?.token || !data?.user) {
      return {
        success: false,
        message: data?.message || 'Verifikasi akun Google oleh server gagal.',
      }
    }

    const cleanUser = saveAuthSession(data.user, data.token, { skipServerSync: true })
    if (data.streakInfo) {
      applyAuthoritativeStreakFromServer(cleanUser.email, data.streakInfo)
    }
    await hydrateAccountFromServer(cleanUser.email)

    const googleDisplay = {
      email: cleanUser.email,
      name: cleanUser.name,
      avatar: '🌐',
      picture: cleanUser.picture || null,
    }
    const existingGoogle = readStorage('equestGoogleAccounts', [])
    const gIdx = existingGoogle.findIndex((a) => a.email?.toLowerCase() === cleanUser.email)
    if (gIdx === -1) {
      existingGoogle.unshift(googleDisplay)
      writeStorage('equestGoogleAccounts', existingGoogle.slice(0, 3))
    } else {
      existingGoogle[gIdx] = googleDisplay
      writeStorage('equestGoogleAccounts', existingGoogle)
    }

    return {
      success: true,
      token: data.token,
      user: cleanUser,
    }
  } catch (err) {
    return {
      success: false,
      message: 'Gagal menghubungi server EQuest untuk memverifikasi akun Google.',
    }
  }
}

export async function verifyCurrentSession() {
  const user = getCurrentUser()
  const token = getAuthToken()

  if (!user && !token) {
    return { authenticated: false, reason: 'none' }
  }

  // Jika ada sesi lama sebelum JWT tanpa token, minta login ulang tanpa menghapus progres
  if (user && !token) {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('equestUser')
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('equest-stats-updated'))
    }
    return { authenticated: false, reason: 'legacy_session' }
  }

  try {
    const resp = await fetch(`${API_BASE_URL}/api/auth/me`, {
      method: 'GET',
      headers: {
        ...getAuthHeaders(),
      },
    })

    if (resp.status === 401) {
      logoutUser()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('equest-auth-expired', { detail: 'expired' }))
      }
      return { authenticated: false, reason: 'expired' }
    }

    if (!resp.ok) {
      return { authenticated: Boolean(user), offline: true, user }
    }

    const data = await resp.json()
    if (data?.success && data?.user) {
      const cleanUser = sanitizeLocalUserRecord(data.user)
      writeStorage('equestUser', cleanUser)
      if (data.streakInfo) {
        applyAuthoritativeStreakFromServer(cleanUser.email, data.streakInfo)
      }
      await hydrateAccountFromServer(cleanUser.email)
      return { authenticated: true, user: cleanUser }
    }

    return { authenticated: false, reason: 'invalid' }
  } catch (_) {
    // Jika backend sedang mati sementara, jangan merusak sesi atau data lokal
    return { authenticated: Boolean(user), offline: true, user }
  }
}

export async function checkEmailResetBackend(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase()
  try {
    const resp = await fetch(`${API_BASE_URL}/api/auth/check-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: normalizedEmail }),
    })
    if (!resp.ok) {
      return {
        exists: false,
        networkError: true,
        message: 'Gagal memeriksa akun di server. Coba beberapa saat lagi.',
      }
    }
    const data = await resp.json()
    return { ...data, source: 'backend' }
  } catch (_) {
    return {
      exists: false,
      networkError: true,
      message: 'Tidak dapat terhubung ke server untuk memeriksa akun.',
    }
  }
}

export async function resetPasswordBackend(email, newPassword, verification = {}) {
  const normalizedEmail = String(email || '').trim().toLowerCase()
  const { currentPassword = '', googleAccessToken = '' } = verification || {}

  try {
    const resp = await fetch(`${API_BASE_URL}/api/auth/reset-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({
        email: normalizedEmail,
        newPassword,
        currentPassword,
        googleAccessToken,
      }),
    })
    const data = await resp.json()
    if (resp.ok && data?.success) {
      return { success: true, message: data.message }
    }
    return {
      success: false,
      code: data?.code,
      message: data?.message || 'Verifikasi kepemilikan akun gagal. Kata sandi tidak diubah.',
    }
  } catch (_) {
    return {
      success: false,
      message: 'Tidak dapat terhubung ke server autentikasi. Kata sandi tidak dapat diubah.',
    }
  }
}

// Registered users management
export function getAllUsers() {
  const users = readStorage('equestUsers', [])
  if (!users || users.length === 0) {
    const seedUsers = [
      {
        id: 1,
        name: 'Diva Novaliza (Demo)',
        email: DEMO_EMAIL,
        password: 'password123',
        avatar: '👩‍🎓',
        provider: 'email',
        createdAt: '01/10/2026',
      },
    ]
    writeStorage('equestUsers', seedUsers)
    return seedUsers
  }
  return users
}

export function saveUser(user) {
  const users = getAllUsers()
  const normalizedEmail = user.email.trim().toLowerCase()
  const existingIndex = users.findIndex(
    (u) => u.email?.trim().toLowerCase() === normalizedEmail
  )

  const userData = {
    id: user.id || Date.now(),
    name: user.name || normalizedEmail.split('@')[0],
    email: normalizedEmail,
    password: user.password || '',
    avatar: user.avatar || '👤',
    provider: user.provider || 'email',
    createdAt: new Date().toLocaleDateString('id-ID'),
  }

  if (existingIndex >= 0) {
    users[existingIndex] = { ...users[existingIndex], ...userData }
  } else {
    users.push(userData)
    // Inisialisasi akun baru benar-benar dari 0!
    initNewUserStats(normalizedEmail)
    initNewUserTasks(normalizedEmail)
    initNewUserHistory(normalizedEmail)
  }

  writeStorage('equestUsers', users)
  return userData
}

export function updateUserPassword() {
  return {
    success: false,
    message: 'Perubahan kata sandi hanya diperbolehkan melalui verifikasi kepemilikan di server.',
  }
}

// Google Auth - Mendukung Akun Google Nyata
export function loginWithGoogle(account) {
  const normalizedEmail = account.email.trim().toLowerCase()
  const users = getAllUsers()
  let user = users.find((u) => u.email?.trim().toLowerCase() === normalizedEmail)

  if (!user) {
    user = {
      id: Date.now(),
      name: account.name || normalizedEmail.split('@')[0],
      email: normalizedEmail,
      avatar: '🌐',
      provider: 'google',
      createdAt: new Date().toLocaleDateString('id-ID'),
    }
    users.push(user)
    writeStorage('equestUsers', users)
    // Akun Google baru mulai murni dari 0!
    initNewUserStats(normalizedEmail)
    initNewUserTasks(normalizedEmail)
    initNewUserHistory(normalizedEmail)
  }

  const sessionUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    avatar: user.avatar || '🌐',
    provider: 'google',
  }
  setCurrentUser(sessionUser)
  return sessionUser
}

export function getCleanGoogleClientId(overrideRaw = null) {
  const envId =
    overrideRaw !== null
      ? overrideRaw
      : (typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env.VITE_GOOGLE_CLIENT_ID : '') ||
        readStorage('equestGoogleClientId', '')
  return String(envId || '')
    .trim()
    .replace(/^(?:VITE_GOOGLE_CLIENT_ID=)+/i, '')
    .replace(/^["']|["']$/g, '')
    .trim()
}

export function loadGoogleGsiScript() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') return reject(new Error('Window unavailable'))
    if (window.google?.accounts?.oauth2) return resolve(window.google)

    const scriptUrl = 'https://accounts.google.com/gsi/client'
    const existing = document.querySelector(`script[src="${scriptUrl}"]`)
    if (existing) {
      existing.addEventListener('load', () => resolve(window.google))
      existing.addEventListener('error', () => reject(new Error('Gagal memuat Google Identity Services')))
      return
    }

    const script = document.createElement('script')
    script.src = scriptUrl
    script.async = true
    script.defer = true
    script.onload = () => resolve(window.google)
    script.onerror = () => reject(new Error('Gagal memuat Google Identity Services'))
    document.head.appendChild(script)
  })
}

function initGoogleAccessTokenFlow({ onToken, onError, onCancel } = {}) {
  const clientId = getCleanGoogleClientId()
  if (!clientId) {
    onError?.(new Error('VITE_GOOGLE_CLIENT_ID belum dikonfigurasi.'))
    return false
  }

  const runWithGoogle = (google) => {
    if (!google?.accounts?.oauth2) {
      onError?.(new Error('Google Identity Services belum siap.'))
      return
    }
    const tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: 'openid email profile',
      callback: async (tokenResponse) => {
        if (tokenResponse?.error || !tokenResponse?.access_token) {
          onError?.(new Error('Autentikasi akun Google dibatalkan atau gagal.'))
          return
        }
        await onToken?.(tokenResponse.access_token)
      },
      error_callback: (err) => {
        if (err?.type === 'popup_closed') {
          onCancel?.()
        } else {
          onError?.(new Error('Popup pilih akun Google gagal dibuka atau dibatalkan.'))
        }
      },
    })

    tokenClient.requestAccessToken({ prompt: 'select_account' })
  }

  if (typeof window !== 'undefined' && window.google?.accounts?.oauth2) {
    // Panggil sinkron agar tidak diblokir popup blocker browser
    runWithGoogle(window.google)
  } else {
    loadGoogleGsiScript()
      .then((google) => runWithGoogle(google))
      .catch((err) => onError?.(err))
  }
  return true
}

export function startGoogleOAuthSelectAccount({ onSuccess, onError, onCancel } = {}) {
  return initGoogleAccessTokenFlow({
    onError,
    onCancel,
    onToken: async (accessToken) => {
      try {
        const result = await loginWithGoogleAccessToken(accessToken)
        if (!result?.success || !result?.user) {
          throw new Error(result?.message || 'Verifikasi akun Google oleh backend gagal.')
        }
        onSuccess?.(result.user)
      } catch (profileErr) {
        onError?.(profileErr instanceof Error ? profileErr : new Error('Gagal memverifikasi akun Google.'))
      }
    },
  })
}

export function requestGoogleVerificationToken({ onSuccess, onError, onCancel } = {}) {
  return initGoogleAccessTokenFlow({
    onError,
    onCancel,
    onToken: async (accessToken) => {
      onSuccess?.(accessToken)
    },
  })
}

export function getStatsKey(email) {
  const normalized = email ? email.trim().toLowerCase() : 'guest'
  return `equestStats_${encodeURIComponent(normalized)}`
}

export const DEFAULT_BADGES = [
  {
    id: 'first_step',
    name: 'First Step',
    iconImage: 'badge_1.png',
    desc: 'Selesaikan 1 latihan pertama',
    unlocked: false,
    unlockedAt: null,
  },
  {
    id: 'task_explorer',
    name: 'Task Explorer',
    iconImage: 'badge_1.png',
    desc: 'Selesaikan 10 latihan tugas',
    unlocked: false,
    unlockedAt: null,
  },
  {
    id: 'streak_7',
    name: '7 Days Streak',
    iconImage: 'badge_2.png',
    desc: 'Belajar 7 hari berturut-turut',
    unlocked: false,
    unlockedAt: null,
  },
  {
    id: 'streak_30',
    name: '30 Days Consistency',
    iconImage: 'badge_2.png',
    desc: 'Pertahankan streak belajar 30 hari berturut-turut',
    unlocked: false,
    unlockedAt: null,
  },
  {
    id: 'streak_100',
    name: '100 Days Unstoppable',
    iconImage: 'badge_2.png',
    desc: 'Capai streak belajar 100 hari berturut-turut',
    unlocked: false,
    unlockedAt: null,
  },
  {
    id: 'problem_solver',
    name: 'Problem Solver',
    iconImage: 'badge_3.png',
    desc: 'Selesaikan 50 soal dengan benar',
    unlocked: false,
    unlockedAt: null,
  },
  {
    id: 'master_learner',
    name: 'Master Learner',
    iconImage: 'badge_5.png',
    desc: 'Selesaikan 100 soal dengan benar',
    unlocked: false,
    unlockedAt: null,
  },
  {
    id: 'grand_scholar',
    name: 'Grand Scholar',
    iconImage: 'badge_5.png',
    desc: 'Selesaikan 250 soal dengan benar',
    unlocked: false,
    unlockedAt: null,
  },
  {
    id: 'legend_1000',
    name: 'EQuest Legend',
    iconImage: 'badge_5.png',
    desc: 'Selesaikan 500 soal & raih 2.000 XP',
    unlocked: false,
    unlockedAt: null,
  },
  {
    id: 'curious_mind',
    name: 'Curious Mind',
    iconImage: 'badge_4.png',
    desc: 'Unggah 50 file soal untuk dipelajari',
    unlocked: false,
    unlockedAt: null,
  },
  {
    id: 'box_hunter',
    name: 'Blind Box Hunter',
    iconImage: 'badge_4.png',
    desc: 'Buka 15 Mystery Blind Box',
    unlocked: false,
    unlockedAt: null,
  },
  {
    id: 'figure_collector',
    name: 'Figure Collector',
    iconImage: 'badge_3.png',
    desc: 'Kumpulkan seluruh 3 Figure 3D di Lemari Koleksi',
    unlocked: false,
    unlockedAt: null,
  },
]

// Evaluasi syarat kelayakan badge secara akurat sesuai angka statistik pengguna
export function evaluateBadges(stats) {
  const completedLatihan = stats.completedLatihan ?? (stats.soalSelesai > 0 ? 1 : 0)
  const streak = stats.streak ?? 0
  const soalSelesai = stats.soalSelesai ?? 0
  const filesUploaded = stats.filesUploaded ?? 0
  const openedBoxes = stats.openedBoxes ?? 0
  const figureCount = Array.isArray(stats.unlockedFigures) ? stats.unlockedFigures.length : 0
  const xp = stats.xp ?? 0

  return DEFAULT_BADGES.map((b) => {
    let isUnlocked = false
    if (b.id === 'first_step') {
      isUnlocked = completedLatihan >= 1 || soalSelesai >= 1
    } else if (b.id === 'task_explorer') {
      isUnlocked = completedLatihan >= 10
    } else if (b.id === 'streak_7') {
      isUnlocked = streak >= 7
    } else if (b.id === 'streak_30') {
      isUnlocked = streak >= 30
    } else if (b.id === 'streak_100') {
      isUnlocked = streak >= 100
    } else if (b.id === 'problem_solver') {
      isUnlocked = soalSelesai >= 50
    } else if (b.id === 'master_learner') {
      isUnlocked = soalSelesai >= 100
    } else if (b.id === 'grand_scholar') {
      isUnlocked = soalSelesai >= 250
    } else if (b.id === 'legend_1000') {
      isUnlocked = soalSelesai >= 500 && xp >= 2000
    } else if (b.id === 'curious_mind') {
      isUnlocked = filesUploaded >= 50
    } else if (b.id === 'box_hunter') {
      isUnlocked = openedBoxes >= 15
    } else if (b.id === 'figure_collector') {
      isUnlocked = figureCount >= 3
    }

    return {
      ...b,
      unlocked: isUnlocked,
      unlockedAt: isUnlocked ? b.unlockedAt || 'Tercapai' : null,
    }
  })
}

// Inisialisasi awal untuk akun (HANYA jika akun tersebut belum punya data tersimpan!)
export function initNewUserStats(email) {
  const key = getStatsKey(email)
  const existing = readStorage(key, null)

  // Jika akun ini sudah pernah login dan punya progres tersimpan, JANGAN DI-RESET!
  if (existing && typeof existing === 'object') {
    existing.badges = evaluateBadges(existing)
    return existing
  }

  if (isDemoAccount(email)) {
    const demoStats = {
      xp: 320,
      tickets: 10,
      streak: 18,
      soalSelesai: 45,
      completedLatihan: 2,
      filesUploaded: 5,
      activityMonth: 24,
      xpMonth: 135,
      openedBoxes: 3,
      premiumPlan: 'free',
      isPremium: false,
      premiumActivatedAt: null,
      unlockedFigures: [],
      unlockedThemes: ['blue'],
      activeTheme: 'blue',
      badges: [],
      rewards: [
        {
          id: 1,
          name: 'XP Boost +50',
          icon: '⭐',
          rarity: 'Common',
          date: '12 Okt 2026',
        },
      ],
    }
    demoStats.badges = evaluateBadges(demoStats)
    writeStorage(key, demoStats)
    return demoStats
  }

  // Akun yang benar-benar baru pertama kali masuk: mulai dari 0!
  const freshStats = {
    xp: 0,
    tickets: 0,
    streak: 0,
    soalSelesai: 0,
    completedLatihan: 0,
    filesUploaded: 0,
    activityMonth: 0,
    xpMonth: 0,
    openedBoxes: 0,
    blindBoxBadgeUnlocked: false,
    premiumPlan: 'free',
    isPremium: false,
    premiumActivatedAt: null,
    unlockedFigures: [],
    unlockedThemes: ['blue'],
    activeTheme: 'blue',
    badges: [],
    rewards: [],
  }
  normalizeAccountCollections(freshStats, email)
  freshStats.badges = evaluateBadges(freshStats)
  writeStorage(key, freshStats)
  return freshStats
}

import { FIGURE_CATEGORIES, COLLECTIBLE_FIGURES } from './figureCatalog'

export { FIGURE_CATEGORIES, COLLECTIBLE_FIGURES }

export const SPECIAL_THEMES = [
  {
    id: 'blue',
    name: 'Biru Klasik',
    group: 'Klasik',
    ornamentLabel: 'Standar EQuest',
    bgHex: '#D8EDFB',
    accentHex: '#2D6BE4',
    previewClass: 'bg-[#D8EDFB]',
    isDefault: true,
  },
  {
    id: 'apple',
    name: 'Merah Apel',
    group: 'Buah & Bunga',
    ornamentLabel: 'Hiasan Apel Merah Lucu',
    bgHex: '#FFE4E6',
    accentHex: '#E11D48',
    previewClass: 'bg-[#FFE4E6]',
    isDefault: false,
  },
  {
    id: 'strawberry',
    name: 'Pink Strawberry',
    group: 'Buah & Bunga',
    ornamentLabel: 'Hiasan Buah Strawberry Manis',
    bgHex: '#FCE7F3',
    accentHex: '#EC4899',
    previewClass: 'bg-[#FCE7F3]',
    isDefault: false,
  },
  {
    id: 'lemon',
    name: 'Kuning Lemon',
    group: 'Buah & Bunga',
    ornamentLabel: 'Hiasan Irisan Lemon Segar',
    bgHex: '#FEF9C3',
    accentHex: '#D97706',
    previewClass: 'bg-[#FEF9C3]',
    isDefault: false,
  },
  {
    id: 'cherry',
    name: 'Merah Cherry',
    group: 'Buah & Bunga',
    ornamentLabel: 'Hiasan Buah Cherry Lucu',
    bgHex: '#FFE4E6',
    accentHex: '#BE123C',
    previewClass: 'bg-[#FFE4E6]',
    isDefault: false,
  },
  {
    id: 'watermelon',
    name: 'Segar Semangka',
    group: 'Buah & Bunga',
    ornamentLabel: 'Hiasan Irisan Semangka Lucu',
    bgHex: '#DCFCE7',
    accentHex: '#E11D48',
    previewClass: 'bg-[#DCFCE7]',
    isDefault: false,
  },
  {
    id: 'purple',
    name: 'Ungu Lavender',
    group: 'Buah & Bunga',
    ornamentLabel: 'Hiasan Bunga Lavender',
    bgHex: '#EDE9FE',
    accentHex: '#7C3AED',
    previewClass: 'bg-[#EDE9FE]',
    isDefault: false,
  },
  {
    id: 'pink',
    name: 'Pink Sakura',
    group: 'Buah & Bunga',
    ornamentLabel: 'Hiasan Bunga Sakura',
    bgHex: '#FCE7F3',
    accentHex: '#DB2777',
    previewClass: 'bg-[#FCE7F3]',
    isDefault: false,
  },
  {
    id: 'mint',
    name: 'Hijau Mint',
    group: 'Buah & Bunga',
    ornamentLabel: 'Hiasan Daun Mint',
    bgHex: '#D1FAE5',
    accentHex: '#059669',
    previewClass: 'bg-[#D1FAE5]',
    isDefault: false,
  },
  {
    id: 'daisy',
    name: 'Kuning Daisy',
    group: 'Buah & Bunga',
    ornamentLabel: 'Hiasan Bunga Daisy Lucu',
    bgHex: '#FEF9C3',
    accentHex: '#CA8A04',
    previewClass: 'bg-[#FEF9C3]',
    isDefault: false,
  },
  {
    id: 'cyber_navy',
    name: 'Cyber Mecha',
    group: 'Aksi & Otomotif',
    ornamentLabel: 'Hiasan Sirkuit Futuristik',
    bgHex: '#DBEAFE',
    accentHex: '#1D4ED8',
    previewClass: 'bg-[#DBEAFE]',
    isDefault: false,
  },
  {
    id: 'emerald_matrix',
    name: 'Emerald Gamer',
    group: 'Aksi & Otomotif',
    ornamentLabel: 'Hiasan Hexa Tech Teal',
    bgHex: '#CCFBF1',
    accentHex: '#0F766E',
    previewClass: 'bg-[#CCFBF1]',
    isDefault: false,
  },
  {
    id: 'crimson_shonen',
    name: 'Crimson Shonen',
    group: 'Aksi & Otomotif',
    ornamentLabel: 'Hiasan Energi Geometris Merah',
    bgHex: '#FEE2E2',
    accentHex: '#B91C1C',
    previewClass: 'bg-[#FEE2E2]',
    isDefault: false,
  },
  {
    id: 'royal_galactic',
    name: 'Galactic Space',
    group: 'Aksi & Otomotif',
    ornamentLabel: 'Hiasan Planet & Konstelasi',
    bgHex: '#E0E7FF',
    accentHex: '#4338CA',
    previewClass: 'bg-[#E0E7FF]',
    isDefault: false,
  },
  {
    id: 'racing_car',
    name: 'Turbo Racing Mobil',
    group: 'Aksi & Otomotif',
    ornamentLabel: 'Hiasan Mobil Sport & Bendera Balap',
    bgHex: '#E2E8F0',
    accentHex: '#EA580C',
    previewClass: 'bg-[#E2E8F0]',
    isDefault: false,
  },
  {
    id: 'mecha_robot',
    name: 'Titanium Robot',
    group: 'Aksi & Otomotif',
    ornamentLabel: 'Hiasan Kepala Robot & Roda Gigi',
    bgHex: '#E0F2FE',
    accentHex: '#0284C7',
    previewClass: 'bg-[#E0F2FE]',
    isDefault: false,
  },
  {
    id: 'stealth_drift',
    name: 'Nitro Drift Mobil',
    group: 'Aksi & Otomotif',
    ornamentLabel: 'Hiasan Mobil Drift & Speedometer',
    bgHex: '#FEF3C7',
    accentHex: '#D97706',
    previewClass: 'bg-[#FEF3C7]',
    isDefault: false,
  },
]

export function isDivaOwnerAccount(email) {
  if (!email) return false
  return email.trim().toLowerCase() === '11241026@student.itk.ac.id'
}

function normalizeAccountCollections(stats, email = '') {
  let changed = false
  if (!Array.isArray(stats.unlockedFigures)) {
    const derived = []
    ;(stats.rewards || []).forEach((r) => {
      const n = String(r.name || '').toLowerCase()
      if ((n.includes('apple') || n.includes('astro')) && !derived.includes('apple')) derived.push('apple')
      if ((n.includes('star fort') || n.includes('warrior') || n.includes('scholar')) && !derived.includes('warrior')) derived.push('warrior')
      if ((n.includes('rose') || n.includes('owl')) && !derived.includes('rose')) derived.push('rose')
    })
    stats.unlockedFigures = derived
    changed = true
  }
  if (!Array.isArray(stats.unlockedThemes)) {
    const themes = ['blue']
    ;(stats.rewards || []).forEach((r) => {
      const n = String(r.name || '').toLowerCase()
      if (n.includes('ungu') || n.includes('lavender')) {
        if (!themes.includes('purple')) themes.push('purple')
      } else if (n.includes('sakura')) {
        if (!themes.includes('pink')) themes.push('pink')
      } else if (n.includes('strawberry')) {
        if (!themes.includes('strawberry')) themes.push('strawberry')
      } else if (n.includes('lemon')) {
        if (!themes.includes('lemon')) themes.push('lemon')
      } else if (n.includes('cherry')) {
        if (!themes.includes('cherry')) themes.push('cherry')
      } else if (n.includes('semangka') || n.includes('watermelon')) {
        if (!themes.includes('watermelon')) themes.push('watermelon')
      } else if (n.includes('mint')) {
        if (!themes.includes('mint')) themes.push('mint')
      } else if (n.includes('apel')) {
        if (!themes.includes('apple')) themes.push('apple')
      } else if (n.includes('daisy')) {
        if (!themes.includes('daisy')) themes.push('daisy')
      } else if (n.includes('cyber') || n.includes('mecha')) {
        if (!themes.includes('cyber_navy')) themes.push('cyber_navy')
      } else if (n.includes('emerald') || n.includes('gamer')) {
        if (!themes.includes('emerald_matrix')) themes.push('emerald_matrix')
      } else if (n.includes('crimson') || n.includes('shonen')) {
        if (!themes.includes('crimson_shonen')) themes.push('crimson_shonen')
      } else if (n.includes('galactic') || n.includes('space')) {
        if (!themes.includes('royal_galactic')) themes.push('royal_galactic')
      } else if (n.includes('turbo') || n.includes('racing')) {
        if (!themes.includes('racing_car')) themes.push('racing_car')
      } else if (n.includes('titanium') || n.includes('robot')) {
        if (!themes.includes('mecha_robot')) themes.push('mecha_robot')
      } else if (n.includes('nitro') || n.includes('drift')) {
        if (!themes.includes('stealth_drift')) themes.push('stealth_drift')
      } else if (n.includes('tema spesial')) {
        if (!themes.includes('purple')) themes.push('purple')
      }
    })
    stats.unlockedThemes = themes
    changed = true
  } else if (!stats.unlockedThemes.includes('blue')) {
    stats.unlockedThemes.unshift('blue')
    changed = true
  }
  if (stats.blindBoxBadgeUnlocked === undefined) {
    const hasBadgeReward = (stats.rewards || []).some(
      (r) => String(r.name || '').trim().toLowerCase() === 'badge'
    )
    stats.blindBoxBadgeUnlocked = hasBadgeReward
    changed = true
  }
  if (!stats.activeTheme) {
    stats.activeTheme = 'blue'
    changed = true
  }
  if (!stats.premiumPlan) {
    stats.premiumPlan = 'free'
    changed = true
  }
  const isValidPaidPlan = stats.premiumPlan === 'monthly' || stats.premiumPlan === 'semester'
  const isNotExpired =
    !stats.premiumExpiresAt ||
    (!Number.isNaN(Date.parse(stats.premiumExpiresAt)) &&
      Date.now() <= Date.parse(stats.premiumExpiresAt))
  const authoritativePremium = Boolean(
    stats.premiumAuthoritative === true &&
      stats.isPremium === true &&
      isValidPaidPlan &&
      isNotExpired
  )
  const expectedPlan = authoritativePremium ? stats.premiumPlan : 'free'
  if (stats.isPremium !== authoritativePremium || stats.premiumPlan !== expectedPlan) {
    stats.isPremium = authoritativePremium
    stats.premiumPlan = expectedPlan
    if (!authoritativePremium) {
      stats.premiumActivatedAt = null
      stats.premiumExpiresAt = null
      stats.premiumPaymentMethod = null
      stats.premiumInvoice = null
      stats.premiumPayerInfo = null
      stats.lastPremiumBonusTickets = 0
    }
    changed = true
  }

  // Bersihkan akun non-pemilik apabila sebelumnya sempat terkena boost tiket/figure dari versi lama
  if (
    email &&
    !isDivaOwnerAccount(email) &&
    !isDemoAccount(email) &&
    (stats.divaOwnerRewardsAppliedV2 || stats.tempGachaTicketBoostV1) &&
    !stats.nonOwnerCleanedV3
  ) {
    stats.unlockedFigures = []
    stats.unlockedThemes = ['blue']
    stats.activeTheme = 'blue'
    stats.tickets = Math.max(0, Number(stats.completedLatihan) || 0)
    stats.divaOwnerRewardsAppliedV2 = false
    stats.tempGachaTicketBoostV1 = false
    stats.nonOwnerCleanedV3 = true
    changed = true
  }

  // Khusus akun utama Diva Novaliza Fitriyani (11241026@student.itk.ac.id)
  if (isDivaOwnerAccount(email)) {
    COLLECTIBLE_FIGURES.forEach((fig) => {
      if (!stats.unlockedFigures.includes(fig.id)) {
        stats.unlockedFigures.push(fig.id)
        changed = true
      }
    })
    SPECIAL_THEMES.forEach((t) => {
      if (!stats.unlockedThemes.includes(t.id)) {
        stats.unlockedThemes.push(t.id)
        changed = true
      }
    })
    if (!stats.divaOwnerRewardsAppliedV3) {
      stats.tickets = Math.max(Number(stats.tickets) || 0, 99)
      stats.divaOwnerRewardsAppliedV3 = true
      changed = true
    }
  }
  return changed
}

export function unlockBlindBoxBadgeForUser(email) {
  if (!email) return false
  const stats = getUserStats(email)
  if (!stats.blindBoxBadgeUnlocked) {
    stats.blindBoxBadgeUnlocked = true
    saveUserStats(email, stats)
  }
  return true
}

export function applySavedTheme(email) {
  if (typeof document === 'undefined') return 'blue'
  if (!email) {
    document.documentElement.setAttribute('data-equest-theme', 'blue')
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('equest-theme-changed', { detail: 'blue' }))
    }
    return 'blue'
  }
  const saved = readStorage(getStatsKey(email), null)
  const themeId = saved?.activeTheme || 'blue'
  document.documentElement.setAttribute('data-equest-theme', themeId)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('equest-theme-changed', { detail: themeId }))
  }
  return themeId
}

export function unlockFigureForUser(email, figureId) {
  if (!email || !figureId) return []
  const stats = getUserStats(email)
  if (!Array.isArray(stats.unlockedFigures)) stats.unlockedFigures = []
  if (!stats.unlockedFigures.includes(figureId)) {
    stats.unlockedFigures.push(figureId)
    saveUserStats(email, stats)
  }
  return stats.unlockedFigures
}

export function unlockThemeForUser(email, themeId) {
  if (!email || !themeId) return ['blue']
  const stats = getUserStats(email)
  if (!Array.isArray(stats.unlockedThemes)) stats.unlockedThemes = ['blue']
  if (!stats.unlockedThemes.includes(themeId)) {
    stats.unlockedThemes.push(themeId)
    saveUserStats(email, stats)
  }
  return stats.unlockedThemes
}

export function setActiveThemeForUser(email, themeId) {
  const chosenTheme = themeId || 'blue'
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-equest-theme', chosenTheme)
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('equest-theme-changed', { detail: chosenTheme }))
  }
  if (!email) return 'blue'
  const stats = getUserStats(email)
  if (!Array.isArray(stats.unlockedThemes)) stats.unlockedThemes = ['blue']
  if (chosenTheme !== 'blue' && !stats.unlockedThemes.includes(chosenTheme)) {
    return stats.activeTheme || 'blue'
  }
  stats.activeTheme = chosenTheme
  saveUserStats(email, stats)
  return stats.activeTheme
}

export function initUserStats(email) {
  return getUserStats(email)
}

export function getUserStats(email) {
  if (!email) {
    const empty = {
      xp: 0,
      tickets: 0,
      streak: 0,
      soalSelesai: 0,
      completedLatihan: 0,
      filesUploaded: 0,
      activityMonth: 0,
      xpMonth: 0,
      openedBoxes: 0,
      premiumPlan: 'free',
      isPremium: false,
      premiumActivatedAt: null,
      unlockedFigures: [],
      unlockedThemes: ['blue'],
      activeTheme: 'blue',
      badges: evaluateBadges({}),
      rewards: [],
    }
    return empty
  }

  const key = getStatsKey(email)
  const saved = readStorage(key, null)

  if (!saved) {
    return initNewUserStats(email)
  }

  let dirty = normalizeAccountCollections(saved, email)

  // Untuk akun reguler, sinkronkan jumlah soal selesai & latihan selesai dari data tugas nyata
  if (!isDemoAccount(email)) {
    const tasks = readStorage(getTaskKey(email), null)
    if (Array.isArray(tasks)) {
      const completedTasks = tasks.filter(
        (t) => t.status === 'Selesai' && !t.directStudy && t.hasSubmittedAnswer !== false
      )
      const actualCorrectQuestions = completedTasks.reduce((sum, t) => {
        if (Array.isArray(t.questions)) {
          return sum + t.questions.filter((q) => q.isCorrect).length
        }
        return sum + (Number(t.questionCount) || 1)
      }, 0)

      if (
        saved.soalSelesai !== actualCorrectQuestions ||
        saved.completedLatihan !== completedTasks.length
      ) {
        saved.soalSelesai = actualCorrectQuestions
        saved.completedLatihan = completedTasks.length
        dirty = true
      }
    }
  }

  // Selalu sinkronkan status terbuka/terkunci badge berdasarkan capaian nyata
  saved.badges = evaluateBadges(saved)
  if (dirty) {
    writeStorage(key, saved)
  }
  if (typeof document !== 'undefined') {
    const currentSession = getCurrentUser()
    if (currentSession?.email?.trim().toLowerCase() === email.trim().toLowerCase()) {
      const themeId = saved.activeTheme || 'blue'
      document.documentElement.setAttribute('data-equest-theme', themeId)
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('equest-theme-changed', { detail: themeId }))
      }
    }
  }
  return saved
}

export function saveUserStats(email, stats, options = {}) {
  if (!email) return
  const { skipServerSync = false } = options
  stats.badges = evaluateBadges(stats)
  const key = getStatsKey(email)
  writeStorage(key, stats)
  if (!skipServerSync) {
    syncAccountToServer(email)
  }
}

export function addXp(email, amount) {
  if (!email) return 0
  const stats = getUserStats(email)
  stats.xp = (stats.xp || 0) + amount
  stats.xpMonth = (stats.xpMonth || 0) + amount
  saveUserStats(email, stats)
  return stats.xp
}

export function addTickets(email, count) {
  if (!email) return 0
  const stats = getUserStats(email)
  stats.tickets = (stats.tickets || 0) + count
  saveUserStats(email, stats)
  return stats.tickets
}

export function useTicket(email) {
  if (!email) return false
  const stats = getUserStats(email)
  if (stats.tickets <= 0) return false
  stats.tickets -= 1
  stats.openedBoxes = (stats.openedBoxes || 0) + 1
  stats.activityMonth = (stats.activityMonth || 0) + 1
  saveUserStats(email, stats)
  return true
}

export function addReward(email, reward) {
  if (!email) return
  const stats = getUserStats(email)
  if (!stats.rewards) stats.rewards = []
  stats.rewards.unshift({
    id: Date.now(),
    ...reward,
    date: new Date().toLocaleDateString('id-ID'),
  })
  saveUserStats(email, stats)

  // Catat ke riwayat belajar pengguna
  addHistoryItem(email, {
    type: 'box',
    title: 'Membuka Blind Box',
    subtitle: `Hadiah: ${reward.name} | ${new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`,
    badgeText: '-1 Tiket',
    badgeClass: 'bg-[#DDF0FD] text-[#2D6BE4]',
    hasAction: false,
  })
}

export function unlockBadge(email, badgeId) {
  if (!email) return false
  const stats = getUserStats(email)
  saveUserStats(email, stats)
  return true
}

// ============================================================================
// SISTEM DETEKSI STREAK HARIAN KONSISTEN ZONA WAKTU ASIA/MAKASSAR (WITA, UTC+8)
// ============================================================================
export const STREAK_TIMEZONE = 'Asia/Makassar'

export function getMakassarDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date)
  const validDate = Number.isNaN(d.getTime()) ? new Date() : d
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: STREAK_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(validDate)
  const y = parts.find((p) => p.type === 'year')?.value
  const m = parts.find((p) => p.type === 'month')?.value
  const day = parts.find((p) => p.type === 'day')?.value
  return `${y}-${m}-${day}`
}

export function getLocalDateKey(date = new Date()) {
  return getMakassarDateKey(date)
}

export function parseDateKeyToUtcMs(dateKey) {
  if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null
  const [y, m, d] = dateKey.split('-').map(Number)
  const utcMs = Date.UTC(y, m - 1, d)
  const check = new Date(utcMs)
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return null
  }
  return utcMs
}

export function diffCalendarDays(fromKey, toKey) {
  const fromMs = parseDateKeyToUtcMs(fromKey)
  const toMs = parseDateKeyToUtcMs(toKey)
  if (fromMs === null || toMs === null) return null
  return Math.round((toMs - fromMs) / 86400000)
}

export function checkAndUpdateDailyStreak(email, options = {}) {
  const { skipServerSync = false } = options
  if (!email) {
    return {
      streak: 0,
      increasedToday: false,
      startedToday: false,
      timezone: STREAK_TIMEZONE,
      title: 'Mulai Streak Belajarmu!',
      message: 'Login setiap hari untuk menambah streak harianmu.',
    }
  }

  const today = getMakassarDateKey()
  const key = getStatsKey(email)
  let stats = readStorage(key, null)
  if (!stats) {
    stats = initNewUserStats(email)
  }

  // Akun demo yang pertama kali diinisialisasi hari ini
  if (isDemoAccount(email) && !stats.lastLoginDate) {
    stats.lastLoginDate = today
    stats.streakTimezone = STREAK_TIMEZONE
    saveUserStats(email, stats, { skipServerSync })
  }

  // Kasus 1: Belum pernah tercatat tanggal login sebelumnya
  if (!stats.lastLoginDate) {
    const initialStreak = Math.max(1, Math.floor(Number(stats.streak) || 1))
    stats.streak = initialStreak
    stats.previousStreak = Math.max(0, initialStreak - 1)
    stats.lastLoginDate = today
    stats.streakStartedDate = today
    stats.streakIncreasedDate = null
    stats.streakResetDate = null
    stats.loginDates = [today]
    stats.streakTimezone = STREAK_TIMEZONE
    saveUserStats(email, stats, { skipServerSync })

    return {
      streak: initialStreak,
      previousStreak: stats.previousStreak,
      increasedToday: false,
      startedToday: true,
      lastLoginDate: today,
      timezone: STREAK_TIMEZONE,
      title: `🔥 Streak Hari ke-${initialStreak} Dimulai!`,
      message:
        'Streak hari pertamamu sudah tercatat sesuai waktu WITA (Asia/Makassar)! Login kembali besok di hari berikutnya agar streak bertambah +1 Hari.',
    }
  }

  const dayDiff = diffCalendarDays(stats.lastLoginDate, today)

  // Kasus 2: Login di hari berikutnya secara berturut-turut (diff === 1 di Asia/Makassar)
  if (dayDiff === 1) {
    const prevStreak = Math.max(1, Math.floor(Number(stats.streak) || 1))
    stats.streak = prevStreak + 1
    stats.previousStreak = prevStreak
    stats.lastLoginDate = today
    stats.streakIncreasedDate = today
    stats.streakTimezone = STREAK_TIMEZONE
    stats.activityMonth = (stats.activityMonth || 0) + 1

    if (!Array.isArray(stats.loginDates)) stats.loginDates = []
    if (!stats.loginDates.includes(today)) stats.loginDates.push(today)

    saveUserStats(email, stats, { skipServerSync })

    if (!skipServerSync) {
      const timeStr = new Date().toLocaleTimeString('id-ID', {
        timeZone: STREAK_TIMEZONE,
        hour: '2-digit',
        minute: '2-digit',
      })
      addHistoryItem(email, {
        type: 'badge',
        title: `🔥 Streak Bertambah: Hari ke-${stats.streak}!`,
        subtitle: `Login berurutan (${prevStreak} -> ${stats.streak} hari) | ${timeStr} WITA`,
        badgeText: `${stats.streak} Hari`,
        badgeClass: 'bg-[#EAF5FD] text-[#2D6BE4]',
        hasAction: false,
      })
    }

    return {
      streak: stats.streak,
      previousStreak: prevStreak,
      increasedToday: true,
      startedToday: false,
      lastLoginDate: today,
      timezone: STREAK_TIMEZONE,
      title: `🔥 Streak Bertambah Jadi ${stats.streak} Hari!`,
      message: `Selamat! Karena kamu login kembali di hari berikutnya, streak belajarmu bertambah +1 (dari ${prevStreak} hari menjadi ${stats.streak} hari). Pertahankan login besok agar naik ke hari ke-${stats.streak + 1}!`,
    }
  }

  // Kasus 3: Terlewat 1 hari penuh atau lebih (diff > 1 di Asia/Makassar) -> Reset ke 1 Hari
  if (dayDiff !== null && dayDiff > 1) {
    const prevStreak = Math.max(1, Math.floor(Number(stats.streak) || 1))
    stats.streak = 1
    stats.previousStreak = prevStreak
    stats.lastLoginDate = today
    stats.streakStartedDate = today
    stats.streakIncreasedDate = null
    stats.streakResetDate = today
    stats.streakTimezone = STREAK_TIMEZONE

    if (!Array.isArray(stats.loginDates)) stats.loginDates = []
    if (!stats.loginDates.includes(today)) stats.loginDates.push(today)

    saveUserStats(email, stats, { skipServerSync })

    return {
      streak: 1,
      previousStreak: prevStreak,
      increasedToday: false,
      startedToday: true,
      resetToday: true,
      lastLoginDate: today,
      timezone: STREAK_TIMEZONE,
      title: '🔥 Streak Baru Hari ke-1 Dimulai!',
      message: `Streak sebelumnya (${prevStreak} hari) terputus karena melewatkan hari login. Hari ini streak barumu dimulai kembali dari 1 Hari!`,
    }
  }

  // Kasus 4: Tanggal tidak valid / di masa depan (diff < 0) -> kunci ke hari ini tanpa menambah streak
  if (dayDiff === null || dayDiff < 0) {
    stats.streak = Math.max(1, Math.floor(Number(stats.streak) || 1))
    stats.lastLoginDate = today
    stats.streakIncreasedDate = null
    stats.streakTimezone = STREAK_TIMEZONE
    saveUserStats(email, stats, { skipServerSync })
  }

  // Kasus 5: Sudah tercatat untuk hari ini (diff === 0)
  const wasIncreasedToday = stats.streakIncreasedDate === today
  const wasStartedToday = stats.streakStartedDate === today && !wasIncreasedToday
  const wasResetToday = stats.streakResetDate === today

  return {
    streak: stats.streak || 1,
    previousStreak: stats.previousStreak ?? Math.max(0, (stats.streak || 1) - 1),
    increasedToday: wasIncreasedToday,
    startedToday: wasStartedToday,
    resetToday: wasResetToday,
    lastLoginDate: stats.lastLoginDate || today,
    timezone: STREAK_TIMEZONE,
    title: wasIncreasedToday
      ? `🔥 Streak Hari ke-${stats.streak} Tercatat!`
      : wasResetToday && (stats.previousStreak || 0) > 1
        ? '🔥 Streak Baru Hari ke-1 Dimulai!'
        : `🔥 Streak Aktif: ${stats.streak || 1} Hari`,
    message: wasIncreasedToday
      ? `Kamu sudah login di hari berikutnya dan streak-mu naik menjadi ${stats.streak} hari! Jangan lupa login lagi besok untuk mencapai ${stats.streak + 1} hari.`
      : wasResetToday && (stats.previousStreak || 0) > 1
        ? `Streak sebelumnya (${stats.previousStreak} hari) terputus karena melewatkan hari login. Hari ini streak barumu dimulai kembali dari 1 Hari!`
        : `Streak hari ini (${stats.streak || 1} hari) sudah tercatat. Login lagi besok di hari berikutnya untuk menambah +1 hari streak!`,
  }
}

// ============================================================================
// SISTEM PERINGKAT (LEADERBOARD) HANYA UNTUK AKUN PENGGUNA NYATA
// ============================================================================
export function getRankTier(xp = 0) {
  if (xp >= 400) {
    return {
      label: 'Grandmaster',
      badgeClass: 'bg-purple-100 text-purple-800 border-purple-200',
    }
  }
  if (xp >= 250) {
    return {
      label: 'Master Scholar',
      badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200',
    }
  }
  if (xp >= 100) {
    return {
      label: 'Pejuang Aktif',
      badgeClass: 'bg-blue-100 text-blue-800 border-blue-200',
    }
  }
  if (xp >= 30) {
    return {
      label: 'Pelajar Tekun',
      badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    }
  }
  return {
    label: 'Pemula',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  }
}

export function getLeaderboard(currentUserEmail = '') {
  const normalizedCurrent = (currentUserEmail || '').trim().toLowerCase()
  const currentUserObj = getCurrentUser()
  const serverCache = readStorage('equestLeaderboardCache', [])
  const entriesMap = new Map()

  if (Array.isArray(serverCache) && serverCache.length > 0) {
    serverCache.forEach((item) => {
      if (!item || !item.id) return
      const isMe =
        (currentUserObj?.id && String(item.id) === String(currentUserObj.id)) ||
        Boolean(item.isCurrentUser)
      let xp = Number(item.xp) || 0
      let streak = Number(item.streak) || 0
      let soalSelesai = Number(item.soalSelesai) || 0
      let name = item.name
      let avatar = resolveAvatarId(item.avatar)

      if (isMe && normalizedCurrent) {
        const localSt = getUserStats(normalizedCurrent)
        xp = Math.max(xp, Number(localSt.xp) || 0)
        streak = Math.max(streak, Number(localSt.streak) || 0)
        soalSelesai = Math.max(soalSelesai, Number(localSt.soalSelesai) || 0)
        if (currentUserObj?.name) {
          name = currentUserObj.name
        }
        if (currentUserObj?.avatar) {
          avatar = resolveAvatarId(currentUserObj.avatar)
        }
      }

      entriesMap.set(String(item.id), {
        id: item.id,
        name,
        avatar,
        picture: null,
        xp,
        streak,
        soalSelesai,
        isCurrentUser: isMe,
      })
    })
  } else {
    const registeredUsers = getAllUsers()
    registeredUsers.forEach((u) => {
      const email = (u.email || '').trim().toLowerCase()
      if (!email) return
      if (isDemoAccount(email) && !isDemoAccount(normalizedCurrent)) return
      const st = getUserStats(email)
      entriesMap.set(String(u.id || email), {
        id: u.id,
        name: u.name || email.split('@')[0],
        avatar: resolveAvatarId(u.avatar),
        picture: null,
        xp: Number(st.xp) || 0,
        streak: Number(st.streak) || 0,
        soalSelesai: Number(st.soalSelesai) || 0,
        isCurrentUser: email === normalizedCurrent,
      })
    })
  }

  // Pastikan pengguna yang sedang login selalu tampil pada daftar dengan data terbarunya
  if (normalizedCurrent) {
    const existingMe = Array.from(entriesMap.values()).find((e) => e.isCurrentUser)
    if (!existingMe) {
      const st = getUserStats(normalizedCurrent)
      entriesMap.set(String(currentUserObj?.id || normalizedCurrent), {
        id: currentUserObj?.id || normalizedCurrent,
        name: currentUserObj?.name || normalizedCurrent.split('@')[0],
        avatar: resolveAvatarId(currentUserObj?.avatar),
        picture: null,
        xp: Number(st.xp) || 0,
        streak: Number(st.streak) || 0,
        soalSelesai: Number(st.soalSelesai) || 0,
        isCurrentUser: true,
      })
    }
  }

  const sorted = Array.from(entriesMap.values()).sort((a, b) => {
    if (b.xp !== a.xp) return b.xp - a.xp
    if (b.soalSelesai !== a.soalSelesai) return b.soalSelesai - a.soalSelesai
    return b.streak - a.streak
  })

  return sorted.map((item, idx) => {
    const tier = getRankTier(item.xp)
    return {
      ...item,
      rank: idx + 1,
      tierLabel: tier.label,
      tierClass: tier.badgeClass,
    }
  })
}

export async function fetchLeaderboardFromServer() {
  try {
    const resp = await fetch(`${API_BASE_URL}/api/leaderboard`, {
      method: 'GET',
      headers: {
        ...getAuthHeaders(),
      },
    })
    if (!resp.ok) return null
    const data = await resp.json()
    if (data?.success && Array.isArray(data.leaderboard)) {
      writeStorage('equestLeaderboardCache', data.leaderboard)
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('equest-leaderboard-updated'))
      }
      return data.leaderboard
    }
    return null
  } catch (_) {
    return null
  }
}

export async function fetchUserProfile(userId) {
  const targetId = String(userId || '').trim()
  if (!targetId) {
    return { success: false, message: 'ID pengguna tidak valid.' }
  }
  try {
    const resp = await fetch(`${API_BASE_URL}/api/users/profile/${encodeURIComponent(targetId)}`, {
      method: 'GET',
      headers: {
        ...getAuthHeaders(),
      },
    })
    const data = await resp.json()
    if (!resp.ok || !data?.success) {
      return {
        success: false,
        message: data?.message || 'Profil pengguna tidak ditemukan.',
      }
    }
    return {
      success: true,
      isOwnProfile: Boolean(data.isOwnProfile),
      profile: data.profile,
    }
  } catch (_) {
    return {
      success: false,
      message: 'Tidak dapat terhubung ke server untuk memuat profil pengguna.',
    }
  }
}

export async function updateUserProfile({ name, avatar } = {}) {
  const payload = {}

  if (name !== undefined) {
    const cleanName = String(name || '')
      .replace(/\s+/g, ' ')
      .trim()

    if (cleanName.length < 2) {
      return { success: false, message: 'Nama pengguna minimal 2 karakter.' }
    }
    if (cleanName.length > 40) {
      return { success: false, message: 'Nama pengguna maksimal 40 karakter.' }
    }
    if (!/^[a-zA-Z0-9 .,_'()-]+$/.test(cleanName)) {
      return {
        success: false,
        message: "Nama pengguna hanya boleh berisi huruf, angka, spasi, dan karakter (. , _ ' -).",
      }
    }
    payload.name = cleanName
  }

  if (avatar !== undefined) {
    if (!isValidAvatarId(avatar)) {
      return {
        success: false,
        message: 'Pilihan avatar tidak valid. Silakan pilih avatar bawaan EQuest.',
      }
    }
    payload.avatar = avatar
  }

  if (Object.keys(payload).length === 0) {
    return {
      success: false,
      message: 'Tidak ada perubahan profil yang dikirimkan.',
    }
  }

  const token = getAuthToken()
  if (!token) {
    return {
      success: false,
      message: 'Sesi autentikasi tidak ditemukan. Silakan masuk kembali.',
    }
  }

  try {
    const resp = await fetch(`${API_BASE_URL}/api/auth/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(payload),
    })

    if (resp.status === 401) {
      logoutUser()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('equest-auth-expired', { detail: 'expired' }))
      }
      return {
        success: false,
        message: 'Sesi login telah berakhir. Silakan masuk kembali.',
      }
    }

    const data = await resp.json()
    if (!resp.ok || !data?.success || !data?.user) {
      return {
        success: false,
        code: data?.code,
        message: data?.message || 'Gagal memperbarui profil pengguna.',
      }
    }

    if (data.token) {
      setAuthToken(data.token)
    }
    const cleanUser = sanitizeLocalUserRecord(data.user)
    writeStorage('equestUser', cleanUser)

    // Sinkronkan cache pengguna lokal tanpa menyimpan kredensial sensitif
    const users = readStorage('equestUsers', [])
    const idx = users.findIndex((u) => u.email?.trim().toLowerCase() === cleanUser.email)
    if (idx >= 0) {
      users[idx] = {
        ...users[idx],
        name: cleanUser.name,
        avatar: cleanUser.avatar,
        picture: null,
      }
      writeStorage('equestUsers', users)
    }

    const boardCache = readStorage('equestLeaderboardCache', [])
    if (Array.isArray(boardCache) && boardCache.length > 0) {
      const updatedBoard = boardCache.map((row) =>
        String(row.id) === String(cleanUser.id)
          ? { ...row, name: cleanUser.name, avatar: cleanUser.avatar, picture: null }
          : row
      )
      writeStorage('equestLeaderboardCache', updatedBoard)
    }

    await fetchLeaderboardFromServer()

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('equest-stats-updated'))
      window.dispatchEvent(new Event('equest-leaderboard-updated'))
    }

    return {
      success: true,
      message: data.message || 'Profil berhasil diperbarui!',
      user: cleanUser,
    }
  } catch (_) {
    return {
      success: false,
      message: 'Tidak dapat terhubung ke server untuk menyimpan perubahan profil.',
    }
  }
}

export async function updateUserProfileName(newName) {
  return updateUserProfile({ name: newName })
}

export const PREMIUM_PLANS = {
  monthly: {
    id: 'monthly',
    name: 'Premium Pelajar',
    price: 'Rp 9.000',
    period: '/ bulan',
    bonusTickets: 3,
    bonusXp: 50,
  },
  semester: {
    id: 'semester',
    name: 'Premium Semesteran',
    price: 'Rp 54.000',
    period: '/ 6 bulan',
    bonusTickets: 10,
    bonusXp: 150,
  },
}

function applyAuthoritativePaymentStatsFromServer(email, serverStats, serverHistory = null) {
  if (!email || !serverStats || typeof serverStats !== 'object') return null
  const normalized = email.trim().toLowerCase()
  const statsKey = getStatsKey(normalized)
  const localStats = readStorage(statsKey, null) || initNewUserStats(normalized)

  // Pertahankan koleksi figure, tema aktif, dan progres latihan lokal sambil menerapkan saldo tiket, XP, & status Premium otoritatif dari server
  const merged = mergeStatsSafely(localStats, serverStats, normalized)
  merged.tickets = Math.max(0, Math.floor(Number(serverStats.tickets ?? merged.tickets) || 0))
  merged.xp = Math.max(0, Math.floor(Number(serverStats.xp ?? merged.xp) || 0))
  merged.xpMonth = Math.max(0, Math.floor(Number(serverStats.xpMonth ?? merged.xpMonth) || 0))
  merged.activityMonth = Math.max(
    0,
    Math.floor(Number(serverStats.activityMonth ?? merged.activityMonth) || 0)
  )
  merged.isPremium = Boolean(serverStats.isPremium)
  merged.premiumPlan = serverStats.isPremium ? serverStats.premiumPlan : 'free'
  merged.premiumActivatedAt = serverStats.isPremium ? serverStats.premiumActivatedAt || null : null
  merged.premiumExpiresAt = serverStats.isPremium ? serverStats.premiumExpiresAt || null : null
  merged.premiumPaymentMethod = serverStats.isPremium
    ? serverStats.premiumPaymentMethod || null
    : null
  merged.premiumInvoice = serverStats.isPremium ? serverStats.premiumInvoice || null : null
  merged.premiumPayerInfo = serverStats.isPremium ? serverStats.premiumPayerInfo || null : null
  merged.lastPremiumBonusTickets = serverStats.isPremium
    ? Math.max(0, Math.floor(Number(serverStats.lastPremiumBonusTickets) || 0))
    : 0
  merged.premiumAuthoritative = true
  merged.badges = evaluateBadges(merged)

  writeStorage(statsKey, merged)

  if (Array.isArray(serverHistory)) {
    writeStorage(getHistoryKey(normalized), serverHistory)
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('equest-stats-updated'))
  }
  return merged
}

export async function fetchPaymentStatusBackend({ sync = true } = {}) {
  const user = getCurrentUser()
  const token = getAuthToken()
  if (!user?.email || !token) {
    return { success: false, authenticated: false }
  }
  try {
    const query = sync ? '?sync=1' : '?sync=0'
    const resp = await fetch(`${API_BASE_URL}/api/payment/status${query}`, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        ...getAuthHeaders(),
      },
    })
    if (resp.status === 401) {
      logoutUser()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('equest-auth-expired', { detail: 'expired' }))
      }
      return { success: false, code: 'UNAUTHORIZED' }
    }
    const data = await resp.json()
    if (resp.ok && data?.success) {
      if (data.premium) {
        applyAuthoritativePremiumFromServer(user.email, data.premium)
      }
      if (data.stats) {
        applyAuthoritativePaymentStatsFromServer(user.email, data.stats, null)
      }
      return data
    }
    return { success: false, message: data?.message || 'Gagal memuat status pembayaran.' }
  } catch (_) {
    return { success: false, offline: true }
  }
}

export async function createMidtransTransactionBackend({
  itemId,
  itemType = 'plan',
  paymentChannel = 'Midtrans Snap',
  useDevSimulator = false,
} = {}) {
  const user = getCurrentUser()
  const token = getAuthToken()
  if (!user?.email || !token) {
    return {
      success: false,
      code: 'AUTH_REQUIRED',
      message: 'Silakan masuk ke akun EQuest terlebih dahulu sebelum melanjutkan pembayaran.',
    }
  }

  try {
    const resp = await fetch(`${API_BASE_URL}/api/payment/midtrans-token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({
        itemId,
        planId: itemId,
        itemType,
        paymentChannel,
        useDevSimulator: Boolean(useDevSimulator),
      }),
    })

    if (resp.status === 401) {
      logoutUser()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('equest-auth-expired', { detail: 'expired' }))
      }
      return {
        success: false,
        code: 'AUTH_EXPIRED',
        message: 'Sesi login telah berakhir. Silakan masuk kembali.',
      }
    }

    const data = await resp.json()
    if (!resp.ok || !data?.success) {
      return {
        success: false,
        code: data?.code || 'CREATE_PAYMENT_FAILED',
        message: data?.message || 'Gagal membuat sesi pembayaran di server.',
      }
    }
    return data
  } catch (_) {
    return {
      success: false,
      code: 'NETWORK_ERROR',
      message: 'Tidak dapat menghubungi server pembayaran EQuest. Pastikan server backend aktif.',
    }
  }
}

export async function verifyPaymentStatusBackend(orderId) {
  const user = getCurrentUser()
  const token = getAuthToken()
  if (!user?.email || !token) {
    return {
      success: false,
      code: 'AUTH_REQUIRED',
      message: 'Sesi login tidak ditemukan.',
    }
  }

  try {
    const resp = await fetch(`${API_BASE_URL}/api/payment/verify-status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ orderId }),
    })

    const data = await resp.json()
    if (data?.paymentState === 'paid' && data?.stats) {
      applyAuthoritativePaymentStatsFromServer(user.email, data.stats, data.history || null)
    }
    return data
  } catch (_) {
    return {
      success: false,
      paymentState: 'unverified',
      code: 'NETWORK_ERROR',
      message: 'Tidak dapat terhubung ke server untuk memverifikasi status pembayaran.',
    }
  }
}

export async function completeDevSimulatorPaymentBackend({
  orderId,
  paymentMethod,
  payerInfo,
  simulatedStatus = 'settlement',
} = {}) {
  const user = getCurrentUser()
  const token = getAuthToken()
  if (!user?.email || !token) {
    return {
      success: false,
      code: 'AUTH_REQUIRED',
      message: 'Silakan masuk terlebih dahulu.',
    }
  }

  try {
    const resp = await fetch(`${API_BASE_URL}/api/payment/dev-simulate-complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({
        orderId,
        paymentMethod,
        payerInfo,
        simulatedStatus,
      }),
    })
    const data = await resp.json()
    if (resp.ok && data?.paymentState === 'paid' && data?.stats) {
      applyAuthoritativePaymentStatsFromServer(user.email, data.stats, data.history || null)
    }
    return data
  } catch (_) {
    return {
      success: false,
      code: 'NETWORK_ERROR',
      message: 'Tidak dapat menghubungi server untuk memverifikasi simulator development.',
    }
  }
}

export async function resetPremiumDevBackend() {
  const user = getCurrentUser()
  const token = getAuthToken()
  if (!user?.email || !token) {
    return {
      success: false,
      code: 'AUTH_REQUIRED',
      message: 'Silakan masuk terlebih dahulu.',
    }
  }

  try {
    const resp = await fetch(`${API_BASE_URL}/api/payment/dev-reset-premium`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
    })
    const data = await resp.json()
    if (resp.ok && data?.success && data?.stats) {
      applyAuthoritativePaymentStatsFromServer(user.email, data.stats, null)
    }
    return data
  } catch (_) {
    return {
      success: false,
      code: 'NETWORK_ERROR',
      message: 'Tidak dapat menghubungi server untuk mereset status Premium.',
    }
  }
}

// Fungsi mutasi langsung di sisi klien dinonaktifkan demi mencegah manipulasi status Premium & tiket lewat console/localStorage
export function activatePremiumPlan() {
  return {
    success: false,
    code: 'CLIENT_MUTATION_BLOCKED',
    message: 'Aktivasi paket Premium wajib melalui verifikasi pembayaran Midtrans di server.',
  }
}

export function cancelPremiumPlan() {
  return {
    success: false,
    code: 'CLIENT_MUTATION_BLOCKED',
    message: 'Reset status Premium hanya dapat dijalankan melalui endpoint server mode development/testing.',
  }
}

export const TICKET_PACKS = [
  {
    id: 'pack_3',
    name: 'Paket 3 Tiket Blind Box',
    tickets: 3,
    bonusXp: 15,
    price: 'Rp 3.000',
    priceAmount: 3000,
    badge: 'Hemat',
    desc: 'Tambahan 3 tiket instan untuk membuka Mystery Blind Box kapan saja.',
  },
  {
    id: 'pack_8',
    name: 'Paket 8 Tiket Blind Box',
    tickets: 8,
    bonusXp: 40,
    price: 'Rp 6.000',
    priceAmount: 6000,
    badge: 'Populer',
    desc: 'Peluang lebih besar mengumpulkan koleksi figure 3D dan tema spesial.',
  },
  {
    id: 'pack_20',
    name: 'Paket 20 Tiket Blind Box',
    tickets: 20,
    bonusXp: 100,
    price: 'Rp 12.000',
    priceAmount: 12000,
    badge: 'Kolektor',
    desc: 'Paket tiket maksimal untuk berburu seluruh koleksi Blind Box.',
  },
]

export function purchaseTicketPack() {
  return {
    success: false,
    code: 'CLIENT_MUTATION_BLOCKED',
    message: 'Pembelian paket tiket tambahan wajib melalui verifikasi pembayaran di server.',
  }
}

// Pencatatan penyelesaian tugas secara utuh (Update Soal Selesai, Streak, XP, Tiket, Badge, & Riwayat)
export function recordTaskCompletion(email, task, earnedXp = 80, earnedTickets = 1) {
  if (!email || !task) return

  const stats = getUserStats(email)
  const wasAlreadyCompleted = task.status === 'Selesai'

  const qCount = Number(task.questionCount) || 10
  const correctCount = task.questions
    ? task.questions.filter((q) => q.isCorrect).length
    : Math.round(((task.userScore || 80) / 100) * qCount)

  const finalXp = stats.isPremium ? earnedXp * 2 : earnedXp
  const finalTickets = stats.isPremium ? earnedTickets + 1 : earnedTickets

  if (!wasAlreadyCompleted) {
    const prevFirstStep = stats.badges?.find((b) => b.id === 'first_step')?.unlocked
    const prevProblemSolver = stats.badges?.find((b) => b.id === 'problem_solver')?.unlocked

    stats.soalSelesai = (stats.soalSelesai || 0) + correctCount
    stats.completedLatihan = (stats.completedLatihan || 0) + 1
    stats.activityMonth = (stats.activityMonth || 0) + 1
    if ((stats.streak || 0) === 0) {
      stats.streak = 1
    }
    stats.xp = (stats.xp || 0) + finalXp
    stats.xpMonth = (stats.xpMonth || 0) + finalXp
    stats.tickets = (stats.tickets || 0) + finalTickets

    saveUserStats(email, stats)

    const timeStr = new Date().toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
    })

    // Tambahkan ke Riwayat Belajar
    addHistoryItem(email, {
      type: 'task',
      title: `Menyelesaikan ${task.fileName || task.name}`,
      subtitle: `${qCount} soal | ${correctCount} benar | ${timeStr}`,
      badgeText: `+${finalXp} XP`,
      badgeClass: 'bg-[#E1F7E9] text-[#16A34A]',
      hasAction: true,
      taskId: task.id,
    })

    // Cek apakah badge First Step baru saja terbuka
    const newBadges = evaluateBadges(stats)
    const nowFirstStep = newBadges.find((b) => b.id === 'first_step')?.unlocked
    const nowProblemSolver = newBadges.find((b) => b.id === 'problem_solver')?.unlocked

    if (!prevFirstStep && nowFirstStep) {
      addHistoryItem(email, {
        type: 'badge',
        title: 'Badge baru: First Step',
        subtitle: `Selesaikan 1 Latihan | ${timeStr}`,
        badgeText: 'Badge',
        badgeClass: 'bg-[#F0E6FF] text-[#7C3AED]',
        hasAction: false,
      })
    }
    if (!prevProblemSolver && nowProblemSolver) {
      addHistoryItem(email, {
        type: 'badge',
        title: 'Badge baru: Problem Solver',
        subtitle: `Selesaikan 50 soal | ${timeStr}`,
        badgeText: 'Badge',
        badgeClass: 'bg-[#F0E6FF] text-[#7C3AED]',
        hasAction: false,
      })
    }
  }
}

// 10 Soal Basis Data sesuai Figma Desktop 10, 13, 14, 15
export const DEFAULT_DATABASE_QUESTIONS = [
  {
    id: 1,
    question: 'Apa kepanjangan dari SQL?',
    userAnswer: 'Structured Query Language',
    correctAnswer: 'Structured Query Language',
    isCorrect: true,
    points: 10,
    explanation:
      'SQL adalah bahasa standar untuk berkomunikasi dengan basis data relasional. Dengan SQL, kamu bisa mengambil, menambah, mengubah, dan menghapus data yang tersimpan di dalam tabel.',
    exampleCode: "SELECT nama\nFROM siswa\nWHERE kelas = '10A';",
    exampleCaption: 'Perintah ini meminta nama semua siswa yang ada di kelas 10A.',
    terms: [
      { name: 'Basis data relasional', desc: 'Data disimpan dalam tabel yang saling berhubungan.' },
      { name: 'Query', desc: 'Perintah yang kamu tulis untuk meminta atau mengubah data.' },
      { name: 'Tabel', desc: 'Kumpulan baris dan kolom tempat data disimpan.' },
    ],
    memoryTip:
      'SQL dibaca "es-kiu-el" atau "sikuel". Ingat tiga kata: Structured (terstruktur), Query (permintaan), Language (bahasa).',
  },
  {
    id: 2,
    question: 'Perintah SQL untuk mengambil data dari tabel?',
    userAnswer: 'SELECT',
    correctAnswer: 'SELECT',
    isCorrect: true,
    points: 10,
    explanation:
      'Perintah SELECT digunakan untuk memilih atau mengambil data dari satu atau beberapa tabel dalam basis data.',
    exampleCode: 'SELECT * FROM produk;',
    exampleCaption: 'Perintah ini mengambil seluruh baris dan kolom dari tabel produk.',
    terms: [
      { name: 'SELECT', desc: 'Perintah utama pengambilan data (DQL - Data Query Language).' },
    ],
    memoryTip: "Ingat kata 'Select' dalam bahasa Inggris yang artinya 'Pilih'.",
  },
  {
    id: 3,
    question: 'Apa fungsi utama primary key pada sebuah tabel?',
    userAnswer: 'Menyimpan data dalam jumlah besar',
    correctAnswer: 'Mengidentifikasi setiap baris data secara unik',
    isCorrect: false,
    hint: 'Belum tepat. Mau coba perbaiki dulu?',
    points: 10,
    explanation:
      'Primary key adalah kolom atau kombinasi kolom yang secara unik mengidentifikasi setiap baris (record) dalam sebuah tabel, sehingga tidak boleh ada nilai duplikat maupun NULL.',
    exampleCode: 'CREATE TABLE mahasiswa (\n  nim VARCHAR(10) PRIMARY KEY,\n  nama VARCHAR(50)\n);',
    exampleCaption: 'Kolom nim dijadikan primary key sehingga tiap mahasiswa memiliki identitas unik.',
    terms: [
      { name: 'Primary Key', desc: 'Kunci utama unik untuk setiap baris data tabel.' },
      { name: 'Unique', desc: 'Tidak boleh ada nilai yang sama dalam satu kolom.' },
    ],
    memoryTip:
      'Primary = Utama, Key = Kunci. Kunci utama yang membuat tiap baris tidak ada kembarannya.',
  },
  {
    id: 4,
    question: 'Relasi antara satu pelanggan dan banyak pesanan disebut?',
    userAnswer: 'One-to-Many',
    correctAnswer: 'One-to-Many',
    isCorrect: true,
    points: 10,
    explanation:
      'Relasi One-to-Many terjadi ketika satu baris pada tabel A dapat berhubungan dengan banyak baris pada tabel B, tetapi satu baris pada tabel B hanya berhubungan dengan satu baris pada tabel A.',
    exampleCode: '-- 1 Pelanggan -> Banyak Pesanan\nSELECT * FROM pesanan WHERE id_pelanggan = 1;',
    exampleCaption: 'Satu akun pembeli bisa melakukan puluhan transaksi pesanan.',
    terms: [
      { name: 'Kardinalitas', desc: 'Derajat relasi antar entitas (1:1, 1:N, M:N).' },
    ],
    memoryTip: '1 orang belanja banyak barang di keranjang = One to Many.',
  },
  {
    id: 5,
    question: 'Perintah untuk menghapus tabel beserta isinya?',
    userAnswer: 'DROP TABLE',
    correctAnswer: 'DROP TABLE',
    isCorrect: true,
    points: 10,
    explanation:
      'DROP TABLE menghapus struktur tabel beserta seluruh data di dalamnya secara permanen dari basis data.',
    exampleCode: 'DROP TABLE nilai_lama;',
    exampleCaption: 'Tabel nilai_lama akan hilang permanen beserta strukturnya.',
    terms: [
      { name: 'DROP', desc: 'Perintah DDL untuk menghapus objek basis data.' },
    ],
    memoryTip: 'Bedakan: DELETE menghapus isi baris, DROP menghapus sampai meja tabelnya roboh.',
  },
  {
    id: 6,
    question: 'Apa tujuan utama normalisasi basis data?',
    userAnswer: 'Mengurangi redundansi data',
    correctAnswer: 'Mengurangi redundansi data',
    isCorrect: true,
    points: 10,
    explanation:
      'Normalisasi bertujuan untuk meminimalkan duplikasi (redundansi) data dan menghindari anomali saat insert, update, dan delete.',
    exampleCode: '-- Bentuk normal 1NF, 2NF, 3NF, BCNF\n-- Memecah data redundant ke tabel relasi terpisah',
    exampleCaption: 'Membagi tabel besar menjadi tabel-tabel kecil yang saling berelasi logis.',
    terms: [
      { name: 'Redundansi', desc: 'Data berulang yang memboroskan ruang dan memicu ketidakkonsistenan.' },
    ],
    memoryTip: 'Normalisasi = Membuat basis data normal, rapi, dan bebas data ganda.',
  },
  {
    id: 7,
    question: 'Fungsi agregat untuk menghitung jumlah baris?',
    userAnswer: 'SUM()',
    correctAnswer: 'COUNT()',
    isCorrect: false,
    hint: 'Masih belum tepat. Coba sekali lagi!',
    points: 10,
    explanation:
      'COUNT() adalah fungsi agregat yang menghitung total jumlah baris data, sedangkan SUM() menjumlahkan nilai angka pada kolom tertentu.',
    exampleCode: 'SELECT COUNT(*) FROM siswa;',
    exampleCaption: 'Menghitung berapa banyak total siswa yang terdaftar.',
    terms: [
      { name: 'Fungsi Agregat', desc: 'Fungsi kalkulasi pada kumpulan nilai yang menghasilkan nilai tunggal.' },
    ],
    memoryTip: 'Count = Menghitung kuantitas/banyaknya. Sum = Menjumlahkan nominal/angka.',
  },
  {
    id: 8,
    question: 'Klausa SQL untuk memfilter hasil query?',
    userAnswer: 'WHERE',
    correctAnswer: 'WHERE',
    isCorrect: true,
    points: 10,
    explanation:
      'Klausa WHERE digunakan untuk memfilter baris yang memenuhi kondisi spesifik yang ditentukan.',
    exampleCode: 'SELECT * FROM produk WHERE harga < 50000;',
    exampleCaption: 'Menyaring hanya produk yang harganya di bawah Rp 50.000.',
    terms: [
      { name: 'WHERE', desc: 'Penyaring baris data berdasarkan kriteria logika.' },
    ],
    memoryTip: "Where = 'Di mana' kondisi tertentu terpenuhi.",
  },
  {
    id: 9,
    question: 'Foreign key digunakan untuk apa?',
    userAnswer: 'Menghubungkan dua tabel',
    correctAnswer: 'Menghubungkan dua tabel',
    isCorrect: true,
    points: 10,
    explanation:
      'Foreign key adalah kolom pada satu tabel yang merujuk pada Primary Key tabel lain untuk menjaga integritas referensial antar relasi.',
    exampleCode: 'FOREIGN KEY (id_pengguna) REFERENCES Pengguna(id_pengguna)',
    exampleCaption: 'Menghubungkan catatan tugas ke entitas pengguna yang membuatnya.',
    terms: [
      { name: 'Foreign Key', desc: 'Kunci tamu penghubung relasi tabel referensi.' },
    ],
    memoryTip: 'Foreign = Asing/tamu yang bertamu ke tabel lain untuk bersalaman (menghubungkan).',
  },
  {
    id: 10,
    question: 'Perintah untuk menambahkan data baru ke tabel?',
    userAnswer: 'INSERT INTO',
    correctAnswer: 'INSERT INTO',
    isCorrect: true,
    points: 10,
    explanation:
      'Perintah INSERT INTO digunakan untuk menyisipkan baris rekaman baru ke dalam tabel.',
    exampleCode: "INSERT INTO kelas (nama_kelas) VALUES ('IF-10');",
    exampleCaption: 'Menambahkan record kelas baru bernama IF-10.',
    terms: [
      { name: 'INSERT INTO', desc: 'Perintah DML untuk memasukkan data baru.' },
    ],
    memoryTip: 'Insert = Masukkan ke dalam tabel.',
  },
]

// User Tasks management (Terisolasi penuh per email!)
export function getTaskKey(email) {
  const normalized = email ? email.trim().toLowerCase() : 'guest'
  return `equestTasks_${encodeURIComponent(normalized)}`
}

export function initNewUserTasks(email) {
  const key = getTaskKey(email)
  const existing = readStorage(key, null)

  // Jika akun ini sudah punya daftar tugas tersimpan, JANGAN DI-RESET!
  if (Array.isArray(existing)) {
    return existing
  }

  if (isDemoAccount(email)) {
    const demoTasks = [
      {
        id: 1,
        name: 'soal_latihan.pdf',
        fileName: 'soal_latihan.pdf',
        fileSize: '245 KB',
        fileType: 'PDF',
        questionCount: 10,
        uploadDate: '12 Okt 2026',
        status: 'Sedang Dikerjakan',
        remainingAttempts: 2,
        questions: DEFAULT_DATABASE_QUESTIONS,
        userScore: 80,
      },
      {
        id: 2,
        name: 'Pemrograman_Modul 2.png',
        fileName: 'Pemrograman_Modul 2.png',
        fileSize: '1.2 MB',
        fileType: 'PNG',
        questionCount: 5,
        uploadDate: '10 Okt 2026',
        status: 'Selesai',
        userScore: 100,
        questions: DEFAULT_DATABASE_QUESTIONS.slice(0, 5),
      },
      {
        id: 3,
        name: 'Basis Data _Latihan.jpg',
        fileName: 'Basis Data _Latihan.jpg',
        fileSize: '820 KB',
        fileType: 'JPG',
        questionCount: 8,
        uploadDate: '8 Okt 2026',
        status: 'Sedang Dikerjakan',
        remainingAttempts: 3,
        questions: DEFAULT_DATABASE_QUESTIONS.slice(0, 8),
      },
      {
        id: 4,
        name: 'Matematika_UTS.png',
        fileName: 'Matematika_UTS.png',
        fileSize: '2.1 MB',
        fileType: 'PNG',
        questionCount: 10,
        uploadDate: '5 Okt 2026',
        status: 'Sedang Dikerjakan',
        remainingAttempts: 2,
        questions: DEFAULT_DATABASE_QUESTIONS,
      },
      {
        id: 5,
        name: 'JaringanKomputer_Kuis.pdf',
        fileName: 'JaringanKomputer_Kuis.pdf',
        fileSize: '340 KB',
        fileType: 'PDF',
        questionCount: 5,
        uploadDate: '1 Okt 2026',
        status: 'Selesai',
        userScore: 80,
        questions: DEFAULT_DATABASE_QUESTIONS.slice(0, 5),
      },
    ]
    writeStorage(key, demoTasks)
    return demoTasks
  }

  // Akun baru yang belum pernah upload tugas: daftar tugas kosong!
  const emptyTasks = []
  writeStorage(key, emptyTasks)
  return emptyTasks
}

export function getUserTasks(email) {
  if (!email) return []
  const key = getTaskKey(email)
  const tasks = readStorage(key, null)

  if (tasks === null) {
    return initNewUserTasks(email)
  }

  return Array.isArray(tasks) ? tasks : []
}

export function saveUserTasks(email, tasks) {
  if (!email) return
  const key = getTaskKey(email)
  writeStorage(key, tasks)
  syncAccountToServer(email)
}

export function updateTask(email, taskId, updates) {
  if (!email) return null
  const tasks = getUserTasks(email)
  const index = tasks.findIndex((t) => String(t.id) === String(taskId))
  if (index !== -1) {
    tasks[index] = { ...tasks[index], ...updates }
    saveUserTasks(email, tasks)
    return tasks[index]
  }
  return null
}

export function deleteTask(email, taskId) {
  if (!email) return []
  const tasks = getUserTasks(email)
  const filtered = tasks.filter((t) => String(t.id) !== String(taskId))
  saveUserTasks(email, filtered)
  return filtered
}

/**
 * Menghapus satu tugas milik pengguna yang sedang login langsung melalui endpoint MySQL
 * `DELETE /api/tasks/:taskId` (terlindungi JWT). Jika server/database gagal, data lokal
 * TIDAK diubah sehingga tidak pernah terjadi penghapusan palsu di tampilan.
 */
export async function deleteTaskFromBackend(taskId) {
  const user = getCurrentUser()
  const token = getAuthToken()
  const normalized = user?.email ? user.email.trim().toLowerCase() : ''

  if (!normalized || !token) {
    return {
      success: false,
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Sesi login berakhir. Silakan masuk kembali untuk mengelola tugas.',
    }
  }

  try {
    // Pastikan setiap unggahan tugas yang baru saja disimpan selesai tersinkron ke MySQL terlebih dahulu
    if (currentAccountSyncPromise) {
      await currentAccountSyncPromise.catch(() => {})
    }

    const resp = await fetch(
      `${API_BASE_URL}/api/tasks/${encodeURIComponent(String(taskId).trim())}`,
      {
        method: 'DELETE',
        headers: {
          ...getAuthHeaders(),
        },
      }
    )

    if (resp.status === 401) {
      logoutUser()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('equest-auth-expired', { detail: 'expired' }))
      }
      return {
        success: false,
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'Sesi login telah berakhir. Silakan login kembali.',
      }
    }

    const data = await resp.json().catch(() => null)
    if (!resp.ok || !data?.success) {
      return {
        success: false,
        status: resp.status,
        code: data?.code || 'DELETE_FAILED',
        message:
          data?.message ||
          'Gagal menghapus tugas karena gangguan server atau basis data. Data tugasmu tetap aman.',
      }
    }

    const updatedTasks = Array.isArray(data.tasks)
      ? data.tasks
      : getUserTasks(normalized).filter((t) => String(t.id) !== String(taskId))

    writeStorage(getTaskKey(normalized), updatedTasks)

    // Sinkronkan cache riwayat lokal: putuskan tombol Lihat Hasil untuk tugas yang telah dihapus tanpa menghapus riwayat XP
    const localHistory = readStorage(getHistoryKey(normalized), null)
    if (Array.isArray(localHistory)) {
      const cleanedHistory = localHistory.map((grp) => ({
        ...grp,
        items: Array.isArray(grp.items)
          ? grp.items.map((it) => {
              if (it && String(it.taskId) === String(taskId)) {
                const copy = { ...it, hasAction: false }
                delete copy.taskId
                return copy
              }
              return it
            })
          : [],
      }))
      writeStorage(getHistoryKey(normalized), cleanedHistory)
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('equest-tasks-updated'))
      window.dispatchEvent(new Event('equest-stats-updated'))
    }

    return {
      success: true,
      tasks: updatedTasks,
      remainingCount: updatedTasks.length,
      deletedTaskName: data.deletedTaskName || 'Tugas',
      message: data.message || 'Tugas berhasil dihapus.',
    }
  } catch (_) {
    return {
      success: false,
      status: 0,
      code: 'NETWORK_OR_DB_ERROR',
      message:
        'Tidak dapat menghubungi server untuk menghapus tugas. Periksa koneksi dan coba kembali.',
    }
  }
}

// Riwayat Belajar per Pengguna
export function getHistoryKey(email) {
  const normalized = email ? email.trim().toLowerCase() : 'guest'
  return `equestHistory_${encodeURIComponent(normalized)}`
}

export const DEMO_HISTORY_GROUPS = [
  {
    dateLabel: '12 Okt 2026',
    dayName: 'Senin',
    items: [
      {
        id: 1,
        type: 'task',
        title: 'Menyelesaikan soal_latihan.pdf',
        subtitle: '10 soal | 8 benar | 14.20',
        badgeText: '+40 XP',
        badgeClass: 'bg-[#E1F7E9] text-[#16A34A]',
        hasAction: true,
        taskId: 1,
      },
      {
        id: 2,
        type: 'box',
        title: 'Membuka Blind Box',
        subtitle: 'Hadiah: +50 XP | 13.05',
        badgeText: '-1 Tiket',
        badgeClass: 'bg-[#DDF0FD] text-[#2D6BE4]',
        hasAction: false,
      },
    ],
  },
  {
    dateLabel: '10 Okt 2026',
    dayName: 'Sabtu',
    items: [
      {
        id: 3,
        type: 'task',
        title: 'Menyelesaikan Pemrograman_Modul 2.png',
        subtitle: '5 soal | 5 benar | 19.42',
        badgeText: '+25 XP',
        badgeClass: 'bg-[#E1F7E9] text-[#16A34A]',
        hasAction: true,
        taskId: 2,
      },
      {
        id: 4,
        type: 'badge',
        title: 'Badge baru: 7 Days Streak',
        subtitle: 'Belajar 7 hari berturut-turut | 19.43',
        badgeText: 'Badge',
        badgeClass: 'bg-[#F0E6FF] text-[#7C3AED]',
        hasAction: false,
      },
    ],
  },
  {
    dateLabel: '1 Okt 2026',
    dayName: 'Kamis',
    items: [
      {
        id: 5,
        type: 'task',
        title: 'Menyelesaikan JaringanKomputer_Kuis.pdf',
        subtitle: '5 soal | 4 benar | 16.30',
        badgeText: '+20 XP',
        badgeClass: 'bg-[#E1F7E9] text-[#16A34A]',
        hasAction: true,
        taskId: 5,
      },
    ],
  },
]

export function initNewUserHistory(email) {
  const key = getHistoryKey(email)
  const existing = readStorage(key, null)

  // Jika akun ini sudah punya riwayat tersimpan, JANGAN DI-RESET!
  if (Array.isArray(existing)) {
    return existing
  }

  if (isDemoAccount(email)) {
    writeStorage(key, DEMO_HISTORY_GROUPS)
    return DEMO_HISTORY_GROUPS
  }
  const emptyHistory = []
  writeStorage(key, emptyHistory)
  return emptyHistory
}

export function getUserHistory(email) {
  if (!email) return []
  const key = getHistoryKey(email)
  const saved = readStorage(key, null)
  if (saved === null) {
    return initNewUserHistory(email)
  }
  return Array.isArray(saved) ? saved : []
}

export function addHistoryItem(email, item) {
  if (!email) return
  const groups = getUserHistory(email)
  const now = new Date()
  const dateLabel = now.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
  const dayName = now.toLocaleDateString('id-ID', { weekday: 'long' })

  let todayGroup = groups.find((g) => g.dateLabel === dateLabel)
  if (!todayGroup) {
    todayGroup = {
      dateLabel,
      dayName,
      items: [],
    }
    groups.unshift(todayGroup)
  }

  todayGroup.items.unshift({
    id: Date.now() + Math.random(),
    ...item,
  })

  writeStorage(getHistoryKey(email), groups)
  syncAccountToServer(email)
}

// ============================================================================
// SMART QUESTION PARSER, SOLVER, & ANSWER EVALUATOR
// Memastikan soal yang diketik pengguna selalu menghasilkan jawaban yang sesuai
// dengan soal yang ditanyakan (tidak pernah tertukar dengan soal lain!)
// ============================================================================

const KNOWLEDGE_BASE_QA = [
  {
    keywords: ['kepanjangan', 'sql'],
    mustInclude: ['sql'],
    correctAnswer: 'Structured Query Language',
    explanation:
      'SQL (Structured Query Language) adalah bahasa standar yang digunakan untuk mengakses, memanipulasi, dan mengelola data dalam basis data relasional (RDBMS).',
    exampleCode: "SELECT nama, nim FROM mahasiswa WHERE prodi = 'Informatika';",
    exampleCaption: 'Contoh query SQL untuk menampilkan mahasiswa program studi Informatika.',
    terms: [
      { name: 'Structured Query Language', desc: 'Bahasa deklaratif standar untuk basis data relasional.' },
      { name: 'RDBMS', desc: 'Relational Database Management System seperti MySQL dan PostgreSQL.' },
    ],
    memoryTip: 'Ingat 3 kata kunci SQL: Structured (Terstruktur), Query (Permintaan), Language (Bahasa).',
  },
  {
    keywords: ['perintah', 'sql', 'ambil', 'mengambil', 'menampilkan', 'data'],
    mustInclude: ['sql'],
    correctAnswer: 'SELECT',
    explanation:
      'Perintah SELECT termasuk dalam DQL (Data Query Language) yang berfungsi mengambil dan menampilkan data dari satu atau lebih tabel.',
    exampleCode: 'SELECT * FROM produk;',
    exampleCaption: 'Mengambil seluruh kolom dan baris dari tabel produk.',
    terms: [
      { name: 'SELECT', desc: 'Perintah utama untuk membaca atau mengambil data dari tabel.' },
    ],
    memoryTip: "Select artinya 'Pilih' — memilih data yang ingin ditampilkan.",
  },
  {
    keywords: ['primary key', 'kunci utama'],
    mustInclude: ['primary'],
    correctAnswer: 'Mengidentifikasi setiap baris data secara unik',
    explanation:
      'Primary Key adalah atribut atau kolom yang nilainya bersifat unik (tidak boleh sama/duplikat) dan tidak boleh kosong (NOT NULL) untuk membedakan setiap record pada tabel.',
    exampleCode: 'CREATE TABLE pengguna (\n  id_pengguna INT PRIMARY KEY,\n  email VARCHAR(150) UNIQUE\n);',
    exampleCaption: 'Kolom id_pengguna menjadi identitas unik tiap baris.',
    terms: [
      { name: 'Primary Key', desc: 'Identitas unik utama pada setiap baris tabel.' },
      { name: 'NOT NULL & UNIQUE', desc: 'Syarat mutlak Primary Key: wajib terisi dan tidak boleh ganda.' },
    ],
    memoryTip: 'Seperti NIM mahasiswa: setiap orang pasti punya 1 nomor unik dan tidak mungkin kembar.',
  },
  {
    keywords: ['foreign key', 'kunci tamu', 'kunci asing'],
    mustInclude: ['foreign'],
    correctAnswer: 'Menghubungkan dua tabel yang saling berelasi',
    explanation:
      'Foreign Key adalah atribut pada satu tabel yang merujuk ke Primary Key di tabel lain untuk menjaga integritas referensial antar tabel.',
    exampleCode: 'FOREIGN KEY (id_pengguna) REFERENCES Pengguna(id_pengguna)',
    exampleCaption: 'Menghubungkan tabel Tugas ke tabel Pengguna.',
    terms: [
      { name: 'Foreign Key', desc: 'Kunci penghubung relasi antar tabel dalam basis data.' },
    ],
    memoryTip: 'Foreign Key adalah jembatan penghubung dari tabel anak ke tabel induk.',
  },
  {
    keywords: ['normalisasi', 'basis data', 'database'],
    mustInclude: ['normalisasi'],
    correctAnswer: 'Mengurangi redundansi (duplikasi) data dan mencegah anomali',
    explanation:
      'Normalisasi adalah proses pengorganisasian struktur tabel dalam basis data (1NF, 2NF, 3NF, BCNF) agar bebas dari pengulangan data yang tidak perlu serta menghindari anomali insert, update, dan delete.',
    exampleCode: '-- Memisahkan tabel Transaksi dan tabel Pelanggan agar nama pelanggan tidak ditulis berulang',
    exampleCaption: 'Struktur tabel menjadi efisien dan konsisten.',
    terms: [
      { name: 'Redundansi Data', desc: 'Pengulangan data yang sama di banyak tempat.' },
      { name: 'Anomali', desc: 'Masalah ketidakkonsistenan saat mengubah atau menghapus data.' },
    ],
    memoryTip: 'Normalisasi = Merapikan tabel supaya tidak ada data yang dobel-dobel.',
  },
  {
    keywords: ['algoritma'],
    mustInclude: ['algoritma'],
    correctAnswer: 'Urutan langkah-langkah logis dan sistematis untuk menyelesaikan suatu masalah',
    explanation:
      'Algoritma adalah rangkaian instruksi yang terstruktur, jelas, dan berhingga untuk memecahkan suatu permasalahan atau mencapai tujuan tertentu dalam komputasi.',
    exampleCode: '1. Mulai\n2. Masukkan nilai panjang dan lebar\n3. Hitung Luas = panjang * lebar\n4. Tampilkan Luas\n5. Selesai',
    exampleCaption: 'Contoh algoritma berurutan untuk menghitung luas persegi panjang.',
    terms: [
      { name: 'Input & Output', desc: 'Data masukan yang diproses menjadi hasil keluaran.' },
      { name: 'Finiteness', desc: 'Algoritma harus berhenti setelah sejumlah langkah terbatas.' },
    ],
    memoryTip: 'Bayangkan algoritma seperti resep memasak: ada bahan (input) dan urutan langkah pasti sampai masakan jadi (output).',
  },
  {
    keywords: ['variabel', 'pemrograman'],
    mustInclude: ['variabel'],
    correctAnswer: 'Wadah atau tempat di memori untuk menyimpan nilai data yang dapat berubah',
    explanation:
      'Variabel adalah penanda identitas di dalam kode program yang digunakan untuk menampung suatu nilai (angka, teks, boolean) agar dapat dipanggil dan dimanipulasi kembali.',
    exampleCode: "let namaSiswa = 'Diva';\nlet skor = 100;",
    exampleCaption: 'Mendeklarasikan variabel namaSiswa dan skor.',
    terms: [
      { name: 'Deklarasi', desc: 'Proses memperkenalkan nama variabel ke dalam program.' },
      { name: 'Assignment', desc: 'Proses mengisi nilai ke dalam variabel menggunakan tanda =.' },
    ],
    memoryTip: 'Variabel itu seperti kotak berlabel nama yang bisa diisi barang di dalamnya.',
  },
  {
    keywords: ['tipe data'],
    mustInclude: ['tipe data'],
    correctAnswer: 'Klasifikasi jenis nilai yang dapat disimpan dalam variabel (seperti Integer, Float, String, Boolean)',
    explanation:
      'Tipe data menentukan jenis nilai yang disimpan pada memori serta operasi apa saja yang dapat dilakukan terhadap nilai tersebut, misalnya Integer (bilangan bulat), Float/Double (desimal), String (teks), dan Boolean (true/false).',
    exampleCode: 'int umur = 20;          // Integer\nfloat ipk = 3.85;       // Float\nstring prodi = "IF";    // String\nbool lulus = true;      // Boolean',
    exampleCaption: 'Empat tipe data dasar yang paling sering digunakan dalam pemrograman.',
    terms: [
      { name: 'Integer & Float', desc: 'Tipe data numerik untuk bilangan bulat dan bilangan pecahan.' },
      { name: 'String & Boolean', desc: 'Tipe data teks karakter dan nilai logika benar/salah.' },
    ],
    memoryTip: 'Ingat 4 sekawan: Int (Angka bulat), Float (Desimal), String (Teks), Bool (Benar/Salah).',
  },
  {
    keywords: ['array', 'larik'],
    mustInclude: ['array'],
    correctAnswer: 'Struktur data yang menyimpan kumpulan elemen bertipe sama dalam satu variabel berindeks',
    explanation:
      'Array (larik) memungkinkan kita menyimpan banyak nilai sekaligus dalam satu variabel yang diakses menggunakan nomor indeks (dimulai dari indeks 0).',
    exampleCode: "const buah = ['Apel', 'Jeruk', 'Mangga'];\nconsole.log(buah[0]); // Output: Apel",
    exampleCaption: 'Mengakses elemen pertama array menggunakan indeks ke-0.',
    terms: [
      { name: 'Indeks (Index)', desc: 'Nomor urut posisi elemen di dalam array, dimulai dari 0.' },
      { name: 'Elemen', desc: 'Nilai data yang tersimpan di dalam tiap slot array.' },
    ],
    memoryTip: 'Array seperti deretan loker bernomor urut mulai dari loker nomor 0.',
  },
  {
    keywords: ['perulangan', 'loop', 'for', 'while'],
    mustInclude: [],
    correctAnswer: 'Struktur kontrol untuk mengeksekusi blok kode secara berulang selama kondisi terpenuhi',
    explanation:
      'Perulangan (looping) seperti for, while, dan do-while digunakan untuk menjalankan instruksi yang sama berkali-kali secara otomatis tanpa harus menulis kode berulang-ulang.',
    exampleCode: 'for (let i = 1; i <= 5; i++) {\n  console.log("Langkah ke-" + i);\n}',
    exampleCaption: 'Mencetak teks sebanyak 5 kali dari 1 sampai 5.',
    terms: [
      { name: 'For Loop', desc: 'Perulangan dengan jumlah iterasi yang sudah diketahui jelas (counted loop).' },
      { name: 'While Loop', desc: 'Perulangan berdasarkan kondisi logika (uncounted loop).' },
    ],
    memoryTip: 'For = Ulangi sekian kali. While = Ulangi terus selama syaratnya masih benar.',
  },
  {
    keywords: ['percabangan', 'if', 'else', 'switch'],
    mustInclude: [],
    correctAnswer: 'Struktur kontrol untuk mengambil keputusan berdasarkan kondisi benar (true) atau salah (false)',
    explanation:
      'Percabangan (conditional statement) mengarahkan alur program untuk memilih blok instruksi mana yang harus dijalankan berdasarkan evaluasi syarat logika tertentu.',
    exampleCode: 'if (nilai >= 80) {\n  status = "Lulus Memuaskan";\n} else {\n  status = "Perlu Belajar Lagi";\n}',
    exampleCaption: 'Program mengecek apakah nilai mencapai minimal 80.',
    terms: [
      { name: 'Kondisi Boolean', desc: 'Ekspresi perbandingan yang menghasilkan nilai true atau false.' },
    ],
    memoryTip: 'If-Else persis seperti persimpangan jalan: Jika syarat terpenuhi belok kanan, jika tidak belok kiri.',
  },
  {
    keywords: ['html'],
    mustInclude: ['html'],
    correctAnswer: 'HyperText Markup Language, bahasa markup standar untuk menyusun struktur halaman web',
    explanation:
      'HTML (HyperText Markup Language) digunakan untuk membangun kerangka dasar halaman web menggunakan elemen tag seperti heading, paragraf, gambar, tabel, dan tautan.',
    exampleCode: '<h1>Selamat Datang di EQuest</h1>\n<p>Belajar jadi lebih seru bersama AI.</p>',
    exampleCaption: 'Contoh elemen judul (h1) dan paragraf (p) pada HTML.',
    terms: [
      { name: 'Tag & Elemen', desc: 'Penanda struktur dokumen web seperti <div>, <h1>, dan <p>.' },
    ],
    memoryTip: 'HTML adalah kerangka tulang halaman web, CSS adalah pakaiannya, dan JavaScript adalah otot penggeraknya.',
  },
  {
    keywords: ['css'],
    mustInclude: ['css'],
    correctAnswer: 'Cascading Style Sheets, bahasa untuk mengatur tampilan dan tata letak halaman web',
    explanation:
      'CSS (Cascading Style Sheets) berfungsi mempercantik tampilan elemen HTML seperti mengatur warna, ukuran font, jarak margin/padding, hingga layout responsif (Flexbox & Grid).',
    exampleCode: '.card {\n  background-color: #D8EDFB;\n  border-radius: 16px;\n  padding: 20px;\n}',
    exampleCaption: 'Mengatur warna latar biru muda dan sudut membulat pada elemen .card.',
    terms: [
      { name: 'Selector & Property', desc: 'Target elemen HTML yang dipilih beserta aturan gaya visualnya.' },
    ],
    memoryTip: 'CSS = Desainer interior yang memberi warna dan tata letak pada kerangka HTML.',
  },
  {
    keywords: ['sdlc', 'software development life cycle'],
    mustInclude: ['sdlc'],
    correctAnswer: 'Siklus hidup pengembangan perangkat lunak mulai dari perencanaan, analisis, desain, implementasi, pengujian, hingga pemeliharaan',
    explanation:
      'SDLC (Software Development Life Cycle) adalah tahapan sistematis dalam membangun perangkat lunak berkualitas tinggi agar sesuai kebutuhan pengguna dan selesai tepat waktu.',
    exampleCode: 'Planning -> Analysis (SRS) -> Design (SDD) -> Implementation (Coding) -> Testing -> Maintenance',
    exampleCaption: 'Enam tahapan utama dalam siklus pengembangan perangkat lunak (SDLC).',
    terms: [
      { name: 'SRS', desc: 'Software Requirements Specification (dokumen spesifikasi kebutuhan).' },
      { name: 'SDD', desc: 'Software Design Document (dokumen perancangan arsitektur & basis data).' },
    ],
    memoryTip: 'Ingat urutan: Rencanakan -> Analisis -> Desain -> Ngoding -> Uji Coba -> Rawat.',
  },
  {
    keywords: ['srs', 'software requirements specification'],
    mustInclude: ['srs'],
    correctAnswer: 'Software Requirements Specification, dokumen spesifikasi kebutuhan fungsional dan non-fungsional perangkat lunak',
    explanation:
      'SRS mendeskripsikan secara rinci apa saja fitur yang harus dimiliki sistem (Functional Requirements) serta batasan kualitas operasionalnya (Non-Functional Requirements) sebelum sistem dikodekan.',
    exampleCode: 'FR-01: Sistem dapat menerima unggahan file soal PDF/JPG\nNFR-01: Waktu respons sistem maksimal 5 detik',
    exampleCaption: 'Contoh penulisan kebutuhan fungsional dan non-fungsional di dalam SRS.',
    terms: [
      { name: 'Kebutuhan Fungsional', desc: 'Fitur dan layanan utama yang harus disediakan oleh sistem.' },
      { name: 'Kebutuhan Non-Fungsional', desc: 'Standar performa, keamanan, dan keandalan sistem.' },
    ],
    memoryTip: 'SRS menjawab pertanyaan "APA yang harus bisa dilakukan oleh aplikasi?"',
  },
  {
    keywords: ['sdd', 'software design document'],
    mustInclude: ['sdd'],
    correctAnswer: 'Software Design Document, dokumen rancangan teknis arsitektur, antarmuka, dan skema basis data perangkat lunak',
    explanation:
      'SDD menerjemahkan kebutuhan di SRS menjadi cetak biru teknis yang mencakup arsitektur sistem, diagram UML, Physical Data Model (tabel database), dan desain UI/UX.',
    exampleCode: 'Bab 1 Pendahuluan -> Bab 2 Arsitektur -> Bab 3 Desain Komponen -> Bab 4 Desain Data (PDM) -> Bab 5 Desain Antarmuka',
    exampleCaption: 'Struktur rancangan teknis pada dokumen SDD.',
    terms: [
      { name: 'Physical Data Model', desc: 'Skema fisik tabel basis data lengkap dengan tipe data, PK, dan FK.' },
    ],
    memoryTip: 'Jika SRS menjawab "APA", maka SDD menjawab "BAGAIMANA cara merancang dan membangunnya".',
  },
  {
    keywords: ['oop', 'object oriented', 'berorientasi objek'],
    mustInclude: [],
    correctAnswer: 'Paradigma pemrograman yang mengorganisasikan kode ke dalam Class dan Object (Enkapsulasi, Inheritance, Polimorfisme, Abstraksi)',
    explanation:
      'Pemrograman Berorientasi Objek (OOP) memodelkan komponen program sebagai objek yang memiliki atribut (properti/data) dan perilaku (method/fungsi).',
    exampleCode: 'class Mahasiswa {\n  constructor(nama, nim) {\n    this.nama = nama;\n    this.nim = nim;\n  }\n}',
    exampleCaption: 'Contoh pembuatan class Mahasiswa dalam OOP.',
    terms: [
      { name: 'Class & Object', desc: 'Class adalah cetak biru (blueprint), sedangkan Object adalah wujud nyatanya.' },
      { name: '4 Pilar OOP', desc: 'Encapsulation, Inheritance, Polymorphism, dan Abstraction.' },
    ],
    memoryTip: 'Class itu cetakan kue, sedangkan Object adalah kue-kue yang dihasilkan dari cetakan tersebut.',
  },
]

function formatIndonesianNumber(num, useCurrency = false) {
  const rounded = Number.isInteger(num) ? num : Number(num.toFixed(2))
  const formatted = rounded.toLocaleString('id-ID')
  return useCurrency ? `Rp${formatted}` : formatted
}

function normalizeIndonesianNumbersInText(str = '') {
  return String(str || '')
    .replace(/rp\.?\s*(\d)/gi, '$1')
    .replace(/\b(\d{1,3})(?:\.(\d{3}))+(?:,\d+)?\b/g, (match) =>
      match.split(',')[0].replace(/\./g, '')
    )
}

// Solver umum Sistem Persamaan Linear Dua Variabel (SPLDV) berbasis aturan Cramer (tanpa hardcode angka/item!)
function trySolveTwoVariableLinearSystem(rawQuestion = '') {
  const usesCurrency = /\brp\.?\s*\d/i.test(rawQuestion)
  const normalized = normalizeIndonesianNumbersInText(rawQuestion)

  // 1. Coba deteksi SPLDV aljabar simbolik: a1*x ± b1*y = c1 dan a2*x ± b2*y = c2
  const symbolicRe =
    /([+-]?\s*\d*)\s*([a-z])\s*([+-])\s*(\d*)\s*([a-z])\s*=\s*([+-]?\s*\d+(?:\.\d+)?)/gi
  const symMatches = [...normalized.matchAll(symbolicRe)]
  if (symMatches.length >= 2) {
    const parseCoeff = (raw, sign = '+') => {
      const cleaned = String(raw || '').replace(/\s+/g, '')
      const base =
        cleaned === '' || cleaned === '+'
          ? 1
          : cleaned === '-'
            ? -1
            : Number(cleaned)
      return sign === '-' ? -Math.abs(base) : base
    }
    const m1 = symMatches[0]
    const m2 = symMatches[1]
    const varX = m1[2].toLowerCase()
    const varY = m1[5].toLowerCase()
    if (varX !== varY && m2[2].toLowerCase() === varX && m2[5].toLowerCase() === varY) {
      const a1 = parseCoeff(m1[1], '+')
      const b1 = parseCoeff(m1[4], m1[3])
      const c1 = Number(String(m1[6]).replace(/\s+/g, ''))
      const a2 = parseCoeff(m2[1], '+')
      const b2 = parseCoeff(m2[4], m2[3])
      const c2 = Number(String(m2[6]).replace(/\s+/g, ''))
      const det = a1 * b2 - a2 * b1
      if (det !== 0 && [a1, b1, c1, a2, b2, c2].every(Number.isFinite)) {
        const xVal = (c1 * b2 - c2 * b1) / det
        const yVal = (a1 * c2 - a2 * c1) / det
        const xStr = formatIndonesianNumber(xVal, false)
        const yStr = formatIndonesianNumber(yVal, false)
        return {
          correctAnswer: `${varX} = ${xStr} dan ${varY} = ${yStr}`,
          explanation: `Konsep yang Digunakan: Sistem Persamaan Linear Dua Variabel (SPLDV) menggunakan metode eliminasi dan substitusi untuk mencari dua nilai variabel yang belum diketahui.\nLangkah Penyelesaian:\n1. Tuliskan kedua persamaan yang diketahui:\n\\[${a1}${varX} ${b1 >= 0 ? '+' : '-'} ${Math.abs(b1)}${varY} = ${c1}\\]\n\\[${a2}${varX} ${b2 >= 0 ? '+' : '-'} ${Math.abs(b2)}${varY} = ${c2}\\]\n2. Samakan koefisien salah satu variabel untuk mengeliminasi variabel tersebut sehingga diperoleh \\(${varX} = ${xStr}\\).\n3. Substitusikan nilai \\(${varX} = ${xStr}\\) ke persamaan pertama untuk memperoleh \\(${varY} = ${yStr}\\).\nKesimpulan: Nilai yang memenuhi kedua persamaan adalah \\(${varX} = ${xStr}\\) dan \\(${varY} = ${yStr}\\).`,
          exampleCode: `Contoh kasus mini serupa:\nMisalkan \\(x + y = 10\\) dan \\(x - y = 2\\)\nJumlahkan kedua persamaan: \\(2x = 12 \\Rightarrow x = 6\\), lalu \\(y = 4\\).`,
          exampleCaption: 'Ilustrasi sederhana eliminasi satu variabel untuk menemukan variabel lainnya.',
          terms: [
            { name: 'Eliminasi', desc: 'Menyamakan koefisien salah satu variabel agar variabel tersebut habis dikurangkan atau dijumlahkan.' },
            { name: 'Substitusi', desc: 'Memasukkan nilai variabel yang sudah ditemukan ke salah satu persamaan awal.' },
          ],
          memoryTip: 'Samakan koefisien satu variabel untuk mengeliminasi, lalu substitusikan hasilnya untuk mencari variabel kedua.',
        }
      }
    }
  }

  // 2. Coba deteksi SPLDV soal cerita umum: "<a1> <objek A> dan <b1> <objek B> adalah/seharga <c1>"
  const wordEqRe =
    /(\d+(?:\.\d+)?)\s+([a-zA-Z][a-zA-Z\s]{1,24}?)\s+(?:dan|serta|\+)\s+(\d+(?:\.\d+)?)\s+([a-zA-Z][a-zA-Z\s]{1,24}?)\s+(?:adalah|seharga|senilai|sebesar|berjumlah|totalnya|sama\s+dengan|=)\s*(\d+(?:\.\d+)?)/gi
  const wordMatches = [...normalized.matchAll(wordEqRe)]
  if (wordMatches.length >= 2) {
    const cleanItem = (s) =>
      String(s || '')
        .toLowerCase()
        .replace(/^(?:buah|biji|pak|kotak|lembar|potong|ekor|unit|bungkus)\s+/i, '')
        .replace(/\s+/g, ' ')
        .trim()

    const e1 = wordMatches[0]
    const e2 = wordMatches[1]
    const itemA = cleanItem(e1[2])
    const itemB = cleanItem(e1[4])
    const e2Item1 = cleanItem(e2[2])
    const e2Item2 = cleanItem(e2[4])

    let a1 = Number(e1[1])
    let b1 = Number(e1[3])
    let c1 = Number(e1[5])
    let a2 = null
    let b2 = null
    let c2 = Number(e2[5])

    if (e2Item1 === itemA && e2Item2 === itemB) {
      a2 = Number(e2[1])
      b2 = Number(e2[3])
    } else if (e2Item1 === itemB && e2Item2 === itemA) {
      a2 = Number(e2[3])
      b2 = Number(e2[1])
    }

    if (a2 !== null && b2 !== null) {
      const det = a1 * b2 - a2 * b1
      if (det !== 0 && [a1, b1, c1, a2, b2, c2].every(Number.isFinite)) {
        const valA = (c1 * b2 - c2 * b1) / det
        const valB = (a1 * c2 - a2 * c1) / det
        if (Number.isFinite(valA) && Number.isFinite(valB) && valA >= 0 && valB >= 0) {
          const strA = formatIndonesianNumber(valA, usesCurrency)
          const strB = formatIndonesianNumber(valB, usesCurrency)
          const c1Fmt = formatIndonesianNumber(c1, false)
          const c2Fmt = formatIndonesianNumber(c2, false)
          const valAFmt = formatIndonesianNumber(valA, false)
          const valBFmt = formatIndonesianNumber(valB, false)
          return {
            correctAnswer: `Harga 1 ${itemA} = ${strA} dan 1 ${itemB} = ${strB}`,
            explanation: `Konsep yang Digunakan: Soal cerita ini dimodelkan ke dalam Sistem Persamaan Linear Dua Variabel (SPLDV) dan diselesaikan dengan metode eliminasi serta substitusi.\nInformasi yang Diketahui: Misalkan harga 1 ${itemA} adalah \\(x\\) dan harga 1 ${itemB} adalah \\(y\\).\nLangkah Penyelesaian:\n1. Bentuk dua persamaan matematika dari informasi pada soal:\n\\[${a1}x + ${b1}y = ${c1Fmt}\\]\n\\[${a2}x + ${b2}y = ${c2Fmt}\\]\n2. Eliminasi variabel \\(y\\) dengan menyamakan koefisiennya (kalikan persamaan pertama dengan \\(${b2}\\) dan persamaan kedua dengan \\(${b1}\\)), lalu kurangkan sehingga diperoleh \\(x = ${valAFmt}\\).\n3. Substitusikan \\(x = ${valAFmt}\\) ke persamaan pertama: \\(${a1}(${valAFmt}) + ${b1}y = ${c1Fmt}\\), sehingga diperoleh \\(y = ${valBFmt}\\).\nKesimpulan: Jadi, harga satu ${itemA} adalah ${strA} dan harga satu ${itemB} adalah ${strB}.`,
            exampleCode: `Contoh sederhana serupa:\nJika 1 buku dan 1 pensil seharga Rp8.000 \\((x + y = 8.000)\\), sedangkan 2 buku dan 1 pensil seharga Rp13.000 \\((2x + y = 13.000)\\):\nKurangkan kedua persamaan: \\(x = 5.000\\) dan \\(y = 3.000\\).`,
            exampleCaption: `Contoh penerapan model SPLDV sederhana untuk mencari harga satuan dua barang.`,
            terms: [
              { name: 'Model SPLDV', desc: `Mengubah informasi cerita menjadi dua persamaan linear dengan variabel \\(x\\) (${itemA}) dan \\(y\\) (${itemB}).` },
              { name: 'Eliminasi & Substitusi', desc: 'Menghilangkan satu variabel terlebih dahulu, lalu memasukkan nilainya untuk mendapatkan variabel kedua.' },
            ],
            memoryTip: 'Misalkan dua barang sebagai variabel, susun dua persamaannya, samakan satu koefisien untuk dieliminasi, lalu substitusikan hasilnya.',
          }
        }
      }
    }
  }

  return null
}

// Coba hitung ekspresi matematika jika soal berupa hitungan angka atau SPLDV (dengan bahasa sederhana sehari-hari!)
function trySolveMathQuestion(rawQuestion) {
  const spldvResult = trySolveTwoVariableLinearSystem(rawQuestion)
  if (spldvResult) return spldvResult

  // Jangan jalankan kalkulator aritmetika tunggal jika soal multi-baris kompleks atau memiliki beberapa kalimat cerita
  if (String(rawQuestion || '').includes('\n')) return null

  const cleaned = rawQuestion
    .toLowerCase()
    .replace(/berapa(kah)?/g, '')
    .replace(/hasil\s+dari/g, '')
    .replace(/hitung(lah)?/g, '')
    .replace(/nilai\s+dari/g, '')
    .replace(/[?=]/g, '')
    .replace(/×/g, '*')
    .replace(/\bx\b/g, '*')
    .replace(/:/g, '/')
    .replace(/÷/g, '/')
    .replace(/ditambah/g, '+')
    .replace(/dikurang(i)?/g, '-')
    .replace(/dikali(kan)?/g, '*')
    .replace(/dibagi/g, '/')
    .trim()

  const mathMatch = cleaned.match(/(-?\d+(?:\.\d+)?(?:\s*[\+\-\*\/]\s*-?\d+(?:\.\d+)?)+)/)
  if (!mathMatch) return null

  const expr = mathMatch[1].trim()
  try {
    if (!/^[\d\s\.\+\-\*\/\(\)]+$/.test(expr)) return null
    // eslint-disable-next-line no-new-func
    const result = Function(`"use strict"; return (${expr})`)()
    if (typeof result === 'number' && Number.isFinite(result)) {
      const formattedResult = Number.isInteger(result) ? String(result) : result.toFixed(2)
      const prettyExpr = expr.replace(/\*/g, '×').replace(/\//g, '÷')

      // Buat penjelasan yang sangat sederhana dan ramah untuk semua kalangan
      let simpleStory = `Jika kita menghitung ${prettyExpr} langkah demi langkah, maka hasil akhirnya adalah ${formattedResult}.`
      const simpleAdd = expr.match(/^(\d+)\s*\+\s*(\d+)$/)
      const simpleSub = expr.match(/^(\d+)\s*\-\s*(\d+)$/)
      const simpleMul = expr.match(/^(\d+)\s*\*\s*(\d+)$/)
      const simpleDiv = expr.match(/^(\d+)\s*\/\s*(\d+)$/)

      if (simpleAdd) {
        simpleStory = `Bayangkan kamu punya ${simpleAdd[1]} buah apel, lalu ditambah lagi ${simpleAdd[2]} buah apel. Kalau dihitung semuanya bersama-sama, sekarang kamu punya ${formattedResult} buah apel.`
      } else if (simpleSub) {
        simpleStory = `Bayangkan mula-mula kamu punya ${simpleSub[1]} permen, lalu diberikan kepada temanmu sebanyak ${simpleSub[2]} permen. Maka sisa permen yang kamu miliki sekarang adalah ${formattedResult}.`
      } else if (simpleMul) {
        simpleStory = `Perkalian ${simpleMul[1]} × ${simpleMul[2]} artinya kita menjumlahkan angka ${simpleMul[2]} sebanyak ${simpleMul[1]} kali, sehingga hasilnya menjadi ${formattedResult}.`
      } else if (simpleDiv) {
        simpleStory = `Pembagian ${simpleDiv[1]} ÷ ${simpleDiv[2]} artinya membagi ${simpleDiv[1]} benda sama rata ke dalam ${simpleDiv[2]} kelompok, sehingga masing-masing mendapat ${formattedResult}.`
      }

      return {
        correctAnswer: formattedResult,
        explanation: simpleStory,
        exampleCode: `${prettyExpr} = ${formattedResult}`,
        exampleCaption: 'Cara hitung singkat dan hasilnya.',
        terms: [
          {
            name: 'Langkah Hitung',
            desc: `Menghitung ${prettyExpr} secara bertahap hingga mendapatkan angka ${formattedResult}.`,
          },
          {
            name: 'Urutan Hitung Dasar',
            desc: 'Jika ada tanda kali (×) atau bagi (÷), kerjakan lebih dulu sebelum tambah (+) dan kurang (-).',
          },
        ],
        memoryTip: 'Supaya mudah dan tidak keliru, bayangkan angkanya seperti benda nyata di sekitar kita (seperti buah atau jari tangan)!',
      }
    }
  } catch (e) {
    return null
  }
  return null
}

// Pecah teks input menjadi daftar soal utuh sesuai aturan ketat EQuest (tidak memecah kalimat/paragraf/tabel/subpertanyaan dalam 1 soal)
export function parseRawQuestionsText(questionText) {
  return segmentQuestionsFromText(questionText)
}

// Buat data pembahasan lengkap untuk 1 soal spesifik yang diketik pengguna
export function generateQuestionObject(rawQuestion, index = 0) {
  const qText = rawQuestion.trim()
  const lower = qText.toLowerCase()

  // 1. Cek apakah soal matematika / hitungan
  const mathSolution = trySolveMathQuestion(qText)
  if (mathSolution) {
    return {
      id: index + 1,
      question: qText,
      userAnswer: '',
      correctAnswer: mathSolution.correctAnswer,
      isCorrect: false,
      points: 10,
      hint: `Coba hitung kembali operasi (${mathSolution.exampleCode.split('=')[0].trim()}) dengan teliti.`,
      explanation: mathSolution.explanation,
      exampleCode: mathSolution.exampleCode,
      exampleCaption: mathSolution.exampleCaption,
      terms: mathSolution.terms,
      memoryTip: mathSolution.memoryTip,
    }
  }

  // 2. Cek di 10 soal default database terlebih dahulu jika cocok persis
  const exactDefault = DEFAULT_DATABASE_QUESTIONS.find(
    (dq) =>
      dq.question.toLowerCase() === lower ||
      lower.includes(dq.question.toLowerCase().replace('?', ''))
  )
  if (exactDefault) {
    return {
      ...JSON.parse(JSON.stringify(exactDefault)),
      id: index + 1,
      question: qText,
      userAnswer: '',
      isCorrect: false,
    }
  }

  // 3. Cek di Knowledge Base (CS, Pemrograman, Database, RPL/IPPL, Web)
  for (const item of KNOWLEDGE_BASE_QA) {
    const hasMustInclude =
      item.mustInclude.length === 0 ||
      item.mustInclude.some((kw) => lower.includes(kw))
    const matchCount = item.keywords.filter((kw) => lower.includes(kw)).length

    if (hasMustInclude && matchCount >= 1) {
      return {
        id: index + 1,
        question: qText,
        userAnswer: '',
        correctAnswer: item.correctAnswer,
        isCorrect: false,
        points: 10,
        hint: `Perhatikan konsep utama mengenai ${item.keywords[0].toUpperCase()} pada pertanyaan ini.`,
        explanation: item.explanation,
        exampleCode: item.exampleCode,
        exampleCaption: item.exampleCaption,
        terms: item.terms,
        memoryTip: item.memoryTip,
      }
    }
  }

  // 4. Analisis pintar topik dari kalimat pertanyaan pengguna dengan bahasa sederhana sehari-hari
  const topicCleaned = qText
    .replace(/^(apa\s+(itu|yang\s+dimaksud\s+dengan|fungsi\s+dari|fungsi|kepanjangan\s+dari|tujuan\s+dari|perbedaan\s+antara|arti\s+dari)|jelaskan\s+(tentang|apa\s+itu|mengenai|fungsi)?|sebutkan|bagaimana\s+cara|mengapa|siapa|dimana|kapan)\s+/i, '')
    .replace(/[?!.]+$/g, '')
    .trim()

  const subjectLabel = topicCleaned || qText.replace(/[?!.]+$/g, '').trim()

  return {
    id: index + 1,
    question: qText,
    userAnswer: '',
    correctAnswer: `${subjectLabel} adalah hal penting yang menjadi inti dari pembahasan soal ini sesuai konteks pelajarannya.`,
    isCorrect: false,
    points: 10,
    hint: `Coba ingat kembali pengertian dasar dari "${subjectLabel}" dengan kata-katamu sendiri.`,
    explanation: `Soal ini menanyakan tentang "${subjectLabel}". Secara sederhana, cara paling gampang memahaminya adalah melihat apa pengertian dasarnya, apa kegunaannya, dan bagaimana contohnya dalam kehidupan sehari-hari.`,
    exampleCode: `Inti pembahasan: memahami arti dan contoh nyata dari ${subjectLabel} di sekitar kita.`,
    exampleCaption: `Gambaran sederhana mengenai ${subjectLabel}.`,
    terms: [
      {
        name: subjectLabel.slice(0, 40),
        desc: `Topik utama yang sedang dibahas pada pertanyaan ini.`,
      },
      {
        name: 'Poin Utama',
        desc: 'Memahami pengertian dasar dengan bahasa sendiri yang mudah diingat.',
      },
    ],
    memoryTip: `Cara mudah mengingat "${subjectLabel}": bayangkan contoh nyatanya dalam kegiatan sehari-hari!`,
  }
}

// Bangun array questions dari teks soal yang diketik pengguna
export function buildQuestionsFromText(questionText) {
  const rawList = parseRawQuestionsText(questionText)
  if (rawList.length === 0) {
    return JSON.parse(JSON.stringify(DEFAULT_DATABASE_QUESTIONS))
  }
  return rawList.map((rawQ, idx) => generateQuestionObject(rawQ, idx))
}

// Evaluasi apakah jawaban yang diketik pengguna untuk 1 soal bernilai benar
export function evaluateSingleAnswer(userAnswer, correctAnswer, questionText = '') {
  if (!userAnswer || !userAnswer.trim()) return false
  const u = userAnswer.trim().toLowerCase()
  const c = (correctAnswer || '').trim().toLowerCase()

  if (!u || u === '(belum diisi)') return false

  const uNorm = normalizeIndonesianNumbersInText(u).replace(/,/g, '.')
  const cNorm = normalizeIndonesianNumbersInText(c).replace(/,/g, '.')

  // 1. Jika sama persis setelah normalisasi angka ribuan/rupiah
  if (u === c || uNorm === cNorm) {
    return true
  }

  // 2. Jika kunci jawaban murni berupa satu angka
  const uNums = (uNorm.match(/-?\d+(?:\.\d+)?/g) || []).map(String)
  const cPureNum = cNorm.match(/^-?\d+(?:\.\d+)?$/)
  if (cPureNum) {
    return uNums.includes(cPureNum[0])
  }

  // 2b. Jika kunci jawaban memuat nilai hasil perhitungan spesifik (mis. "= 5000", "rp5.000", atau >=2 digit angka hasil)
  const cSignificantNums = [
    ...new Set(
      [
        ...[...cNorm.matchAll(/=\s*(-?\d+(?:\.\d+)?)/g)].map((m) => m[1]),
        ...(cNorm.match(/-?\d{2,}(?:\.\d+)?/g) || []),
      ].filter(Boolean)
    ),
  ]
  if (cSignificantNums.length > 0 && cSignificantNums.length <= 6) {
    const allNumbersMatched = cSignificantNums.every((targetNum) => uNums.includes(targetNum))
    if (allNumbersMatched) {
      return true
    }
    // Jika kunci jawaban memiliki target angka yang jelas tetapi angka jawaban pengguna tidak cocok, jangan loloskan hanya karena kata benda sama
    if (uNums.length > 0) {
      return false
    }
  }

  // 3. Jika saling memuat (untuk jawaban teks/istilah singkat non-numerik)
  if (
    cSignificantNums.length === 0 &&
    ((u.length >= 3 && c.includes(u)) || (c.length >= 3 && u.includes(c)))
  ) {
    return true
  }

  // 4. Cek kecocokan kata kunci bermakna (minimal 1-2 kata kunci penting cocok)
  const stopWords = new Set([
    'yang', 'untuk', 'dalam', 'pada', 'dari', 'dengan', 'adalah', 'merupakan',
    'atau', 'dan', 'di', 'ke', 'sebagai', 'secara', 'suatu', 'sebuah', 'data',
    'harga', 'nilai', 'hasil', 'satu',
  ])
  const cWords = cNorm
    .replace(/[^a-z0-9\s]/gi, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w))

  if (cWords.length > 0 && cSignificantNums.length === 0) {
    const matchedWords = cWords.filter((w) => uNorm.includes(w))
    const requiredMatches = cWords.length <= 2 ? 1 : Math.min(2, Math.ceil(cWords.length * 0.3))
    if (matchedWords.length >= requiredMatches) {
      return true
    }
  }

  // 5. Jika soal terbuka/deskriptif dan pengguna sudah menuliskan penjelasan yang relevan dengan topik soal
  if (cSignificantNums.length === 0) {
    const qWords = questionText
      .toLowerCase()
      .replace(/[^a-z0-9\s]/gi, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !stopWords.has(w))
    const touchesTopic = qWords.some((w) => uNorm.includes(w))
    if (uNorm.split(/\s+/).length >= 4 && (touchesTopic || c.includes('konsep/komponen penting'))) {
      return true
    }
  }

  return false
}

// Terapkan jawaban yang diketik pengguna (baik dari bubble teks maupun input per nomor) ke daftar soal tugas
export function applyUserAnswersToQuestions(questions, rawAnswerText = '', perQuestionAnswers = {}) {
  const cloned = JSON.parse(JSON.stringify(questions || []))
  if (cloned.length === 0) return cloned

  // Pecah rawAnswerText jika pengguna mengetik di bubble utama
  let parsedLines = []
  if (rawAnswerText && rawAnswerText.trim()) {
    const text = rawAnswerText.trim()
    if (cloned.length === 1) {
      // Jika hanya 1 soal, seluruh teks di bubble (termasuk multi-baris / subjawaban a, b, c / angka negatif) adalah jawaban soal nomor 1
      parsedLines = [text.replace(/^\s*(?:jawaban\s*[:\-]?\s*|\d+[\.\)]\s+)/i, '').trim()]
    } else {
      // Jika banyak soal, pecah per baris atau per nomor (1. ..., 2. ...)
      const lines = text
        .split(/\n+/)
        .map((l) => l.replace(/^\s*(?:nomor\s*)?\d+[\.\)\-:]\s*/i, '').trim())
        .filter(Boolean)

      if (lines.length > 1) {
        parsedLines = lines
      } else {
        const inlineParts = text
          .split(/(?:^|\s+)\d+[\.\)]\s+/)
          .map((s) => s.trim())
          .filter(Boolean)
        parsedLines = inlineParts.length > 1 ? inlineParts : [text]
      }
    }
  }

  return cloned.map((q, idx) => {
    const specificInput = perQuestionAnswers[q.id] ?? perQuestionAnswers[idx]
    const lineInput = parsedLines[idx]
    const chosenAnswer =
      (specificInput !== undefined && String(specificInput).trim() !== ''
        ? String(specificInput).trim()
        : lineInput !== undefined && String(lineInput).trim() !== ''
          ? String(lineInput).trim()
          : q.userAnswer || '') || '(Belum diisi)'

    const isCorrect = evaluateSingleAnswer(chosenAnswer, q.correctAnswer, q.question)

    return {
      ...q,
      userAnswer: chosenAnswer,
      isCorrect,
    }
  })
}

// Buka Mystery Blind Box secara otoritatif di backend (MySQL) agar tiket & undian tidak bisa dimanipulasi di frontend
export async function openBlindBoxOnBackend() {
  const user = getCurrentUser()
  const email = user?.email?.trim().toLowerCase()
  const token = getAuthToken()
  if (!email || !token) {
    return { ok: false, error: 'Silakan login terlebih dahulu untuk membuka Blind Box.' }
  }

  try {
    const resp = await fetch(`${API_BASE_URL}/api/blind-box/open`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
    })

    if (resp.status === 401) {
      logoutUser()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('equest-auth-expired', { detail: 'expired' }))
      }
      return { ok: false, error: 'Sesi login telah berakhir. Silakan login kembali.' }
    }

    const data = await resp.json().catch(() => ({}))
    if (!resp.ok || !data?.success) {
      return {
        ok: false,
        error: data?.message || 'Gagal membuka Blind Box. Pastikan tiket kamu mencukupi.',
      }
    }

    // Sinkronkan state lokal dari hasil otoritatif MySQL backend
    const key = getStatsKey(email)
    const existing = getUserStats(email) || {}
    const serverStats = data.stats || {}

    existing.tickets = Number(serverStats.tickets ?? existing.tickets ?? 0)
    existing.xp = Number(serverStats.xp ?? existing.xp ?? 0)
    existing.xpMonth = Number(serverStats.xpMonth ?? existing.xpMonth ?? 0)
    existing.openedBoxes = Number(serverStats.openedBoxes ?? existing.openedBoxes ?? 0)
    if (Array.isArray(serverStats.unlockedFigures)) {
      existing.unlockedFigures = serverStats.unlockedFigures
    }
    if (Array.isArray(serverStats.unlockedThemes)) {
      existing.unlockedThemes = serverStats.unlockedThemes
    }
    if (typeof serverStats.blindBoxBadgeUnlocked === 'boolean') {
      existing.blindBoxBadgeUnlocked = serverStats.blindBoxBadgeUnlocked
    }
    if (Array.isArray(serverStats.rewards)) {
      existing.rewards = serverStats.rewards
    }
    existing.badges = evaluateBadges(existing)
    writeStorage(key, existing)

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('equest-stats-updated'))
    }

    return {
      ok: true,
      reward: data.reward,
      stats: existing,
    }
  } catch (err) {
    return {
      ok: false,
      error: 'Tidak dapat terhubung ke server Blind Box. Coba lagi beberapa saat.',
    }
  }
}

// Perbarui Etalase Figur (maksimal 3 slot) di profil milik pengguna sendiri pada MySQL
export async function updateProfileShowcase(slots) {
  const token = getAuthToken()
  if (!token) {
    return { ok: false, error: 'Silakan login terlebih dahulu.' }
  }

  try {
    const resp = await fetch(`${API_BASE_URL}/api/profile/showcase`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ slots }),
    })

    if (resp.status === 401) {
      logoutUser()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('equest-auth-expired', { detail: 'expired' }))
      }
      return { ok: false, error: 'Sesi login telah berakhir. Silakan login kembali.' }
    }

    const data = await resp.json().catch(() => ({}))
    if (!resp.ok || !data?.success) {
      return {
        ok: false,
        error: data?.message || 'Gagal menyimpan Etalase Figur.',
      }
    }

    return {
      ok: true,
      showcase: Array.isArray(data.showcase) ? data.showcase : [],
    }
  } catch (_) {
    return {
      ok: false,
      error: 'Tidak dapat terhubung ke server untuk menyimpan Etalase Figur.',
    }
  }
}

// Terapkan tema tersimpan milik pengguna segera saat aplikasi dimuat agar tidak terjadi kilasan biru saat refresh
if (typeof document !== 'undefined' && typeof localStorage !== 'undefined') {
  try {
    const bootUser = readStorage('equestUser', null)
    if (bootUser?.email) {
      applySavedTheme(bootUser.email)
    }
  } catch (_) {}
}
