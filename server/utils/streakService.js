import crypto from 'crypto'
import getDbPool from '../config/database.js'
import { DEMO_EMAIL, normalizeAvatarId, normalizeEmail } from './usersStore.js'

export const STREAK_TIMEZONE = 'Asia/Makassar'

/**
 * Menghasilkan kunci tanggal kalender 'YYYY-MM-DD' secara konsisten
 * menggunakan zona waktu Asia/Makassar (WITA, UTC+8).
 */
export function getMakassarDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date)
  const validDate = Number.isNaN(d.getTime()) ? new Date() : d
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: STREAK_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(validDate)

  const year = parts.find((p) => p.type === 'year')?.value
  const month = parts.find((p) => p.type === 'month')?.value
  const day = parts.find((p) => p.type === 'day')?.value
  return `${year}-${month}-${day}`
}

export function parseDateKeyToUtcMs(dateKey) {
  if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return null
  }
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

export function diffCalendarDays(fromDateKey, toDateKey) {
  const fromMs = parseDateKeyToUtcMs(fromDateKey)
  const toMs = parseDateKeyToUtcMs(toDateKey)
  if (fromMs === null || toMs === null) return null
  return Math.round((toMs - fromMs) / 86400000)
}

function sanitizeLoginDates(rawDates, todayKey) {
  const unique = new Set()
  if (Array.isArray(rawDates)) {
    for (const item of rawDates) {
      if (parseDateKeyToUtcMs(item) !== null) {
        unique.add(item)
      }
    }
  }
  if (todayKey && parseDateKeyToUtcMs(todayKey) !== null) {
    unique.add(todayKey)
  }
  return Array.from(unique).sort().slice(-366)
}

function safeParseJson(raw, fallback) {
  if (raw === null || raw === undefined) return fallback
  if (typeof raw === 'object') return raw
  try {
    return JSON.parse(String(raw))
  } catch (_) {
    return fallback
  }
}

export function computeNextStreakState(prevState = null, now = new Date()) {
  const today = getMakassarDateKey(now)
  const prev = prevState && typeof prevState === 'object' ? prevState : {}
  const prevStreak = Math.max(0, Math.floor(Number(prev.streak) || 0))
  const prevLastLogin =
    typeof prev.lastLoginDate === 'string' && parseDateKeyToUtcMs(prev.lastLoginDate) !== null
      ? prev.lastLoginDate
      : null

  if (!prevLastLogin || prevStreak <= 0) {
    const nextState = {
      streak: 1,
      previousStreak: 0,
      lastLoginDate: today,
      streakStartedDate: today,
      streakIncreasedDate: null,
      streakResetDate: null,
      loginDates: sanitizeLoginDates(prev.loginDates, today),
      timezone: STREAK_TIMEZONE,
      updatedAt: new Date(now).toISOString(),
    }
    return {
      changed: true,
      transition: 'started',
      state: nextState,
      info: buildStreakInfoResponse(nextState, today),
    }
  }

  const dayDiff = diffCalendarDays(prevLastLogin, today)

  if (dayDiff === 0) {
    const nextState = {
      streak: prevStreak,
      previousStreak: Math.max(
        0,
        Math.floor(Number(prev.previousStreak) || Math.max(0, prevStreak - 1))
      ),
      lastLoginDate: today,
      streakStartedDate: prev.streakStartedDate || today,
      streakIncreasedDate: prev.streakIncreasedDate || null,
      streakResetDate: prev.streakResetDate || null,
      loginDates: sanitizeLoginDates(prev.loginDates, today),
      timezone: STREAK_TIMEZONE,
      updatedAt: prev.updatedAt || new Date(now).toISOString(),
    }
    return {
      changed: false,
      transition: 'same_day',
      state: nextState,
      info: buildStreakInfoResponse(nextState, today),
    }
  }

  if (dayDiff === 1) {
    const newStreak = prevStreak + 1
    const nextState = {
      streak: newStreak,
      previousStreak: prevStreak,
      lastLoginDate: today,
      streakStartedDate: prev.streakStartedDate || prevLastLogin,
      streakIncreasedDate: today,
      streakResetDate: prev.streakResetDate || null,
      loginDates: sanitizeLoginDates(prev.loginDates, today),
      timezone: STREAK_TIMEZONE,
      updatedAt: new Date(now).toISOString(),
    }
    return {
      changed: true,
      transition: 'incremented',
      state: nextState,
      info: buildStreakInfoResponse(nextState, today),
    }
  }

  if (dayDiff !== null && dayDiff > 1) {
    const nextState = {
      streak: 1,
      previousStreak: prevStreak,
      lastLoginDate: today,
      streakStartedDate: today,
      streakIncreasedDate: null,
      streakResetDate: today,
      loginDates: sanitizeLoginDates(prev.loginDates, today),
      timezone: STREAK_TIMEZONE,
      updatedAt: new Date(now).toISOString(),
    }
    return {
      changed: true,
      transition: 'reset',
      state: nextState,
      info: buildStreakInfoResponse(nextState, today),
    }
  }

  const clampedState = {
    streak: Math.max(1, prevStreak),
    previousStreak: Math.max(0, Math.floor(Number(prev.previousStreak) || 0)),
    lastLoginDate: today,
    streakStartedDate: prev.streakStartedDate || today,
    streakIncreasedDate: null,
    streakResetDate: prev.streakResetDate || null,
    loginDates: sanitizeLoginDates(prev.loginDates, today),
    timezone: STREAK_TIMEZONE,
    updatedAt: new Date(now).toISOString(),
  }
  return {
    changed: true,
    transition: 'clamped',
    state: clampedState,
    info: buildStreakInfoResponse(clampedState, today),
  }
}

export function buildStreakInfoResponse(state, today = getMakassarDateKey()) {
  const streak = Math.max(1, Number(state?.streak) || 1)
  const previousStreak = Math.max(0, Number(state?.previousStreak) || 0)
  const increasedToday = state?.streakIncreasedDate === today
  const startedToday = state?.streakStartedDate === today && !increasedToday
  const resetToday = state?.streakResetDate === today

  let title = `🔥 Streak Aktif: ${streak} Hari`
  let message = `Streak hari ini (${streak} hari) sudah tercatat sesuai waktu WITA (${STREAK_TIMEZONE}). Login lagi besok untuk menambah +1 hari streak!`

  if (increasedToday) {
    title = `🔥 Streak Bertambah Jadi ${streak} Hari!`
    message = `Selamat! Aktivitas login harianmu tercatat dan streak naik +1 (dari ${previousStreak} hari menjadi ${streak} hari). Pertahankan login besok untuk mencapai ${streak + 1} hari!`
  } else if (resetToday && previousStreak > 1) {
    title = '🔥 Streak Baru Hari ke-1 Dimulai!'
    message = `Streak sebelumnya (${previousStreak} hari) terputus karena melewatkan hari login. Hari ini streak barumu dimulai kembali dari 1 Hari!`
  } else if (startedToday && streak === 1) {
    title = '🔥 Streak Hari ke-1 Dimulai!'
    message =
      'Streak hari pertamamu (1 Hari) sudah tercatat! Login kembali besok di hari berikutnya agar streak bertambah menjadi 2 Hari.'
  }

  return {
    streak,
    previousStreak,
    lastLoginDate: state?.lastLoginDate || today,
    streakStartedDate: state?.streakStartedDate || today,
    streakIncreasedDate: state?.streakIncreasedDate || null,
    streakResetDate: state?.streakResetDate || null,
    loginDates: Array.isArray(state?.loginDates) ? state.loginDates : [today],
    increasedToday,
    startedToday,
    resetToday,
    timezone: STREAK_TIMEZONE,
    authoritative: true,
    title,
    message,
  }
}

export function applyServerStreakToStats(rawStats, streakState) {
  const base = rawStats && typeof rawStats === 'object' ? { ...rawStats } : {}
  if (!streakState) return base

  base.streak = streakState.streak
  base.previousStreak = streakState.previousStreak
  base.lastLoginDate = streakState.lastLoginDate
  base.streakStartedDate = streakState.streakStartedDate
  base.streakIncreasedDate = streakState.streakIncreasedDate
  base.streakResetDate = streakState.streakResetDate
  base.loginDates = streakState.loginDates
  base.streakTimezone = STREAK_TIMEZONE
  base.streakAuthoritative = true
  return base
}

function rowToStreakState(statsRow, isDemo = false) {
  if (!statsRow) {
    if (isDemo) {
      const today = getMakassarDateKey()
      return {
        streak: 18,
        previousStreak: 17,
        lastLoginDate: today,
        streakStartedDate: null,
        streakIncreasedDate: null,
        streakResetDate: null,
        loginDates: [today],
        timezone: STREAK_TIMEZONE,
      }
    }
    return null
  }

  if (isDemo && !statsRow.last_login_date) {
    const today = getMakassarDateKey()
    return {
      streak: Math.max(1, Number(statsRow.streak) || 18),
      previousStreak: Math.max(0, Number(statsRow.previous_streak) || 17),
      lastLoginDate: today,
      streakStartedDate: null,
      streakIncreasedDate: null,
      streakResetDate: null,
      loginDates: [today],
      timezone: STREAK_TIMEZONE,
    }
  }

  return {
    streak: Math.max(0, Number(statsRow.streak) || 0),
    previousStreak: Math.max(0, Number(statsRow.previous_streak) || 0),
    lastLoginDate: statsRow.last_login_date || null,
    streakStartedDate: statsRow.streak_started_date || null,
    streakIncreasedDate: statsRow.streak_increased_date || null,
    streakResetDate: statsRow.streak_reset_date || null,
    loginDates: safeParseJson(statsRow.login_dates_json, []),
    timezone: STREAK_TIMEZONE,
  }
}

function mysqlDatetimeToIso(dtStr) {
  if (!dtStr) return null
  const normalized = String(dtStr).includes('T')
    ? String(dtStr)
    : `${String(dtStr).replace(' ', 'T')}+08:00`
  const d = new Date(normalized)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

export function extractEffectivePremiumFromStatsRow(statsRow) {
  if (!statsRow) {
    return {
      isPremium: false,
      premiumPlan: 'free',
      premiumActivatedAt: null,
      premiumExpiresAt: null,
      premiumPaymentMethod: null,
      premiumInvoice: null,
      premiumPayerInfo: null,
      lastPremiumBonusTickets: 0,
    }
  }

  const rawPlan = statsRow.premium_plan || 'free'
  const validPlan = rawPlan === 'monthly' || rawPlan === 'semester'
  const expiresIso = mysqlDatetimeToIso(statsRow.premium_expires_at)
  const isExpired = expiresIso ? Date.now() > Date.parse(expiresIso) : false
  const isActive = Boolean(statsRow.is_premium) && validPlan && !isExpired

  return {
    isPremium: isActive,
    premiumPlan: isActive ? rawPlan : 'free',
    premiumActivatedAt: isActive ? statsRow.premium_activated_label || null : null,
    premiumExpiresAt: isActive ? expiresIso : null,
    premiumPaymentMethod: isActive ? statsRow.premium_payment_method || null : null,
    premiumInvoice: isActive ? statsRow.premium_invoice || null : null,
    premiumPayerInfo: isActive ? statsRow.premium_payer_info || null : null,
    lastPremiumBonusTickets: isActive
      ? Math.max(0, Math.floor(Number(statsRow.last_premium_bonus_tickets) || 0))
      : 0,
  }
}

/**
 * Mencatat aktivitas login harian pengguna di MySQL (`equest_db.user_stats`)
 * menggunakan zona waktu Asia/Makassar (WITA, UTC+8).
 */
export async function recordDailyLoginStreak(email, now = new Date()) {
  const normalized = normalizeEmail(email)
  if (!normalized) return null

  const db = getDbPool()
  const [uRows] = await db.query(
    'SELECT `id`, `is_demo` FROM `users` WHERE `email` = ? LIMIT 1',
    [normalized]
  )
  if (uRows.length === 0) return null

  const userId = Number(uRows[0].id)
  const isDemo = Boolean(uRows[0].is_demo) || normalized === DEMO_EMAIL

  const conn = await db.getConnection()
  try {
    await conn.beginTransaction()
    const [stRows] = await conn.query(
      'SELECT * FROM `user_stats` WHERE `user_id` = ? FOR UPDATE',
      [userId]
    )
    const prevRow = stRows[0] || null
    const prevState = rowToStreakState(prevRow, isDemo)
    const computed = computeNextStreakState(prevState, now)
    const st = computed.state

    if (!prevRow) {
      await conn.query(
        `INSERT INTO \`user_stats\` (
          \`user_id\`, \`xp\`, \`tickets\`, \`streak\`, \`previous_streak\`,
          \`last_login_date\`, \`streak_started_date\`, \`streak_increased_date\`, \`streak_reset_date\`,
          \`streak_timezone\`, \`login_dates_json\`, \`active_theme\`
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Asia/Makassar', ?, 'blue')`,
        [
          userId,
          isDemo ? 320 : 0,
          isDemo ? 10 : 1,
          st.streak,
          st.previousStreak,
          st.lastLoginDate,
          st.streakStartedDate,
          st.streakIncreasedDate,
          st.streakResetDate,
          JSON.stringify(st.loginDates),
        ]
      )
    } else {
      await conn.query(
        `UPDATE \`user_stats\`
         SET \`streak\` = ?,
             \`previous_streak\` = ?,
             \`last_login_date\` = ?,
             \`streak_started_date\` = ?,
             \`streak_increased_date\` = ?,
             \`streak_reset_date\` = ?,
             \`streak_timezone\` = 'Asia/Makassar',
             \`login_dates_json\` = ?
         WHERE \`user_id\` = ?`,
        [
          st.streak,
          st.previousStreak,
          st.lastLoginDate,
          st.streakStartedDate,
          st.streakIncreasedDate,
          st.streakResetDate,
          JSON.stringify(st.loginDates),
          userId,
        ]
      )
    }

    await conn.commit()
    return computed
  } catch (err) {
    await conn.rollback()
    throw err
  } finally {
    conn.release()
  }
}

function stableHashUid(prefix, content) {
  const digest = crypto.createHash('sha1').update(String(content), 'utf-8').digest('hex').slice(0, 24)
  return `${prefix}_${digest}`
}

/**
 * Mengambil seluruh data progres akun (stats, tasks, history, streakInfo, premiumInfo)
 * langsung dari tabel-tabel relasional MySQL `equest_db`.
 */
export async function getAccountDataFromMysql(email) {
  const normalized = normalizeEmail(email)
  if (!normalized) return { found: false }

  const streakResult = await recordDailyLoginStreak(normalized)
  const db = getDbPool()
  const [uRows] = await db.query('SELECT `id`, `email` FROM `users` WHERE `email` = ? LIMIT 1', [
    normalized,
  ])
  if (uRows.length === 0) {
    return { found: false, streakInfo: null, premiumInfo: null }
  }
  const userId = Number(uRows[0].id)

  const [stRows] = await db.query('SELECT * FROM `user_stats` WHERE `user_id` = ? LIMIT 1', [
    userId,
  ])
  const stRow = stRows[0] || null
  if (!stRow) {
    return { found: false, streakInfo: streakResult?.info || null, premiumInfo: null }
  }

  const [figRows] = await db.query(
    'SELECT `figure_id` FROM `user_unlocked_figures` WHERE `user_id` = ? ORDER BY `id` ASC',
    [userId]
  )
  const [themeRows] = await db.query(
    'SELECT `theme_id` FROM `user_unlocked_themes` WHERE `user_id` = ? ORDER BY `id` ASC',
    [userId]
  )
  const [rewardRows] = await db.query(
    'SELECT * FROM `blind_box_rewards` WHERE `user_id` = ? ORDER BY `sort_order` ASC, `id` ASC',
    [userId]
  )
  const [taskRows] = await db.query(
    'SELECT * FROM `user_tasks` WHERE `user_id` = ? ORDER BY `sort_order` ASC, `id` ASC',
    [userId]
  )
  const [histRows] = await db.query(
    'SELECT * FROM `user_history_items` WHERE `user_id` = ? ORDER BY `group_order` ASC, `item_order` ASC, `id` ASC',
    [userId]
  )

  const premiumInfo = extractEffectivePremiumFromStatsRow(stRow)
  const extraFlags = safeParseJson(stRow.extra_flags_json, {})
  const unlockedThemes = Array.from(
    new Set(['blue', ...themeRows.map((r) => r.theme_id).filter(Boolean)])
  )
  const unlockedFigures = figRows.map((r) => r.figure_id).filter(Boolean)

  const rewards = rewardRows.map((rw) => {
    const parsed = safeParseJson(rw.reward_payload_json, null)
    if (parsed && typeof parsed === 'object') return parsed
    return {
      id: rw.reward_uid,
      type: rw.reward_type,
      name: rw.reward_name,
      icon: rw.reward_icon,
      desc: rw.reward_desc,
      xp: Number(rw.xp_gained) || 0,
      tickets: Number(rw.tickets_gained) || 0,
      date: rw.date_label || '',
    }
  })

  const stats = {
    xp: Number(stRow.xp) || 0,
    xpMonth: Number(stRow.xp_month) || 0,
    tickets: Number(stRow.tickets) || 0,
    streak: streakResult?.state?.streak ?? (Number(stRow.streak) || 1),
    previousStreak: streakResult?.state?.previousStreak ?? (Number(stRow.previous_streak) || 0),
    lastLoginDate: streakResult?.state?.lastLoginDate || stRow.last_login_date || null,
    streakStartedDate: streakResult?.state?.streakStartedDate || stRow.streak_started_date || null,
    streakIncreasedDate:
      streakResult?.state?.streakIncreasedDate || stRow.streak_increased_date || null,
    streakResetDate: streakResult?.state?.streakResetDate || stRow.streak_reset_date || null,
    loginDates: streakResult?.state?.loginDates || safeParseJson(stRow.login_dates_json, []),
    streakTimezone: STREAK_TIMEZONE,
    streakAuthoritative: true,
    soalSelesai: Number(stRow.soal_selesai) || 0,
    completedLatihan: Number(stRow.completed_latihan) || 0,
    filesUploaded: Number(stRow.files_uploaded) || 0,
    activityMonth: Number(stRow.activity_month) || 0,
    openedBoxes: Number(stRow.opened_boxes) || 0,
    activeTheme: stRow.active_theme || 'blue',
    blindBoxBadgeUnlocked: Boolean(stRow.blind_box_badge_unlocked),
    unlockedFigures,
    unlockedThemes,
    rewards,
    isPremium: premiumInfo.isPremium,
    premiumPlan: premiumInfo.premiumPlan,
    premiumActivatedAt: premiumInfo.premiumActivatedAt,
    premiumExpiresAt: premiumInfo.premiumExpiresAt,
    premiumPaymentMethod: premiumInfo.premiumPaymentMethod,
    premiumInvoice: premiumInfo.premiumInvoice,
    premiumPayerInfo: premiumInfo.premiumPayerInfo,
    lastPremiumBonusTickets: premiumInfo.lastPremiumBonusTickets,
    premiumAuthoritative: true,
    ...extraFlags,
  }

  const tasks = mapTaskRowsToClientTasks(taskRows)

  // Kelompokkan kembali user_history_items ke dalam grup tanggal berurutan
  const groupMap = new Map()
  const history = []
  for (const h of histRows) {
    const gKey = `${h.group_order}::${h.date_label}`
    let grp = groupMap.get(gKey)
    if (!grp) {
      grp = {
        dateLabel: h.date_label,
        dayName: h.day_name,
        items: [],
      }
      groupMap.set(gKey, grp)
      history.push(grp)
    }
    grp.items.push({
      id: h.history_uid.replace(/^hi_/, ''),
      type: h.item_type,
      title: h.title,
      subtitle: h.subtitle || '',
      badgeText: h.badge_text || '',
      badgeClass: h.badge_class || '',
      hasAction: Boolean(h.has_action),
      ...(h.related_task_id
        ? {
            taskId: /^\d+$/.test(String(h.related_task_id))
              ? Number(h.related_task_id)
              : h.related_task_id,
          }
        : {}),
    })
  }

  return {
    found: true,
    data: {
      stats,
      tasks,
      history,
      updatedAt: stRow.updated_at || new Date().toISOString(),
    },
    streakInfo: streakResult?.info || null,
    premiumInfo,
  }
}

/**
 * Menyimpan perubahan progres belajar pengguna ke MySQL secara atomik,
 * sambil MENGUNCI field otoritatif server (Streak Asia/Makassar & Status Premium)
 * agar tidak bisa dimanipulasi dari payload klien.
 */
export async function saveAccountProgressToMysql(email, { stats, tasks, history } = {}) {
  const normalized = normalizeEmail(email)
  if (!normalized) {
    throw new Error('Email akun tidak valid.')
  }

  const streakResult = await recordDailyLoginStreak(normalized)
  const db = getDbPool()
  const [uRows] = await db.query('SELECT `id` FROM `users` WHERE `email` = ? LIMIT 1', [normalized])
  if (uRows.length === 0) {
    throw new Error('Pengguna tidak ditemukan di basis data.')
  }
  const userId = Number(uRows[0].id)

  const conn = await db.getConnection()
  let premiumInfo = null
  let authoritativeTickets = 0
  try {
    await conn.beginTransaction()

    const [stRows] = await conn.query(
      'SELECT * FROM `user_stats` WHERE `user_id` = ? FOR UPDATE',
      [userId]
    )
    const existingRow = stRows[0] || {}
    premiumInfo = extractEffectivePremiumFromStatsRow(existingRow)
    authoritativeTickets = Math.max(0, Math.floor(Number(existingRow.tickets) || 0))

    if (stats && typeof stats === 'object') {
      const xp = Math.max(
        Math.max(0, Math.floor(Number(existingRow.xp) || 0)),
        Math.max(0, Math.floor(Number(stats.xp ?? existingRow.xp) || 0))
      )
      const xpMonth = Math.max(
        Math.max(0, Math.floor(Number(existingRow.xp_month) || 0)),
        Math.max(0, Math.floor(Number(stats.xpMonth ?? existingRow.xp_month) || 0))
      )
      const existingCompletedLatihan = Math.max(
        0,
        Math.floor(Number(existingRow.completed_latihan) || 0)
      )
      const completedLatihan = Math.max(
        existingCompletedLatihan,
        Math.floor(Number(stats.completedLatihan ?? existingCompletedLatihan) || 0)
      )
      const existingTickets = Math.max(0, Math.floor(Number(existingRow.tickets) || 0))
      const incomingTickets =
        stats.tickets !== undefined && stats.tickets !== null
          ? Math.max(0, Math.floor(Number(stats.tickets) || 0))
          : existingTickets
      const latihanDelta = Math.max(0, completedLatihan - existingCompletedLatihan)
      const maxAllowedTicketGain = latihanDelta * 2
      // Penurunan tiket HANYA terjadi melalui POST /api/blind-box/open di backend.
      // Cegah cache localStorage lama (mis. tickets: 0 sebelum hydrate) menimpa saldo tiket MySQL.
      const tickets =
        incomingTickets <= existingTickets
          ? existingTickets
          : Math.min(incomingTickets, existingTickets + maxAllowedTicketGain)
      authoritativeTickets = tickets

      const soalSelesai = Math.max(
        Math.max(0, Math.floor(Number(existingRow.soal_selesai) || 0)),
        Math.floor(Number(stats.soalSelesai ?? existingRow.soal_selesai) || 0)
      )
      const filesUploaded = Math.max(
        0,
        Math.floor(Number(stats.filesUploaded ?? existingRow.files_uploaded) || 0)
      )
      const activityMonth = Math.max(
        0,
        Math.floor(Number(stats.activityMonth ?? existingRow.activity_month) || 0)
      )
      // Kepemilikan figur, tema spesial, badge Blind Box, dan jumlah kotak dibuka dikunci otoritatif di MySQL (hanya bertambah lewat POST /api/blind-box/open)
      const openedBoxes = Math.max(0, Math.floor(Number(existingRow.opened_boxes) || 0))
      const blindBoxBadge = Number(existingRow.blind_box_badge_unlocked) || 0

      let activeTheme = String(stats.activeTheme || existingRow.active_theme || 'blue').slice(0, 50)
      if (activeTheme !== 'blue') {
        const [ownedThemeRows] = await conn.query(
          'SELECT 1 FROM `user_unlocked_themes` WHERE `user_id` = ? AND `theme_id` = ? LIMIT 1',
          [userId, activeTheme]
        )
        if (ownedThemeRows.length === 0) {
          activeTheme = String(existingRow.active_theme || 'blue').slice(0, 50)
        }
      }

      const extraFlags = {
        ...safeParseJson(existingRow.extra_flags_json, {}),
        divaOwnerRewardsAppliedV3: Boolean(stats.divaOwnerRewardsAppliedV3),
        nonOwnerCleanedV3: Boolean(stats.nonOwnerCleanedV3),
      }

      // Perhatikan: kolom streak_*, is_premium/premium_*, serta hasil undian Blind Box (unlocked_figures/themes/rewards) TIDAK diambil dari payload klien!
      await conn.query(
        `UPDATE \`user_stats\`
         SET \`xp\` = ?,
             \`xp_month\` = ?,
             \`tickets\` = ?,
             \`soal_selesai\` = ?,
             \`completed_latihan\` = ?,
             \`files_uploaded\` = ?,
             \`activity_month\` = ?,
             \`opened_boxes\` = ?,
             \`active_theme\` = ?,
             \`blind_box_badge_unlocked\` = ?,
             \`extra_flags_json\` = ?
         WHERE \`user_id\` = ?`,
        [
          xp,
          xpMonth,
          tickets,
          soalSelesai,
          completedLatihan,
          filesUploaded,
          activityMonth,
          openedBoxes,
          activeTheme,
          blindBoxBadge,
          JSON.stringify(extraFlags),
          userId,
        ]
      )
    }

    if (Array.isArray(tasks)) {
      const [existingTaskRows] = await conn.query(
        'SELECT * FROM `user_tasks` WHERE `user_id` = ? FOR UPDATE',
        [userId]
      )
      const existingTaskMap = new Map(
        existingTaskRows.map((row) => [String(row.client_task_id), row])
      )

      const incomingIds = []
      for (let tIdx = 0; tIdx < tasks.length; tIdx += 1) {
        const t = tasks[tIdx] || {}
        const clientTaskId = String(t.id ?? `task_${tIdx + 1}`).slice(0, 64)
        incomingIds.push(clientTaskId)
        const existingRow = existingTaskMap.get(clientTaskId)

        // Jika tugas sudah memiliki status evaluasi/finalisasi/kunci otoritatif di server,
        // lindungi seluruh field evaluasi, remaining_attempts, dan kunci jawaban dari timpaan klien!
        if (existingRow) {
          const parsedExisting = parseTaskQuestionsEnvelope(existingRow.questions_json, existingRow)
          const st = parsedExisting.evaluationState
          if (st.evaluated || st.finalized || st.keyRevealed) {
            await conn.query(
              'UPDATE `user_tasks` SET `sort_order` = ? WHERE `user_id` = ? AND `client_task_id` = ?',
              [tIdx, userId, clientTaskId]
            )
            continue
          }
        }

        const questionsArr = Array.isArray(t.questions) ? t.questions : []
        const serializedQuestions =
          existingRow && questionsArr.length > 0
            ? (() => {
                const parsedOld = parseTaskQuestionsEnvelope(existingRow.questions_json, existingRow)
                const merged = questionsArr.map((q, idx) => {
                  const prevQ =
                    parsedOld.questions.find((pq) => Number(pq.id) === Number(q.id)) ||
                    parsedOld.questions[idx] ||
                    {}
                  return {
                    ...prevQ,
                    ...q,
                    correctAnswer: q.correctAnswer || prevQ.correctAnswer || '',
                    explanation: q.explanation || prevQ.explanation || '',
                  }
                })
                return serializeTaskQuestionsEnvelope(merged, parsedOld.evaluationState)
              })()
            : JSON.stringify(questionsArr)

        await conn.query(
          `INSERT INTO \`user_tasks\` (
            \`user_id\`, \`client_task_id\`, \`name\`, \`file_name\`, \`file_size\`, \`file_type\`,
            \`raw_question_text\`, \`question_count\`, \`upload_date_label\`, \`status\`,
            \`remaining_attempts\`, \`user_score\`, \`direct_study\`, \`has_submitted_answer\`,
            \`questions_json\`, \`sort_order\`
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            \`name\` = VALUES(\`name\`),
            \`file_name\` = VALUES(\`file_name\`),
            \`status\` = VALUES(\`status\`),
            \`remaining_attempts\` = VALUES(\`remaining_attempts\`),
            \`user_score\` = VALUES(\`user_score\`),
            \`direct_study\` = VALUES(\`direct_study\`),
            \`has_submitted_answer\` = VALUES(\`has_submitted_answer\`),
            \`questions_json\` = VALUES(\`questions_json\`),
            \`sort_order\` = VALUES(\`sort_order\`)`,
          [
            userId,
            clientTaskId,
            String(t.name || t.fileName || 'soal_latihan.pdf').slice(0, 255),
            String(t.fileName || t.name || 'soal_latihan.pdf').slice(0, 255),
            t.fileSize ? String(t.fileSize).slice(0, 40) : null,
            t.fileType ? String(t.fileType).slice(0, 30) : null,
            t.rawQuestionText ? String(t.rawQuestionText) : null,
            Math.max(0, Math.floor(Number(t.questionCount ?? questionsArr.length) || 0)),
            t.uploadDate ? String(t.uploadDate).slice(0, 50) : null,
            String(t.status || 'Sedang Dikerjakan').slice(0, 50),
            Number.isFinite(Number(t.remainingAttempts))
              ? Math.floor(Number(t.remainingAttempts))
              : 2,
            Math.max(0, Math.floor(Number(t.userScore) || 0)),
            t.directStudy ? 1 : 0,
            t.hasSubmittedAnswer === false ? 0 : 1,
            serializedQuestions,
            tIdx,
          ]
        )
      }

      if (incomingIds.length === 0) {
        await conn.query('DELETE FROM `user_tasks` WHERE `user_id` = ?', [userId])
      } else {
        await conn.query(
          'DELETE FROM `user_tasks` WHERE `user_id` = ? AND `client_task_id` NOT IN (?)',
          [userId, incomingIds]
        )
      }
    }

    if (Array.isArray(history)) {
      for (let gIdx = 0; gIdx < history.length; gIdx += 1) {
        const grp = history[gIdx] || {}
        const dateLabel = String(grp.dateLabel || 'Hari Ini').slice(0, 50)
        const dayName = String(grp.dayName || '-').slice(0, 30)
        const items = Array.isArray(grp.items) ? grp.items : []
        for (let iIdx = 0; iIdx < items.length; iIdx += 1) {
          const it = items[iIdx] || {}
          const rawId = it.id !== undefined && it.id !== null ? String(it.id) : ''
          const histUid = rawId
            ? rawId.startsWith('hi_')
              ? rawId.slice(0, 90)
              : `hi_${rawId.slice(0, 80)}`
            : stableHashUid('hi', `${dateLabel}|${gIdx}|${iIdx}|${it.title}|${it.subtitle}`)

          await conn.query(
            `INSERT INTO \`user_history_items\` (
              \`user_id\`, \`history_uid\`, \`date_label\`, \`day_name\`, \`item_type\`,
              \`title\`, \`subtitle\`, \`badge_text\`, \`badge_class\`, \`has_action\`,
              \`related_task_id\`, \`group_order\`, \`item_order\`
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
              \`group_order\` = VALUES(\`group_order\`),
              \`item_order\` = VALUES(\`item_order\`)`,
            [
              userId,
              histUid,
              dateLabel,
              dayName,
              String(it.type || 'task').slice(0, 30),
              String(it.title || 'Aktivitas Belajar').slice(0, 255),
              it.subtitle ? String(it.subtitle).slice(0, 255) : null,
              it.badgeText ? String(it.badgeText).slice(0, 60) : null,
              it.badgeClass ? String(it.badgeClass).slice(0, 120) : null,
              it.hasAction ? 1 : 0,
              it.taskId !== undefined && it.taskId !== null ? String(it.taskId).slice(0, 64) : null,
              gIdx,
              iIdx,
            ]
          )
        }
      }
    }

    await conn.commit()
  } catch (err) {
    await conn.rollback()
    throw err
  } finally {
    conn.release()
  }

  return {
    streakInfo: streakResult?.info || null,
    premiumInfo,
    authoritativeTickets,
  }
}

function parseTaskQuestionsEnvelope(rawJson, taskRow = {}) {
  const parsed = safeParseJson(rawJson, [])
  const fallbackRemaining = Number.isFinite(Number(taskRow?.remaining_attempts))
    ? Math.max(0, Math.floor(Number(taskRow.remaining_attempts)))
    : 2

  if (parsed && !Array.isArray(parsed) && parsed.__eqTaskMeta === true) {
    const ev = parsed.evaluationState && typeof parsed.evaluationState === 'object'
      ? parsed.evaluationState
      : {}
    return {
      questions: Array.isArray(parsed.questions) ? parsed.questions : [],
      evaluationState: {
        evaluated: Boolean(ev.evaluated),
        finalized: Boolean(ev.finalized),
        keyRevealed: Boolean(ev.keyRevealed),
        remainingAttempts: Number.isFinite(Number(ev.remainingAttempts))
          ? Math.max(0, Math.floor(Number(ev.remainingAttempts)))
          : fallbackRemaining,
        earnedXp: Math.max(0, Math.floor(Number(ev.earnedXp) || 0)),
        earnedTickets: Math.max(0, Math.floor(Number(ev.earnedTickets) || 0)),
        userScore: Math.max(0, Math.floor(Number(ev.userScore ?? taskRow?.user_score) || 0)),
        answerFileName: ev.answerFileName || null,
        evaluatedAt: ev.evaluatedAt || null,
        finalizedAt: ev.finalizedAt || null,
        keyRevealedAt: ev.keyRevealedAt || null,
      },
    }
  }

  const questionsArr = Array.isArray(parsed) ? parsed : []
  const isCompletedLegacy = String(taskRow?.status || '').trim() === 'Selesai'
  const isDirectLegacy = Boolean(taskRow?.direct_study)
  return {
    questions: questionsArr,
    evaluationState: {
      evaluated: Boolean(isCompletedLegacy || taskRow?.has_submitted_answer),
      finalized: isCompletedLegacy && !isDirectLegacy,
      keyRevealed: isDirectLegacy,
      remainingAttempts: fallbackRemaining,
      earnedXp: 0,
      earnedTickets: 0,
      userScore: Math.max(0, Math.floor(Number(taskRow?.user_score) || 0)),
      answerFileName: null,
      evaluatedAt: null,
      finalizedAt: null,
      keyRevealedAt: null,
    },
  }
}

function serializeTaskQuestionsEnvelope(questions = [], evaluationState = {}) {
  return JSON.stringify({
    __eqTaskMeta: true,
    evaluationState: {
      evaluated: Boolean(evaluationState.evaluated),
      finalized: Boolean(evaluationState.finalized),
      keyRevealed: Boolean(evaluationState.keyRevealed),
      remainingAttempts: Math.max(0, Math.floor(Number(evaluationState.remainingAttempts ?? 2) || 0)),
      earnedXp: Math.max(0, Math.floor(Number(evaluationState.earnedXp) || 0)),
      earnedTickets: Math.max(0, Math.floor(Number(evaluationState.earnedTickets) || 0)),
      userScore: Math.max(0, Math.floor(Number(evaluationState.userScore) || 0)),
      answerFileName: evaluationState.answerFileName || null,
      evaluatedAt: evaluationState.evaluatedAt || null,
      finalizedAt: evaluationState.finalizedAt || null,
      keyRevealedAt: evaluationState.keyRevealedAt || null,
    },
    questions: Array.isArray(questions) ? questions : [],
  })
}

export function isTaskKeyUnlocked(taskRow = {}, evaluationState = {}) {
  return Boolean(
    evaluationState?.finalized ||
      evaluationState?.keyRevealed ||
      taskRow?.direct_study ||
      String(taskRow?.status || '').trim() === 'Selesai'
  )
}

export function redactQuestionsForClient(questions = [], remainingAttempts = 0) {
  const wrongNotice =
    remainingAttempts > 0
      ? 'Jawaban belum tepat. Kamu masih memiliki kesempatan untuk memperbaikinya.'
      : 'Jawaban belum tepat.'
  return (Array.isArray(questions) ? questions : []).map((q, idx) => ({
    id: Number(q?.id) || idx + 1,
    question: String(q?.question || ''),
    userAnswer: String(q?.userAnswer || ''),
    isCorrect: Boolean(q?.isCorrect),
    points: Number(q?.points) || 10,
    hint: q?.isCorrect ? 'Jawabanmu sudah tepat!' : wrongNotice,
  }))
}

function formatTaskRowForClient(t, options = {}) {
  const { forceRedactionCheck = true } = options
  const numericOrStrId = /^\d+$/.test(String(t.client_task_id))
    ? Number(t.client_task_id)
    : t.client_task_id
  const { questions, evaluationState } = parseTaskQuestionsEnvelope(t.questions_json, t)
  const unlocked = isTaskKeyUnlocked(t, evaluationState)
  const shouldRedact = forceRedactionCheck && evaluationState.evaluated && !unlocked

  return {
    id: numericOrStrId,
    name: t.name,
    fileName: t.file_name,
    fileSize: t.file_size,
    fileType: t.file_type,
    rawQuestionText: t.raw_question_text || '',
    questionCount: Number(t.question_count) || questions.length,
    uploadDate: t.upload_date_label || '',
    status: t.status || 'Sedang Dikerjakan',
    remainingAttempts: evaluationState.remainingAttempts,
    userScore: evaluationState.userScore,
    directStudy: Boolean(t.direct_study),
    hasSubmittedAnswer: Boolean(t.has_submitted_answer),
    answerFileName: evaluationState.answerFileName || null,
    keyUnlocked: unlocked,
    evaluationState,
    questions: shouldRedact
      ? redactQuestionsForClient(questions, evaluationState.remainingAttempts)
      : questions,
  }
}

function mapTaskRowsToClientTasks(taskRows = []) {
  return taskRows.map((t) => formatTaskRowForClient(t))
}

/**
 * Menyimpan hasil evaluasi Gemini AI secara otoritatif di MySQL (dengan kunci jawaban & penjelasan
 * penuh tetap tersimpan di database, tetapi respons ke klien DISENSOR sebelum finalisasi/buka kunci).
 */
export async function saveEvaluatedTaskToMysql(
  authEmail,
  { taskId, taskName, fileName, evaluatedQuestions, answerFileName = null } = {}
) {
  const normalized = normalizeEmail(authEmail)
  const clientTaskId = String(taskId ?? '').trim().slice(0, 64)
  if (!normalized || !clientTaskId || !Array.isArray(evaluatedQuestions) || evaluatedQuestions.length === 0) {
    return { ok: false, status: 400, code: 'INVALID_EVALUATION_SAVE', message: 'Data evaluasi tugas tidak valid.' }
  }

  const db = getDbPool()
  const conn = await db.getConnection()
  try {
    await conn.beginTransaction()

    const [uRows] = await conn.query('SELECT `id` FROM `users` WHERE `email` = ? LIMIT 1', [normalized])
    if (uRows.length === 0) {
      await conn.rollback()
      return { ok: false, status: 404, code: 'USER_NOT_FOUND', message: 'Akun pengguna tidak ditemukan.' }
    }
    const userId = Number(uRows[0].id)

    const [existingRows] = await conn.query(
      'SELECT * FROM `user_tasks` WHERE `user_id` = ? AND `client_task_id` = ? LIMIT 1 FOR UPDATE',
      [userId, clientTaskId]
    )

    let remainingAttempts = 2
    let mergedQuestions = evaluatedQuestions
    let resolvedName = String(taskName || fileName || 'soal_latihan.pdf').slice(0, 255)
    let resolvedFileName = String(fileName || taskName || 'soal_latihan.pdf').slice(0, 255)

    if (existingRows.length > 0) {
      const existing = existingRows[0]
      const parsed = parseTaskQuestionsEnvelope(existing.questions_json, existing)
      if (parsed.evaluationState.finalized) {
        await conn.rollback()
        return {
          ok: false,
          status: 409,
          code: 'EVALUATION_ALREADY_FINALIZED',
          message: 'Evaluasi tugas ini sudah difinalisasi dan tidak dapat diubah lagi.',
        }
      }
      if (parsed.evaluationState.keyRevealed) {
        await conn.rollback()
        return {
          ok: false,
          status: 409,
          code: 'ANSWER_KEY_ALREADY_REVEALED',
          message: 'Kunci jawaban tugas ini sudah dibuka sehingga evaluasi tidak dapat diulang.',
        }
      }
      remainingAttempts = parsed.evaluationState.remainingAttempts
      resolvedName = existing.name || resolvedName
      resolvedFileName = existing.file_name || resolvedFileName
      mergedQuestions = evaluatedQuestions.map((q, idx) => {
        const prev = parsed.questions.find((pq) => Number(pq.id) === Number(q.id)) || parsed.questions[idx] || {}
        return {
          ...prev,
          ...q,
          id: Number(q.id) || idx + 1,
          correctAnswer: q.correctAnswer || prev.correctAnswer || '',
          explanation: prev.explanation || q.aiFeedback || q.explanation || '',
          aiFeedback: q.aiFeedback || prev.aiFeedback || '',
        }
      })
    }

    const totalQ = mergedQuestions.length || 1
    const correctQ = mergedQuestions.filter((q) => q.isCorrect).length
    const userScore = Math.round((correctQ / totalQ) * 100)

    const evaluationState = {
      evaluated: true,
      finalized: false,
      keyRevealed: false,
      remainingAttempts,
      earnedXp: 0,
      earnedTickets: 0,
      userScore,
      answerFileName: answerFileName || null,
      evaluatedAt: new Date().toISOString(),
      finalizedAt: null,
      keyRevealedAt: null,
    }

    const envelopeJson = serializeTaskQuestionsEnvelope(mergedQuestions, evaluationState)

    if (existingRows.length > 0) {
      await conn.query(
        `UPDATE \`user_tasks\`
         SET \`status\` = 'Sedang Dikerjakan',
             \`remaining_attempts\` = ?,
             \`user_score\` = ?,
             \`direct_study\` = 0,
             \`has_submitted_answer\` = 1,
             \`question_count\` = ?,
             \`questions_json\` = ?
         WHERE \`user_id\` = ? AND \`client_task_id\` = ?`,
        [remainingAttempts, userScore, mergedQuestions.length, envelopeJson, userId, clientTaskId]
      )
    } else {
      await conn.query(
        `INSERT INTO \`user_tasks\` (
          \`user_id\`, \`client_task_id\`, \`name\`, \`file_name\`, \`question_count\`,
          \`upload_date_label\`, \`status\`, \`remaining_attempts\`, \`user_score\`,
          \`direct_study\`, \`has_submitted_answer\`, \`questions_json\`, \`sort_order\`
        ) VALUES (?, ?, ?, ?, ?, ?, 'Sedang Dikerjakan', ?, ?, 0, 1, ?, 0)`,
        [
          userId,
          clientTaskId,
          resolvedName,
          resolvedFileName,
          mergedQuestions.length,
          new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }),
          remainingAttempts,
          userScore,
          envelopeJson,
        ]
      )
    }

    await conn.commit()

    return {
      ok: true,
      status: 200,
      taskId: /^\d+$/.test(clientTaskId) ? Number(clientTaskId) : clientTaskId,
      evaluationState,
      keyUnlocked: false,
      questions: redactQuestionsForClient(mergedQuestions, remainingAttempts),
    }
  } catch (err) {
    try {
      await conn.rollback()
    } catch (_) {}
    throw err
  } finally {
    conn.release()
  }
}

/**
 * Mengambil status evaluasi otoritatif satu tugas milik pengguna dari MySQL.
 * Kunci jawaban dan penjelasan AI HANYA disertakan jika sudah difinalisasi atau kunci sudah dibuka.
 */
export async function getTaskEvaluationFromMysql(authEmail, rawTaskId) {
  const normalized = normalizeEmail(authEmail)
  const clientTaskId = String(rawTaskId ?? '').trim().slice(0, 64)
  if (!normalized || !clientTaskId) {
    return { ok: false, status: 400, code: 'INVALID_TASK_ID', message: 'ID tugas tidak valid.' }
  }

  const db = getDbPool()
  const [uRows] = await db.query('SELECT `id` FROM `users` WHERE `email` = ? LIMIT 1', [normalized])
  if (uRows.length === 0) {
    return { ok: false, status: 404, code: 'USER_NOT_FOUND', message: 'Akun pengguna tidak ditemukan.' }
  }
  const userId = Number(uRows[0].id)

  const [rows] = await db.query(
    'SELECT * FROM `user_tasks` WHERE `user_id` = ? AND `client_task_id` = ? LIMIT 1',
    [userId, clientTaskId]
  )
  if (rows.length === 0) {
    return {
      ok: false,
      status: 404,
      code: 'TASK_NOT_FOUND',
      message: 'Tugas tidak ditemukan atau bukan milik akun Anda.',
    }
  }

  const task = formatTaskRowForClient(rows[0], { forceRedactionCheck: true })
  return {
    ok: true,
    status: 200,
    task,
    keyUnlocked: task.keyUnlocked,
    evaluationState: task.evaluationState,
    questions: task.questions,
  }
}

/**
 * Memperbaiki jawaban yang SALAH menggunakan pemeriksaan ulang Gemini AI di backend
 * (mendukung file revisi PDF/Gambar/Teks maupun perbaikan ketikan).
 * - Jawaban yang sudah benar TIDAK PERNAH diubah atau dimanipulasi.
 * - Mengurangi remaining_attempts secara otoritatif di MySQL hanya jika pemeriksaan berhasil.
 * - Tetap menyembunyikan kunci jawaban & penjelasan AI sebelum finalisasi/buka kunci.
 */
export async function retryTaskEvaluationInMysql(
  authEmail,
  rawTaskId,
  retryInput,
  evaluateEditedFn
) {
  const normalized = normalizeEmail(authEmail)
  const clientTaskId = String(rawTaskId ?? '').trim().slice(0, 64)
  if (!normalized || !clientTaskId) {
    return { ok: false, status: 400, code: 'INVALID_RETRY_PAYLOAD', message: 'Data perbaikan jawaban tidak valid.' }
  }

  // Kompatibel dengan pemanggilan lama (object correctionsMap langsung) maupun baru ({ corrections, hasRevisedFile, typedAnswerText, answerFileName })
  const isStructuredInput =
    retryInput &&
    typeof retryInput === 'object' &&
    ('hasRevisedFile' in retryInput || 'corrections' in retryInput || 'typedAnswerText' in retryInput)
  const correctionsMap = isStructuredInput
    ? retryInput.corrections && typeof retryInput.corrections === 'object'
      ? retryInput.corrections
      : {}
    : retryInput && typeof retryInput === 'object'
      ? retryInput
      : {}
  const hasRevisedFile = Boolean(isStructuredInput && retryInput.hasRevisedFile)
  const typedAnswerText = isStructuredInput ? String(retryInput.typedAnswerText || '').trim() : ''
  const revisedAnswerFileName = isStructuredInput ? retryInput.answerFileName || null : null

  const db = getDbPool()
  const [uRows] = await db.query('SELECT `id` FROM `users` WHERE `email` = ? LIMIT 1', [normalized])
  if (uRows.length === 0) {
    return { ok: false, status: 404, code: 'USER_NOT_FOUND', message: 'Akun pengguna tidak ditemukan.' }
  }
  const userId = Number(uRows[0].id)

  const [preRows] = await db.query(
    'SELECT * FROM `user_tasks` WHERE `user_id` = ? AND `client_task_id` = ? LIMIT 1',
    [userId, clientTaskId]
  )
  if (preRows.length === 0) {
    return { ok: false, status: 404, code: 'TASK_NOT_FOUND', message: 'Tugas tidak ditemukan atau bukan milik akun Anda.' }
  }

  const preParsed = parseTaskQuestionsEnvelope(preRows[0].questions_json, preRows[0])
  if (preParsed.evaluationState.finalized) {
    return { ok: false, status: 409, code: 'EVALUATION_ALREADY_FINALIZED', message: 'Evaluasi sudah difinalisasi sehingga jawaban tidak dapat diubah lagi.' }
  }
  if (preParsed.evaluationState.keyRevealed || preRows[0].direct_study) {
    return { ok: false, status: 409, code: 'ANSWER_KEY_ALREADY_REVEALED', message: 'Kunci jawaban sudah dibuka sehingga perbaikan jawaban tidak lagi tersedia.' }
  }
  if (preParsed.evaluationState.remainingAttempts <= 0) {
    return { ok: false, status: 400, code: 'NO_REMAINING_ATTEMPTS', message: 'Kesempatan perbaikan jawaban sudah habis.' }
  }

  const wrongQuestions = preParsed.questions.filter((q) => !q.isCorrect)
  if (wrongQuestions.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'NO_WRONG_QUESTIONS',
      message: 'Seluruh jawabanmu sudah benar. Kamu bisa langsung menekan Selesai & Ambil Poin.',
    }
  }

  // Ambil HANYA soal yang masih SALAH untuk diperiksa ulang (soal yang sudah benar dilindungi!)
  let targetWrongQuestions = []
  if (hasRevisedFile || typedAnswerText) {
    targetWrongQuestions = wrongQuestions.map((q) => {
      const rawVal = correctionsMap[String(q.id)] ?? correctionsMap[Number(q.id)]
      const trimmed = rawVal !== undefined && rawVal !== null ? String(rawVal).trim() : ''
      return {
        id: Number(q.id),
        question: String(q.question || ''),
        correctAnswer: String(q.correctAnswer || ''),
        previousUserAnswer: String(q.userAnswer || ''),
        userAnswer: trimmed,
      }
    })
  } else {
    targetWrongQuestions = wrongQuestions
      .map((q) => {
        const rawVal = correctionsMap[String(q.id)] ?? correctionsMap[Number(q.id)]
        const trimmed = rawVal !== undefined && rawVal !== null ? String(rawVal).trim() : ''
        if (!trimmed) return null
        return {
          id: Number(q.id),
          question: String(q.question || ''),
          correctAnswer: String(q.correctAnswer || ''),
          previousUserAnswer: String(q.userAnswer || ''),
          userAnswer: trimmed,
        }
      })
      .filter(Boolean)
  }

  if (targetWrongQuestions.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'EMPTY_CORRECTIONS',
      message: 'Unggah file jawaban revisi atau tuliskan perbaikan minimal pada satu soal yang masih salah.',
    }
  }

  // Panggil Gemini AI untuk memeriksa ulang soal yang salah berdasarkan file revisi / ketikan
  const aiResult = await evaluateEditedFn(targetWrongQuestions, preParsed.questions)
  if (aiResult && !Array.isArray(aiResult) && aiResult.ok === false) {
    return {
      ok: false,
      status: aiResult.status || 422,
      code: aiResult.code || 'AI_RETRY_EVALUATION_FAILED',
      message:
        aiResult.message ||
        'AI gagal memeriksa ulang file revisi. Kesempatan perbaikan tidak berkurang; silakan coba lagi.',
    }
  }

  const aiEvaluations = Array.isArray(aiResult)
    ? aiResult
    : Array.isArray(aiResult?.evaluations)
      ? aiResult.evaluations
      : []

  if (aiEvaluations.length === 0) {
    return {
      ok: false,
      status: 503,
      code: 'AI_RETRY_EVALUATION_FAILED',
      message: 'AI gagal memeriksa ulang jawaban perbaikanmu. Kesempatan perbaikan tidak berkurang; silakan coba lagi.',
    }
  }

  const conn = await db.getConnection()
  try {
    await conn.beginTransaction()

    const [lockedRows] = await conn.query(
      'SELECT * FROM `user_tasks` WHERE `user_id` = ? AND `client_task_id` = ? LIMIT 1 FOR UPDATE',
      [userId, clientTaskId]
    )
    if (lockedRows.length === 0) {
      await conn.rollback()
      return { ok: false, status: 404, code: 'TASK_NOT_FOUND', message: 'Tugas tidak ditemukan.' }
    }

    const parsed = parseTaskQuestionsEnvelope(lockedRows[0].questions_json, lockedRows[0])
    if (parsed.evaluationState.finalized || parsed.evaluationState.keyRevealed || parsed.evaluationState.remainingAttempts <= 0) {
      await conn.rollback()
      return {
        ok: false,
        status: 409,
        code: 'RETRY_STATE_CHANGED',
        message: 'Status evaluasi telah berubah atau kesempatan perbaikan sudah habis.',
      }
    }

    const updatedQuestions = parsed.questions.map((q) => {
      // Soal yang sudah benar TIDAK boleh diubah atau dimanipulasi
      if (q.isCorrect) return q

      const target = targetWrongQuestions.find((eq) => Number(eq.id) === Number(q.id))
      if (!target) return q

      const aiEv = aiEvaluations.find((ev) => Number(ev.id) === Number(q.id))
      if (!aiEv || typeof aiEv.isCorrect !== 'boolean') return q

      const extractedRevised = String(
        aiEv.extractedUserAnswer ?? aiEv.userAnswer ?? target.userAnswer ?? ''
      ).trim()

      return {
        ...q,
        userAnswer: extractedRevised || q.userAnswer,
        isCorrect: Boolean(aiEv.isCorrect),
        aiFeedback: String(aiEv.aiExplanation || q.aiFeedback || '').trim(),
        hint: String(aiEv.hint || q.hint || '').trim(),
      }
    })

    const nextRemaining = Math.max(0, parsed.evaluationState.remainingAttempts - 1)
    const totalQ = updatedQuestions.length || 1
    const correctQ = updatedQuestions.filter((q) => q.isCorrect).length
    const nextScore = Math.round((correctQ / totalQ) * 100)

    const nextState = {
      ...parsed.evaluationState,
      evaluated: true,
      remainingAttempts: nextRemaining,
      userScore: nextScore,
      answerFileName: revisedAnswerFileName || parsed.evaluationState.answerFileName || null,
      evaluatedAt: new Date().toISOString(),
    }

    await conn.query(
      `UPDATE \`user_tasks\`
       SET \`remaining_attempts\` = ?,
           \`user_score\` = ?,
           \`questions_json\` = ?
       WHERE \`user_id\` = ? AND \`client_task_id\` = ?`,
      [nextRemaining, nextScore, serializeTaskQuestionsEnvelope(updatedQuestions, nextState), userId, clientTaskId]
    )

    await conn.commit()

    return {
      ok: true,
      status: 200,
      keyUnlocked: false,
      remainingAttempts: nextRemaining,
      userScore: nextScore,
      evaluationState: nextState,
      questions: redactQuestionsForClient(updatedQuestions, nextRemaining),
    }
  } catch (err) {
    try {
      await conn.rollback()
    } catch (_) {}
    throw err
  } finally {
    conn.release()
  }
}

/**
 * Membuka kunci jawaban secara permanen atas konfirmasi pengguna ("Lihat Kunci Jawaban").
 * - Menyetel keyRevealed = true, earnedXp = 0, earnedTickets = 0, remainingAttempts = 0.
 * - Mengunci evaluasi agar pengguna tidak bisa kembali memperbaiki jawaban demi XP.
 * - Idempotent.
 */
export async function revealTaskKeyInMysql(authEmail, rawTaskId) {
  const normalized = normalizeEmail(authEmail)
  const clientTaskId = String(rawTaskId ?? '').trim().slice(0, 64)
  if (!normalized || !clientTaskId) {
    return { ok: false, status: 400, code: 'INVALID_TASK_ID', message: 'ID tugas tidak valid.' }
  }

  const db = getDbPool()
  const conn = await db.getConnection()
  try {
    await conn.beginTransaction()

    const [uRows] = await conn.query('SELECT `id` FROM `users` WHERE `email` = ? LIMIT 1', [normalized])
    if (uRows.length === 0) {
      await conn.rollback()
      return { ok: false, status: 404, code: 'USER_NOT_FOUND', message: 'Akun pengguna tidak ditemukan.' }
    }
    const userId = Number(uRows[0].id)

    const [rows] = await conn.query(
      'SELECT * FROM `user_tasks` WHERE `user_id` = ? AND `client_task_id` = ? LIMIT 1 FOR UPDATE',
      [userId, clientTaskId]
    )
    if (rows.length === 0) {
      await conn.rollback()
      return { ok: false, status: 404, code: 'TASK_NOT_FOUND', message: 'Tugas tidak ditemukan atau bukan milik akun Anda.' }
    }

    const row = rows[0]
    const parsed = parseTaskQuestionsEnvelope(row.questions_json, row)

    // Jika sudah pernah difinalisasi dengan poin sebelumnya, kembalikan kunci secara idempotent tanpa mengubah XP
    if (parsed.evaluationState.finalized) {
      await conn.commit()
      return {
        ok: true,
        status: 200,
        keyUnlocked: true,
        alreadyFinalized: true,
        earnedXp: parsed.evaluationState.earnedXp,
        earnedTickets: parsed.evaluationState.earnedTickets,
        evaluationState: parsed.evaluationState,
        questions: parsed.questions,
      }
    }

    const nextState = {
      ...parsed.evaluationState,
      evaluated: true,
      keyRevealed: true,
      finalized: false,
      remainingAttempts: 0,
      earnedXp: 0,
      earnedTickets: 0,
      keyRevealedAt: parsed.evaluationState.keyRevealedAt || new Date().toISOString(),
    }

    await conn.query(
      `UPDATE \`user_tasks\`
       SET \`status\` = 'Selesai',
           \`remaining_attempts\` = 0,
           \`direct_study\` = 1,
           \`questions_json\` = ?
       WHERE \`user_id\` = ? AND \`client_task_id\` = ?`,
      [serializeTaskQuestionsEnvelope(parsed.questions, nextState), userId, clientTaskId]
    )

    await conn.commit()

    return {
      ok: true,
      status: 200,
      keyUnlocked: true,
      alreadyFinalized: false,
      earnedXp: 0,
      earnedTickets: 0,
      evaluationState: nextState,
      questions: parsed.questions,
    }
  } catch (err) {
    try {
      await conn.rollback()
    } catch (_) {}
    throw err
  } finally {
    conn.release()
  }
}

/**
 * Memfinalisasi hasil evaluasi jawaban ("Selesai & Ambil Poin") secara ATOMIK & IDEMPOTENT di MySQL:
 * - Mengunci jawaban terakhir & remainingAttempts = 0.
 * - Menghitung XP (10 XP per jawaban benar) & bonus tiket (+1 jika skor >= 80) di backend (0 jika kunci sudah dibuka).
 * - Memperbarui user_stats & user_history_items dalam satu transaksi MySQL FOR UPDATE.
 * - Pemanggilan berulang bersifat idempotent dan TIDAK pernah menggandakan XP/tiket.
 * - Kunci jawaban & penjelasan AI baru dikembalikan setelah transaksi commit berhasil.
 */
export async function finalizeTaskEvaluationInMysql(authEmail, rawTaskId) {
  const normalized = normalizeEmail(authEmail)
  const clientTaskId = String(rawTaskId ?? '').trim().slice(0, 64)
  if (!normalized || !clientTaskId) {
    return { ok: false, status: 400, code: 'INVALID_TASK_ID', message: 'ID tugas tidak valid.' }
  }

  const db = getDbPool()
  const conn = await db.getConnection()
  try {
    await conn.beginTransaction()

    const [uRows] = await conn.query('SELECT `id` FROM `users` WHERE `email` = ? LIMIT 1', [normalized])
    if (uRows.length === 0) {
      await conn.rollback()
      return { ok: false, status: 404, code: 'USER_NOT_FOUND', message: 'Akun pengguna tidak ditemukan.' }
    }
    const userId = Number(uRows[0].id)

    const [taskRows] = await conn.query(
      'SELECT * FROM `user_tasks` WHERE `user_id` = ? AND `client_task_id` = ? LIMIT 1 FOR UPDATE',
      [userId, clientTaskId]
    )
    if (taskRows.length === 0) {
      await conn.rollback()
      return { ok: false, status: 404, code: 'TASK_NOT_FOUND', message: 'Tugas tidak ditemukan atau bukan milik akun Anda.' }
    }

    const [statRows] = await conn.query(
      'SELECT * FROM `user_stats` WHERE `user_id` = ? LIMIT 1 FOR UPDATE',
      [userId]
    )
    const stRow = statRows[0] || {}
    const taskRow = taskRows[0]
    const parsed = parseTaskQuestionsEnvelope(taskRow.questions_json, taskRow)

    // IDEMPOTENT GUARD: Jika sudah difinalisasi sebelumnya, JANGAN tambah XP/tiket lagi!
    if (parsed.evaluationState.finalized) {
      await conn.commit()
      return {
        ok: true,
        status: 200,
        finalized: true,
        alreadyFinalized: true,
        keyUnlocked: true,
        earnedXp: parsed.evaluationState.earnedXp,
        earnedTickets: parsed.evaluationState.earnedTickets,
        userScore: parsed.evaluationState.userScore,
        correctCount: parsed.questions.filter((q) => q.isCorrect).length,
        totalQuestions: parsed.questions.length || 1,
        stats: {
          xp: Number(stRow.xp) || 0,
          xpMonth: Number(stRow.xp_month) || 0,
          tickets: Number(stRow.tickets) || 0,
          soalSelesai: Number(stRow.soal_selesai) || 0,
          completedLatihan: Number(stRow.completed_latihan) || 0,
        },
        evaluationState: parsed.evaluationState,
        questions: parsed.questions,
      }
    }

    const totalQ = parsed.questions.length || 1
    const correctCount = parsed.questions.filter((q) => q.isCorrect).length
    const userScore = Math.round((correctCount / totalQ) * 100)

    // Jika pengguna sudah membuka kunci jawaban sebelumnya, XP & tiket wajib 0
    const usedKeyHelp = Boolean(parsed.evaluationState.keyRevealed || taskRow.direct_study)
    const earnedXp = usedKeyHelp ? 0 : correctCount * 10
    const earnedTickets = usedKeyHelp ? 0 : userScore >= 80 ? 1 : 0

    const nextXp = (Number(stRow.xp) || 0) + earnedXp
    const nextXpMonth = (Number(stRow.xp_month) || 0) + earnedXp
    const nextTickets = (Number(stRow.tickets) || 0) + earnedTickets
    const nextSoalSelesai = (Number(stRow.soal_selesai) || 0) + (usedKeyHelp ? 0 : correctCount)
    const nextCompletedLatihan = (Number(stRow.completed_latihan) || 0) + (usedKeyHelp ? 0 : 1)
    const nextActivityMonth = (Number(stRow.activity_month) || 0) + 1

    const nextState = {
      ...parsed.evaluationState,
      evaluated: true,
      finalized: true,
      keyRevealed: usedKeyHelp,
      remainingAttempts: 0,
      earnedXp,
      earnedTickets,
      userScore,
      finalizedAt: new Date().toISOString(),
    }

    await conn.query(
      `UPDATE \`user_tasks\`
       SET \`status\` = 'Selesai',
           \`remaining_attempts\` = 0,
           \`user_score\` = ?,
           \`direct_study\` = ?,
           \`has_submitted_answer\` = 1,
           \`questions_json\` = ?
       WHERE \`user_id\` = ? AND \`client_task_id\` = ?`,
      [
        userScore,
        usedKeyHelp ? 1 : 0,
        serializeTaskQuestionsEnvelope(parsed.questions, nextState),
        userId,
        clientTaskId,
      ]
    )

    if (!usedKeyHelp) {
      await conn.query(
        `UPDATE \`user_stats\`
         SET \`xp\` = ?,
             \`xp_month\` = ?,
             \`tickets\` = ?,
             \`soal_selesai\` = ?,
             \`completed_latihan\` = ?,
             \`activity_month\` = ?
         WHERE \`user_id\` = ?`,
        [nextXp, nextXpMonth, nextTickets, nextSoalSelesai, nextCompletedLatihan, nextActivityMonth, userId]
      )
    }

    const now = new Date()
    const dateLabel = now.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
    const dayName = now.toLocaleDateString('id-ID', { weekday: 'long' })
    const histUid = `hi_task_final_${clientTaskId}`.slice(0, 90)
    const badgeText = usedKeyHelp ? '0 XP (Kunci Dibuka)' : `+${earnedXp} XP`
    const badgeClass = usedKeyHelp
      ? 'bg-slate-100 text-slate-600'
      : 'bg-[#E1F7E9] text-[#16A34A]'
    const subtitle = usedKeyHelp
      ? `${taskRow.file_name || taskRow.name} • Kunci jawaban dibuka (0 XP)`
      : `${taskRow.file_name || taskRow.name} • Skor ${userScore}/100${earnedTickets > 0 ? ' • +1 Tiket' : ''}`

    await conn.query(
      `INSERT INTO \`user_history_items\` (
        \`user_id\`, \`history_uid\`, \`date_label\`, \`day_name\`, \`item_type\`,
        \`title\`, \`subtitle\`, \`badge_text\`, \`badge_class\`, \`has_action\`,
        \`related_task_id\`, \`group_order\`, \`item_order\`
      ) VALUES (?, ?, ?, ?, 'task', ?, ?, ?, ?, 1, ?, 0, 0)
      ON DUPLICATE KEY UPDATE
        \`subtitle\` = VALUES(\`subtitle\`),
        \`badge_text\` = VALUES(\`badge_text\`),
        \`badge_class\` = VALUES(\`badge_class\`)`,
      [
        userId,
        histUid,
        dateLabel,
        dayName,
        `Menyelesaikan ${taskRow.name || taskRow.file_name || 'Latihan'}`,
        subtitle.slice(0, 255),
        badgeText,
        badgeClass,
        clientTaskId,
      ]
    )

    await conn.commit()

    return {
      ok: true,
      status: 200,
      finalized: true,
      alreadyFinalized: false,
      keyUnlocked: true,
      earnedXp,
      earnedTickets,
      userScore,
      correctCount,
      totalQuestions: totalQ,
      stats: {
        xp: nextXp,
        xpMonth: nextXpMonth,
        tickets: nextTickets,
        soalSelesai: nextSoalSelesai,
        completedLatihan: nextCompletedLatihan,
      },
      evaluationState: nextState,
      questions: parsed.questions,
    }
  } catch (err) {
    try {
      await conn.rollback()
    } catch (_) {}
    throw err
  } finally {
    conn.release()
  }
}

/**
 * Menghapus SATU tugas milik pengguna yang sedang login dari MySQL (`equest_db.user_tasks`)
 * secara atomik menggunakan transaksi database, tanpa mengurangi XP, level, streak,
 * tiket Blind Box, koleksi figure/tema, transaksi Midtrans, maupun riwayat belajar lainnya.
 */
export async function deleteUserTaskFromMysql(authEmail, rawTaskId, options = {}) {
  const normalized = normalizeEmail(authEmail)
  if (!normalized) {
    return {
      ok: false,
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Sesi pengguna tidak valid.',
    }
  }

  const taskId = String(rawTaskId ?? '').trim()
  if (!taskId || taskId.length > 64) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_TASK_ID',
      message: 'ID tugas yang diminta tidak valid.',
    }
  }

  const db = options.dbPool || getDbPool()
  const conn = await db.getConnection()
  try {
    await conn.beginTransaction()

    const [uRows] = await conn.query(
      'SELECT `id`, `email` FROM `users` WHERE `email` = ? LIMIT 1',
      [normalized]
    )
    if (uRows.length === 0) {
      await conn.rollback()
      return {
        ok: false,
        status: 404,
        code: 'USER_NOT_FOUND',
        message: 'Akun pengguna tidak ditemukan.',
      }
    }
    const userId = Number(uRows[0].id)

    // Kunci baris tugas milik pengguna ini (parameterized query mencegah SQL injection & ID tampering)
    const [ownedRows] = await conn.query(
      `SELECT \`id\`, \`user_id\`, \`client_task_id\`, \`name\`, \`file_name\`, \`question_count\`
       FROM \`user_tasks\`
       WHERE \`user_id\` = ? AND \`client_task_id\` = ?
       LIMIT 1 FOR UPDATE`,
      [userId, taskId]
    )

    if (ownedRows.length === 0) {
      // Cek apakah ID tersebut sebenarnya merupakan tugas milik akun pengguna lain
      const numericCandidate = /^\d+$/.test(taskId) ? Number(taskId) : -1
      const [otherRows] = await conn.query(
        `SELECT \`user_id\`
         FROM \`user_tasks\`
         WHERE (\`client_task_id\` = ? OR \`id\` = ?) AND \`user_id\` <> ?
         LIMIT 1`,
        [taskId, numericCandidate, userId]
      )
      await conn.rollback()

      if (otherRows.length > 0) {
        return {
          ok: false,
          status: 403,
          code: 'FORBIDDEN_TASK_OWNERSHIP',
          message: 'Akses ditolak: Anda tidak dapat menghapus tugas milik akun pengguna lain.',
        }
      }

      return {
        ok: false,
        status: 404,
        code: 'TASK_NOT_FOUND',
        message: 'Tugas tidak ditemukan atau sudah dihapus sebelumnya.',
      }
    }

    const targetTask = ownedRows[0]

    // 1. Hapus baris tugas beserta seluruh data soal (questions_json) yang dimiliki tugas tersebut
    const [delResult] = await conn.query(
      'DELETE FROM `user_tasks` WHERE `id` = ? AND `user_id` = ? AND `client_task_id` = ?',
      [targetTask.id, userId, taskId]
    )

    if (!delResult || Number(delResult.affectedRows) !== 1) {
      throw new Error('Penghapusan baris tugas tidak mengubah data secara konsisten.')
    }

    // 2. Putuskan tautan tombol "Lihat Hasil" (related_task_id) pada riwayat belajar tugas ini
    //    agar tidak meninggalkan referensi yatim (orphan pointer), TANPA menghapus log XP/riwayat belajar!
    await conn.query(
      `UPDATE \`user_history_items\`
       SET \`has_action\` = 0,
           \`related_task_id\` = NULL
       WHERE \`user_id\` = ? AND \`related_task_id\` = ?`,
      [userId, taskId]
    )

    // 3. Ambil daftar tugas yang tersisa milik pengguna & rapikan sort_order secara berurutan
    const [remainingRows] = await conn.query(
      'SELECT * FROM `user_tasks` WHERE `user_id` = ? ORDER BY `sort_order` ASC, `id` ASC',
      [userId]
    )

    for (let idx = 0; idx < remainingRows.length; idx += 1) {
      if (Number(remainingRows[idx].sort_order) !== idx) {
        await conn.query(
          'UPDATE `user_tasks` SET `sort_order` = ? WHERE `id` = ? AND `user_id` = ?',
          [idx, remainingRows[idx].id, userId]
        )
      }
    }

    await conn.commit()

    const remainingTasks = mapTaskRowsToClientTasks(remainingRows)
    return {
      ok: true,
      status: 200,
      deletedTaskId: /^\d+$/.test(taskId) ? Number(taskId) : taskId,
      deletedTaskName: targetTask.name || targetTask.file_name || 'Tugas',
      deletedQuestionCount: Number(targetTask.question_count) || 0,
      remainingCount: remainingTasks.length,
      tasks: remainingTasks,
    }
  } catch (err) {
    try {
      await conn.rollback()
    } catch (_) {}
    throw err
  } finally {
    conn.release()
  }
}

export function getRankTierServer(xp = 0) {
  if (xp >= 400) return 'Grandmaster'
  if (xp >= 250) return 'Master Scholar'
  if (xp >= 100) return 'Pejuang Aktif'
  if (xp >= 30) return 'Pelajar Tekun'
  return 'Pemula'
}

export async function buildSortedLeaderboardFromMysql(viewerEmail = '') {
  const normalizedViewer = normalizeEmail(viewerEmail)
  const db = getDbPool()

  const [rows] = await db.query(
    `SELECT
       u.id,
       u.name,
       u.email,
       u.avatar,
       u.is_demo,
       COALESCE(s.xp, 0) AS xp,
       COALESCE(s.xp_month, 0) AS xp_month,
       COALESCE(s.streak, 0) AS streak,
       COALESCE(s.soal_selesai, 0) AS soal_selesai,
       COALESCE(s.completed_latihan, 0) AS completed_latihan,
       COALESCE(s.opened_boxes, 0) AS opened_boxes,
       (SELECT COUNT(*) FROM \`user_unlocked_figures\` uf WHERE uf.user_id = u.id) AS unlocked_figures_count
     FROM \`users\` u
     LEFT JOIN \`user_stats\` s ON s.user_id = u.id
     ORDER BY xp DESC, soal_selesai DESC, streak DESC, u.id ASC`
  )

  const entries = []
  for (const r of rows) {
    const email = normalizeEmail(r.email)
    if (!email) continue
    if ((email === DEMO_EMAIL || r.is_demo) && normalizedViewer !== DEMO_EMAIL) continue

    const xp = Number(r.xp) || 0
    entries.push({
      id: Number(r.id),
      name: r.name || email.split('@')[0],
      avatar: normalizeAvatarId(r.avatar),
      picture: null,
      xp,
      xpMonth: Number(r.xp_month) || 0,
      streak: Number(r.streak) || 0,
      soalSelesai: Number(r.soal_selesai) || 0,
      completedLatihan: Number(r.completed_latihan) || 0,
      openedBoxes: Number(r.opened_boxes) || 0,
      unlockedFiguresCount: Number(r.unlocked_figures_count) || 0,
      tierLabel: getRankTierServer(xp),
      isCurrentUser: Boolean(normalizedViewer && email === normalizedViewer),
      _email: email,
    })
  }

  return entries.map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
  }))
}
