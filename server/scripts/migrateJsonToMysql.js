import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import getDbPool, { ensureDatabaseSchema, closeDbPool } from '../config/database.js'
import { createJsonStoresBackup } from './backupData.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const DATA_DIR = path.join(__dirname, '..', 'data')

const DEMO_EMAIL = 'diva.novaliza@equest.edu'
const ALLOWED_AVATAR_IDS = [
  'scholar_blue',
  'explorer_mint',
  'astro_indigo',
  'cat_rose',
  'robo_cyan',
  'wizard_purple',
  'sunny_amber',
  'panda_sage',
  'knight_crimson',
  'fox_coral',
  'bunny_sky',
  'owl_gold',
]
const LEGACY_AVATAR_MAP = {
  '👩‍🎓': 'explorer_mint',
  '🎓': 'scholar_blue',
  '🌐': 'astro_indigo',
  '👤': 'scholar_blue',
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase()
}

function normalizeAvatarId(raw) {
  if (typeof raw === 'string' && ALLOWED_AVATAR_IDS.includes(raw)) return raw
  if (typeof raw === 'string' && LEGACY_AVATAR_MAP[raw]) return LEGACY_AVATAR_MAP[raw]
  return 'scholar_blue'
}

function deterministicIdFromEmail(email) {
  const normalized = normalizeEmail(email)
  let hash = 2166136261
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return 100000 + (Math.abs(hash) % 899999999)
}

function parseIsoToMysqlDatetime(raw) {
  if (!raw) return null
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return null
  const pad = (n) => String(n).padStart(2, '0')
  // Konversi ke WITA (UTC+8) agar konsisten dengan timezone koneksi '+08:00'
  const wita = new Date(d.getTime() + 8 * 3600 * 1000)
  return `${wita.getUTCFullYear()}-${pad(wita.getUTCMonth() + 1)}-${pad(wita.getUTCDate())} ${pad(
    wita.getUTCHours()
  )}:${pad(wita.getUTCMinutes())}:${pad(wita.getUTCSeconds())}`
}

function parseDateKeyOrNull(raw) {
  if (typeof raw !== 'string') return null
  const clean = raw.trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(clean) ? clean : null
}

function stableHashUid(prefix, content) {
  const digest = crypto.createHash('sha1').update(String(content), 'utf-8').digest('hex').slice(0, 24)
  return `${prefix}_${digest}`
}

function readJsonFileOrEmpty(fileName) {
  const p = path.join(DATA_DIR, fileName)
  if (!fs.existsSync(p)) return {}
  const raw = fs.readFileSync(p, 'utf-8')
  return raw.trim() ? JSON.parse(raw) : {}
}

export async function runJsonToMysqlMigration({ skipBackup = false } = {}) {
  let backupResult = null
  if (!skipBackup) {
    backupResult = createJsonStoresBackup('pre_mysql_migration')
  }

  await ensureDatabaseSchema()
  const db = getDbPool()

  const usersJson = readJsonFileOrEmpty('users_store.json')
  const accountsJson = readJsonFileOrEmpty('accounts_store.json')
  const transactionsJson = readJsonFileOrEmpty('transactions_store.json')

  // Hitung ringkasan sumber JSON sebelum migrasi untuk verifikasi akhir
  const allEmailsSet = new Set([
    ...Object.keys(usersJson).map(normalizeEmail),
    ...Object.keys(accountsJson).map(normalizeEmail),
  ])
  allEmailsSet.delete('')
  const allEmails = Array.from(allEmailsSet)

  const preSummary = {
    usersInUsersJson: Object.keys(usersJson).length,
    accountsInAccountsJson: Object.keys(accountsJson).length,
    distinctAccountEmails: allEmails.length,
    usersWithBcryptHash: Object.values(usersJson).filter((u) =>
      String(u?.passwordHash || '').startsWith('$2')
    ).length,
    totalFigures: 0,
    totalThemes: 0,
    totalRewards: 0,
    totalTasks: 0,
    totalHistoryItems: 0,
    totalTransactions: Object.keys(transactionsJson).length,
  }

  for (const email of allEmails) {
    const acc = accountsJson[email] || {}
    const st = acc.stats || {}
    const figs = new Set(Array.isArray(st.unlockedFigures) ? st.unlockedFigures.filter(Boolean) : [])
    const themes = new Set([
      'blue',
      ...(Array.isArray(st.unlockedThemes) ? st.unlockedThemes.filter(Boolean) : []),
    ])
    preSummary.totalFigures += figs.size
    preSummary.totalThemes += themes.size
    preSummary.totalRewards += Array.isArray(st.rewards) ? st.rewards.length : 0
    preSummary.totalTasks += Array.isArray(acc.tasks) ? acc.tasks.length : 0
    if (Array.isArray(acc.history)) {
      for (const grp of acc.history) {
        preSummary.totalHistoryItems += Array.isArray(grp?.items) ? grp.items.length : 0
      }
    }
  }

  const conn = await db.getConnection()
  try {
    await conn.beginTransaction()

    const emailToUserId = new Map()

    // 1. Migrasi tabel `users` & `user_stats` & koleksi terkait per akun
    for (const email of allEmails) {
      const u = usersJson[email] || {}
      const acc = accountsJson[email] || {}
      const st = acc.stats || {}
      const srvStreak = acc.serverStreak || {}
      const srvPrem = acc.serverPremium || {}

      const numericId = Number(u.id) > 0 ? Math.floor(Number(u.id)) : deterministicIdFromEmail(email)
      const name = String(u.name || email.split('@')[0]).trim().slice(0, 100)
      const passwordHash =
        typeof u.passwordHash === 'string' && u.passwordHash.trim().length > 0
          ? u.passwordHash.trim()
          : null
      const avatar = normalizeAvatarId(u.avatar)
      const provider = u.provider === 'google' ? 'google' : 'email'
      const googleSub = u.googleSub ? String(u.googleSub).slice(0, 128) : null
      const picture = null
      const isDemo = email === DEMO_EMAIL || u.isDemo === true ? 1 : 0
      const isAutoIndexed = u.isAutoIndexedFromProgress === true && !passwordHash ? 1 : 0
      const createdLabel = u.createdAt ? String(u.createdAt).slice(0, 40) : '2026'
      const updatedAtDt = parseIsoToMysqlDatetime(u.updatedAt || acc.updatedAt) || parseIsoToMysqlDatetime(new Date().toISOString())

      // Cek apakah email sudah ada di MySQL (agar idempoten & tidak bentrok ID bila dijalankan ulang)
      const [existingRows] = await conn.query('SELECT id FROM `users` WHERE email = ? LIMIT 1', [email])
      let finalUserId = existingRows.length > 0 ? Number(existingRows[0].id) : numericId

      await conn.query(
        `INSERT INTO \`users\`
          (\`id\`, \`name\`, \`email\`, \`password_hash\`, \`avatar\`, \`provider\`, \`google_sub\`, \`picture\`, \`is_demo\`, \`is_auto_indexed\`, \`created_label\`, \`updated_at\`)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
          \`name\` = VALUES(\`name\`),
          \`password_hash\` = COALESCE(VALUES(\`password_hash\`), \`password_hash\`),
          \`avatar\` = VALUES(\`avatar\`),
          \`provider\` = VALUES(\`provider\`),
          \`google_sub\` = COALESCE(VALUES(\`google_sub\`), \`google_sub\`),
          \`is_demo\` = VALUES(\`is_demo\`),
          \`is_auto_indexed\` = VALUES(\`is_auto_indexed\`),
          \`created_label\` = COALESCE(\`created_label\`, VALUES(\`created_label\`))`,
        [
          finalUserId,
          name,
          email,
          passwordHash,
          avatar,
          provider,
          googleSub,
          picture,
          isDemo,
          isAutoIndexed,
          createdLabel,
          updatedAtDt,
        ]
      )

      const [confirmedUser] = await conn.query('SELECT id FROM `users` WHERE email = ? LIMIT 1', [email])
      finalUserId = Number(confirmedUser[0].id)
      emailToUserId.set(email, finalUserId)

      // 2. Siapkan nilai user_stats gabungan (serverStreak + serverPremium + stats)
      const xp = Math.max(0, Math.floor(Number(st.xp) || 0))
      const xpMonth = Math.max(0, Math.floor(Number(st.xpMonth) || 0))
      const tickets = Math.max(0, Math.floor(Number(st.tickets ?? (isDemo ? 10 : 1)) || 0))
      const streak = Math.max(1, Math.floor(Number(srvStreak.streak ?? st.streak ?? 1) || 1))
      const previousStreak = Math.max(
        0,
        Math.floor(Number(srvStreak.previousStreak ?? st.previousStreak ?? Math.max(0, streak - 1)) || 0)
      )
      const lastLoginDate = parseDateKeyOrNull(srvStreak.lastLoginDate || st.lastLoginDate)
      const streakStartedDate = parseDateKeyOrNull(srvStreak.streakStartedDate || st.streakStartedDate)
      const streakIncreasedDate = parseDateKeyOrNull(
        srvStreak.streakIncreasedDate || st.streakIncreasedDate
      )
      const streakResetDate = parseDateKeyOrNull(srvStreak.streakResetDate || st.streakResetDate)
      const loginDatesArr = Array.isArray(srvStreak.loginDates)
        ? srvStreak.loginDates
        : Array.isArray(st.loginDates)
          ? st.loginDates
          : lastLoginDate
            ? [lastLoginDate]
            : []

      const soalSelesai = Math.max(0, Math.floor(Number(st.soalSelesai) || 0))
      const completedLatihan = Math.max(0, Math.floor(Number(st.completedLatihan) || 0))
      const filesUploaded = Math.max(0, Math.floor(Number(st.filesUploaded) || 0))
      const activityMonth = Math.max(0, Math.floor(Number(st.activityMonth) || 0))
      const openedBoxes = Math.max(0, Math.floor(Number(st.openedBoxes) || 0))
      const activeTheme = String(st.activeTheme || 'blue').slice(0, 50)
      const blindBoxBadgeUnlocked = st.blindBoxBadgeUnlocked ? 1 : 0

      const rawPlan = srvPrem.premiumPlan ?? st.premiumPlan ?? 'free'
      const validPaidPlan = rawPlan === 'monthly' || rawPlan === 'semester'
      const isPremBool = Boolean((srvPrem.isPremium ?? st.isPremium) && validPaidPlan)
      const premiumPlan = isPremBool ? rawPlan : 'free'
      const premiumActivatedLabel = isPremBool
        ? String(srvPrem.premiumActivatedAt || st.premiumActivatedAt || '').slice(0, 40) || null
        : null
      const premiumActivatedAt = isPremBool
        ? parseIsoToMysqlDatetime(srvPrem.premiumActivatedAtIso)
        : null
      const premiumExpiresAt = isPremBool
        ? parseIsoToMysqlDatetime(srvPrem.premiumExpiresAt || st.premiumExpiresAt)
        : null
      const premiumPaymentMethod = isPremBool
        ? String(srvPrem.premiumPaymentMethod || st.premiumPaymentMethod || '').slice(0, 120) || null
        : null
      const premiumInvoice = isPremBool
        ? String(srvPrem.premiumInvoice || st.premiumInvoice || '').slice(0, 100) || null
        : null
      const premiumPayerInfo = isPremBool
        ? String(srvPrem.premiumPayerInfo || st.premiumPayerInfo || '').slice(0, 191) || null
        : null
      const lastPremTickets = isPremBool
        ? Math.max(0, Math.floor(Number(srvPrem.lastPremiumBonusTickets ?? st.lastPremiumBonusTickets) || 0))
        : 0
      const lastPremXp = isPremBool
        ? Math.max(0, Math.floor(Number(srvPrem.lastPremiumBonusXp ?? 0) || 0))
        : 0
      const lastDevResetAt = parseIsoToMysqlDatetime(srvPrem.lastDevResetAt)
      const prevInvBeforeReset = srvPrem.previousInvoiceBeforeReset
        ? String(srvPrem.previousInvoiceBeforeReset).slice(0, 100)
        : null
      const prevPlanBeforeReset = srvPrem.previousPlanBeforeReset
        ? String(srvPrem.previousPlanBeforeReset).slice(0, 30)
        : null

      const extraFlags = {
        divaOwnerRewardsAppliedV3: Boolean(st.divaOwnerRewardsAppliedV3),
        nonOwnerCleanedV3: Boolean(st.nonOwnerCleanedV3),
      }

      await conn.query(
        `INSERT INTO \`user_stats\` (
          \`user_id\`, \`xp\`, \`xp_month\`, \`tickets\`, \`streak\`, \`previous_streak\`,
          \`last_login_date\`, \`streak_started_date\`, \`streak_increased_date\`, \`streak_reset_date\`,
          \`streak_timezone\`, \`login_dates_json\`, \`soal_selesai\`, \`completed_latihan\`,
          \`files_uploaded\`, \`activity_month\`, \`opened_boxes\`, \`active_theme\`,
          \`blind_box_badge_unlocked\`, \`is_premium\`, \`premium_plan\`, \`premium_activated_label\`,
          \`premium_activated_at\`, \`premium_expires_at\`, \`premium_payment_method\`, \`premium_invoice\`,
          \`premium_payer_info\`, \`last_premium_bonus_tickets\`, \`last_premium_bonus_xp\`,
          \`last_dev_reset_at\`, \`previous_invoice_before_reset\`, \`previous_plan_before_reset\`,
          \`extra_flags_json\`
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Asia/Makassar', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          \`xp\` = VALUES(\`xp\`),
          \`xp_month\` = VALUES(\`xp_month\`),
          \`tickets\` = VALUES(\`tickets\`),
          \`streak\` = VALUES(\`streak\`),
          \`previous_streak\` = VALUES(\`previous_streak\`),
          \`last_login_date\` = VALUES(\`last_login_date\`),
          \`streak_started_date\` = VALUES(\`streak_started_date\`),
          \`streak_increased_date\` = VALUES(\`streak_increased_date\`),
          \`streak_reset_date\` = VALUES(\`streak_reset_date\`),
          \`login_dates_json\` = VALUES(\`login_dates_json\`),
          \`soal_selesai\` = VALUES(\`soal_selesai\`),
          \`completed_latihan\` = VALUES(\`completed_latihan\`),
          \`files_uploaded\` = VALUES(\`files_uploaded\`),
          \`activity_month\` = VALUES(\`activity_month\`),
          \`opened_boxes\` = VALUES(\`opened_boxes\`),
          \`active_theme\` = VALUES(\`active_theme\`),
          \`blind_box_badge_unlocked\` = VALUES(\`blind_box_badge_unlocked\`),
          \`is_premium\` = VALUES(\`is_premium\`),
          \`premium_plan\` = VALUES(\`premium_plan\`),
          \`premium_activated_label\` = VALUES(\`premium_activated_label\`),
          \`premium_activated_at\` = VALUES(\`premium_activated_at\`),
          \`premium_expires_at\` = VALUES(\`premium_expires_at\`),
          \`premium_payment_method\` = VALUES(\`premium_payment_method\`),
          \`premium_invoice\` = VALUES(\`premium_invoice\`),
          \`premium_payer_info\` = VALUES(\`premium_payer_info\`),
          \`last_premium_bonus_tickets\` = VALUES(\`last_premium_bonus_tickets\`),
          \`last_premium_bonus_xp\` = VALUES(\`last_premium_bonus_xp\`),
          \`extra_flags_json\` = VALUES(\`extra_flags_json\`)`,
        [
          finalUserId,
          xp,
          xpMonth,
          tickets,
          streak,
          previousStreak,
          lastLoginDate,
          streakStartedDate,
          streakIncreasedDate,
          streakResetDate,
          JSON.stringify(loginDatesArr),
          soalSelesai,
          completedLatihan,
          filesUploaded,
          activityMonth,
          openedBoxes,
          activeTheme,
          blindBoxBadgeUnlocked,
          isPremBool ? 1 : 0,
          premiumPlan,
          premiumActivatedLabel,
          premiumActivatedAt,
          premiumExpiresAt,
          premiumPaymentMethod,
          premiumInvoice,
          premiumPayerInfo,
          lastPremTickets,
          lastPremXp,
          lastDevResetAt,
          prevInvBeforeReset,
          prevPlanBeforeReset,
          JSON.stringify(extraFlags),
        ]
      )

      // 3. Migrasi `user_unlocked_figures`
      const figureList = Array.isArray(st.unlockedFigures)
        ? Array.from(new Set(st.unlockedFigures.filter(Boolean)))
        : []
      for (const figId of figureList) {
        await conn.query(
          `INSERT INTO \`user_unlocked_figures\` (\`user_id\`, \`figure_id\`)
           VALUES (?, ?)
           ON DUPLICATE KEY UPDATE \`figure_id\` = VALUES(\`figure_id\`)`,
          [finalUserId, String(figId).slice(0, 64)]
        )
      }

      // 4. Migrasi `user_unlocked_themes` (selalu sertakan 'blue')
      const themeList = Array.from(
        new Set(['blue', ...(Array.isArray(st.unlockedThemes) ? st.unlockedThemes.filter(Boolean) : [])])
      )
      for (const themeId of themeList) {
        await conn.query(
          `INSERT INTO \`user_unlocked_themes\` (\`user_id\`, \`theme_id\`)
           VALUES (?, ?)
           ON DUPLICATE KEY UPDATE \`theme_id\` = VALUES(\`theme_id\`)`,
          [finalUserId, String(themeId).slice(0, 64)]
        )
      }

      // 5. Migrasi `blind_box_rewards`
      const rewards = Array.isArray(st.rewards) ? st.rewards : []
      for (let rIdx = 0; rIdx < rewards.length; rIdx += 1) {
        const rw = rewards[rIdx] || {}
        const uid =
          rw.id !== undefined && rw.id !== null
            ? `rw_${String(rw.id).slice(0, 60)}`
            : stableHashUid('rw', `${rIdx}|${rw.name}|${rw.date}|${rw.type}`)
        await conn.query(
          `INSERT INTO \`blind_box_rewards\` (
            \`user_id\`, \`reward_uid\`, \`reward_type\`, \`reward_name\`, \`reward_icon\`,
            \`reward_desc\`, \`xp_gained\`, \`tickets_gained\`, \`figure_id\`, \`theme_id\`,
            \`date_label\`, \`reward_payload_json\`, \`sort_order\`
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            \`reward_name\` = VALUES(\`reward_name\`),
            \`reward_payload_json\` = VALUES(\`reward_payload_json\`),
            \`sort_order\` = VALUES(\`sort_order\`)`,
          [
            finalUserId,
            uid,
            String(rw.type || 'item').slice(0, 40),
            String(rw.name || 'Hadiah Blind Box').slice(0, 160),
            rw.icon ? String(rw.icon).slice(0, 32) : null,
            rw.desc ? String(rw.desc).slice(0, 255) : null,
            Math.max(0, Math.floor(Number(rw.xp) || 0)),
            Math.max(0, Math.floor(Number(rw.tickets) || 0)),
            rw.figureId ? String(rw.figureId).slice(0, 64) : null,
            rw.themeId ? String(rw.themeId).slice(0, 64) : null,
            rw.date ? String(rw.date).slice(0, 40) : null,
            JSON.stringify(rw),
            rIdx,
          ]
        )
      }

      // 6. Migrasi `user_tasks`
      const tasks = Array.isArray(acc.tasks) ? acc.tasks : []
      for (let tIdx = 0; tIdx < tasks.length; tIdx += 1) {
        const t = tasks[tIdx] || {}
        const clientTaskId = String(t.id ?? `task_${tIdx + 1}`).slice(0, 64)
        const questionsArr = Array.isArray(t.questions) ? t.questions : []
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
            finalUserId,
            clientTaskId,
            String(t.name || t.fileName || 'soal_latihan.pdf').slice(0, 255),
            String(t.fileName || t.name || 'soal_latihan.pdf').slice(0, 255),
            t.fileSize ? String(t.fileSize).slice(0, 40) : null,
            t.fileType ? String(t.fileType).slice(0, 30) : null,
            t.rawQuestionText ? String(t.rawQuestionText) : null,
            Math.max(0, Math.floor(Number(t.questionCount ?? questionsArr.length) || 0)),
            t.uploadDate ? String(t.uploadDate).slice(0, 50) : null,
            String(t.status || 'Sedang Dikerjakan').slice(0, 50),
            Number.isFinite(Number(t.remainingAttempts)) ? Math.floor(Number(t.remainingAttempts)) : 2,
            Math.max(0, Math.floor(Number(t.userScore) || 0)),
            t.directStudy ? 1 : 0,
            t.hasSubmittedAnswer === false ? 0 : 1,
            JSON.stringify(questionsArr),
            tIdx,
          ]
        )
      }

      // 7. Migrasi `user_history_items`
      const historyGroups = Array.isArray(acc.history) ? acc.history : []
      for (let gIdx = 0; gIdx < historyGroups.length; gIdx += 1) {
        const grp = historyGroups[gIdx] || {}
        const dateLabel = String(grp.dateLabel || 'Hari Ini').slice(0, 50)
        const dayName = String(grp.dayName || '-').slice(0, 30)
        const items = Array.isArray(grp.items) ? grp.items : []
        for (let iIdx = 0; iIdx < items.length; iIdx += 1) {
          const it = items[iIdx] || {}
          const histUid =
            it.id !== undefined && it.id !== null
              ? `hi_${String(it.id).slice(0, 72)}`
              : stableHashUid('hi', `${dateLabel}|${gIdx}|${iIdx}|${it.title}|${it.subtitle}`)
          await conn.query(
            `INSERT INTO \`user_history_items\` (
              \`user_id\`, \`history_uid\`, \`date_label\`, \`day_name\`, \`item_type\`,
              \`title\`, \`subtitle\`, \`badge_text\`, \`badge_class\`, \`has_action\`,
              \`related_task_id\`, \`group_order\`, \`item_order\`
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
              \`title\` = VALUES(\`title\`),
              \`subtitle\` = VALUES(\`subtitle\`),
              \`badge_text\` = VALUES(\`badge_text\`),
              \`badge_class\` = VALUES(\`badge_class\`),
              \`group_order\` = VALUES(\`group_order\`),
              \`item_order\` = VALUES(\`item_order\`)`,
            [
              finalUserId,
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

    // 8. Migrasi `payment_transactions`
    for (const [rawOrderId, tx] of Object.entries(transactionsJson)) {
      if (!tx || typeof tx !== 'object') continue
      const orderId = String(tx.orderId || rawOrderId).trim().slice(0, 100)
      const txEmail = normalizeEmail(tx.userEmail)
      let userId = emailToUserId.get(txEmail)
      if (!userId && txEmail) {
        const [uRows] = await conn.query('SELECT id FROM `users` WHERE email = ? LIMIT 1', [txEmail])
        if (uRows.length > 0) userId = Number(uRows[0].id)
      }
      if (!userId) continue

      const createdAtDt = parseIsoToMysqlDatetime(tx.createdAt) || parseIsoToMysqlDatetime(new Date().toISOString())
      const updatedAtDt = parseIsoToMysqlDatetime(tx.updatedAt) || createdAtDt
      const fulfilledAtDt = parseIsoToMysqlDatetime(tx.fulfilledAt)
      const dupNotifDt = parseIsoToMysqlDatetime(tx.lastDuplicateNotificationAt)

      await conn.query(
        `INSERT INTO \`payment_transactions\` (
          \`order_id\`, \`user_id\`, \`user_email\`, \`user_name\`, \`item_id\`, \`item_type\`,
          \`item_name\`, \`gross_amount\`, \`bonus_tickets\`, \`bonus_xp\`, \`duration_days\`,
          \`requested_channel\`, \`provider\`, \`snap_token\`, \`redirect_url\`,
          \`transaction_status\`, \`fraud_status\`, \`payment_type\`, \`payment_method_label\`,
          \`midtrans_transaction_id\`, \`status_code\`, \`fulfilled\`, \`fulfilled_at\`,
          \`fulfilled_source\`, \`webhook_delivery_count\`, \`last_duplicate_notification_at\`,
          \`fulfillment_summary_json\`, \`status_history_json\`, \`created_at\`, \`updated_at\`
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          \`transaction_status\` = VALUES(\`transaction_status\`),
          \`fraud_status\` = VALUES(\`fraud_status\`),
          \`payment_type\` = VALUES(\`payment_type\`),
          \`payment_method_label\` = VALUES(\`payment_method_label\`),
          \`fulfilled\` = VALUES(\`fulfilled\`),
          \`fulfilled_at\` = VALUES(\`fulfilled_at\`),
          \`status_history_json\` = VALUES(\`status_history_json\`),
          \`updated_at\` = VALUES(\`updated_at\`)`,
        [
          orderId,
          userId,
          txEmail,
          tx.userName ? String(tx.userName).slice(0, 100) : null,
          String(tx.itemId || 'monthly').slice(0, 40),
          tx.itemType === 'ticket' ? 'ticket' : 'plan',
          String(tx.itemName || 'EQuest Item').slice(0, 120),
          Math.max(0, Math.floor(Number(tx.grossAmount) || 0)),
          Math.max(0, Math.floor(Number(tx.bonusTickets) || 0)),
          Math.max(0, Math.floor(Number(tx.bonusXp) || 0)),
          Math.max(0, Math.floor(Number(tx.durationDays) || 0)),
          tx.requestedChannel ? String(tx.requestedChannel).slice(0, 100) : null,
          String(tx.provider || 'midtrans_sandbox').slice(0, 40),
          tx.snapToken ? String(tx.snapToken).slice(0, 255) : null,
          tx.redirectUrl ? String(tx.redirectUrl).slice(0, 500) : null,
          String(tx.transactionStatus || 'pending').slice(0, 40),
          tx.fraudStatus ? String(tx.fraudStatus).slice(0, 40) : null,
          tx.paymentType ? String(tx.paymentType).slice(0, 60) : null,
          tx.paymentMethodLabel ? String(tx.paymentMethodLabel).slice(0, 120) : null,
          tx.midtransTransactionId ? String(tx.midtransTransactionId).slice(0, 100) : null,
          tx.statusCode ? String(tx.statusCode).slice(0, 16) : null,
          tx.fulfilled ? 1 : 0,
          fulfilledAtDt,
          tx.fulfilledSource ? String(tx.fulfilledSource).slice(0, 50) : null,
          Math.max(0, Math.floor(Number(tx.webhookDeliveryCount) || 0)),
          dupNotifDt,
          tx.fulfillmentSummary ? JSON.stringify(tx.fulfillmentSummary) : null,
          Array.isArray(tx.statusHistory) ? JSON.stringify(tx.statusHistory) : null,
          createdAtDt,
          updatedAtDt,
        ]
      )
    }

    await conn.commit()
  } catch (err) {
    await conn.rollback()
    throw err
  } finally {
    conn.release()
  }

  // Verifikasi jumlah data di MySQL setelah migrasi
  const countTable = async (tbl) => {
    const [r] = await db.query(`SELECT COUNT(*) AS c FROM \`${tbl}\``)
    return Number(r[0].c)
  }
  const [hashRows] = await db.query(
    "SELECT COUNT(*) AS c FROM `users` WHERE `password_hash` LIKE '$2%'"
  )

  const postSummary = {
    users: await countTable('users'),
    usersWithBcryptHash: Number(hashRows[0].c),
    user_stats: await countTable('user_stats'),
    user_unlocked_figures: await countTable('user_unlocked_figures'),
    user_unlocked_themes: await countTable('user_unlocked_themes'),
    blind_box_rewards: await countTable('blind_box_rewards'),
    user_tasks: await countTable('user_tasks'),
    user_history_items: await countTable('user_history_items'),
    payment_transactions: await countTable('payment_transactions'),
  }

  return {
    backupDir: backupResult?.backupDir || null,
    preSummary,
    postSummary,
  }
}

const isCliDirect =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)

if (isCliDirect) {
  ;(async () => {
    try {
      console.log('=== MEMULAI BACKUP & MIGRASI JSON -> MYSQL (equest_db) ===')
      const res = await runJsonToMysqlMigration()
      console.log('Backup JSON tersimpan di:', res.backupDir)
      console.log('Ringkasan SEBELUM Migrasi (JSON):', res.preSummary)
      console.log('Ringkasan SESUDAH Migrasi (MySQL):', res.postSummary)
    } catch (err) {
      console.error('Migrasi gagal:', err)
      process.exitCode = 1
    } finally {
      await closeDbPool()
    }
  })()
}
