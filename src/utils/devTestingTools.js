/**
 * UTILITAS TESTING INTERNAL EQUEST (KHUSUS DEVELOPMENT / QA)
 *
 * PENTING:
 * - Modul ini TIDAK BOLEH diimpor atau dirender pada komponen UI pengguna mana pun.
 * - Digunakan hanya oleh skrip pengujian internal / unit test untuk memverifikasi
 *   pergantian hari streak pada zona waktu Asia/Makassar (WITA, UTC+8) tanpa
 *   memungkinkan pengguna produksi memanipulasi streak.
 * - Pada mode production (import.meta.env.PROD), fungsi simulasi storage lokal
 *   otomatis dinonaktifkan, dan backend EQuest selalu menolak perubahan streak
 *   yang dikirim langsung dari klien.
 */

import {
  STREAK_TIMEZONE,
  getMakassarDateKey,
  diffCalendarDays,
  readStorage,
  writeStorage,
  getStatsKey,
} from './equestState'

/**
 * Simulasi murni (pure function) tanpa menyentuh localStorage maupun server.
 * Aman dipakai untuk unit test pergantian hari WITA (Asia/Makassar).
 */
export function previewStreakRolloverForTesting({
  currentStreak = 1,
  lastLoginDate = null,
  simulatedNow = new Date(),
} = {}) {
  const today = getMakassarDateKey(simulatedNow)
  const prevStreak = Math.max(0, Math.floor(Number(currentStreak) || 0))

  if (!lastLoginDate || prevStreak <= 0) {
    return {
      transition: 'started',
      streak: 1,
      previousStreak: 0,
      lastLoginDate: today,
      timezone: STREAK_TIMEZONE,
    }
  }

  const diff = diffCalendarDays(lastLoginDate, today)
  if (diff === 0) {
    return {
      transition: 'same_day',
      streak: prevStreak,
      previousStreak: Math.max(0, prevStreak - 1),
      lastLoginDate: today,
      timezone: STREAK_TIMEZONE,
    }
  }
  if (diff === 1) {
    return {
      transition: 'incremented',
      streak: prevStreak + 1,
      previousStreak: prevStreak,
      lastLoginDate: today,
      timezone: STREAK_TIMEZONE,
    }
  }
  if (diff !== null && diff > 1) {
    return {
      transition: 'reset',
      streak: 1,
      previousStreak: prevStreak,
      lastLoginDate: today,
      timezone: STREAK_TIMEZONE,
    }
  }
  return {
    transition: 'clamped',
    streak: Math.max(1, prevStreak),
    previousStreak: 0,
    lastLoginDate: today,
    timezone: STREAK_TIMEZONE,
  }
}

/**
 * Helper simulasi UI lokal khusus lingkungan development (import.meta.env.DEV).
 * Tidak pernah mengubah state otoritatif di backend.
 */
export function simulateLocalStreakForDevOnly(email, daysAgo = 1) {
  const isDev = typeof import.meta !== 'undefined' && Boolean(import.meta.env?.DEV)
  if (!isDev) {
    return {
      allowed: false,
      message: 'Simulasi streak dinonaktifkan pada lingkungan produksi.',
    }
  }
  if (!email) {
    return { allowed: false, message: 'Email pengujian diperlukan.' }
  }

  const offsetDays = Math.max(1, Math.floor(Number(daysAgo) || 1))
  const simulatedPast = new Date(Date.now() - offsetDays * 86400000)
  const pastDateKey = getMakassarDateKey(simulatedPast)
  const key = getStatsKey(email)
  const existing = readStorage(key, null)
  if (!existing) {
    return { allowed: false, message: 'Data lokal akun belum diinisialisasi.' }
  }

  const preview = previewStreakRolloverForTesting({
    currentStreak: existing.streak || 1,
    lastLoginDate: pastDateKey,
    simulatedNow: new Date(),
  })

  writeStorage(`${key}_dev_preview`, preview)
  return {
    allowed: true,
    note: 'Hanya pratinjau lokal development; streak server tetap otoritatif.',
    preview,
  }
}
