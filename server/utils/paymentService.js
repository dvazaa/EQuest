import path from 'path'
import crypto from 'crypto'
import dotenv from 'dotenv'
import { fileURLToPath } from 'url'
import getDbPool from '../config/database.js'
import { normalizeEmail } from './usersStore.js'
import {
  STREAK_TIMEZONE,
  extractEffectivePremiumFromStatsRow,
  getAccountDataFromMysql,
  recordDailyLoginStreak,
} from './streakService.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
dotenv.config({ path: path.join(__dirname, '..', '.env'), override: false })

export const PAYMENT_CATALOG = Object.freeze({
  monthly: Object.freeze({
    id: 'monthly',
    itemType: 'plan',
    name: 'Premium Pelajar',
    grossAmount: 9000,
    priceLabel: 'Rp 9.000',
    period: '/ bulan',
    durationDays: 30,
    bonusTickets: 3,
    bonusXp: 50,
  }),
  semester: Object.freeze({
    id: 'semester',
    itemType: 'plan',
    name: 'Premium Semesteran',
    grossAmount: 54000,
    priceLabel: 'Rp 54.000',
    period: '/ 6 bulan',
    durationDays: 180,
    bonusTickets: 10,
    bonusXp: 150,
  }),
  pack_3: Object.freeze({
    id: 'pack_3',
    itemType: 'ticket',
    name: 'Paket 3 Tiket Blind Box',
    grossAmount: 3000,
    priceLabel: 'Rp 3.000',
    period: 'Pembelian Sekali',
    durationDays: 0,
    bonusTickets: 3,
    bonusXp: 15,
  }),
  pack_8: Object.freeze({
    id: 'pack_8',
    itemType: 'ticket',
    name: 'Paket 8 Tiket Blind Box',
    grossAmount: 6000,
    priceLabel: 'Rp 6.000',
    period: 'Pembelian Sekali',
    durationDays: 0,
    bonusTickets: 8,
    bonusXp: 40,
  }),
  pack_20: Object.freeze({
    id: 'pack_20',
    itemType: 'ticket',
    name: 'Paket 20 Tiket Blind Box',
    grossAmount: 12000,
    priceLabel: 'Rp 12.000',
    period: 'Pembelian Sekali',
    durationDays: 0,
    bonusTickets: 20,
    bonusXp: 100,
  }),
})

function safeParseJson(raw, fallback) {
  if (raw === null || raw === undefined) return fallback
  if (typeof raw === 'object') return raw
  try {
    return JSON.parse(String(raw))
  } catch (_) {
    return fallback
  }
}

function toWitaMysqlDatetime(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date)
  const pad = (n) => String(n).padStart(2, '0')
  const wita = new Date(d.getTime() + 8 * 3600 * 1000)
  return `${wita.getUTCFullYear()}-${pad(wita.getUTCMonth() + 1)}-${pad(wita.getUTCDate())} ${pad(
    wita.getUTCHours()
  )}:${pad(wita.getUTCMinutes())}:${pad(wita.getUTCSeconds())}`
}

function sanitizeEnvSecret(raw) {
  let val = String(raw || '').trim()
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1).trim()
  }
  return val
}

export function getMidtransConfig() {
  const serverKey = sanitizeEnvSecret(process.env.MIDTRANS_SERVER_KEY)
  const clientKey = sanitizeEnvSecret(process.env.MIDTRANS_CLIENT_KEY)
  const signatureSecretKey = sanitizeEnvSecret(process.env.MIDTRANS_SIGNATURE_SECRET_KEY)
  // Pertahankan Midtrans Sandbox (MIDTRANS_IS_PRODUCTION=false) sesuai ketentuan proyek perkuliahan
  const isProduction = String(process.env.MIDTRANS_IS_PRODUCTION || '').trim().toLowerCase() === 'true'
  const hasValidKeys = Boolean(
    serverKey &&
      clientKey &&
      !serverKey.includes('your_sandbox_server_key') &&
      !serverKey.includes('your_midtrans_server_key')
  )

  return {
    serverKey,
    clientKey,
    signatureSecretKey,
    isProduction,
    hasValidKeys,
    snapApiUrl: isProduction
      ? 'https://app.midtrans.com/snap/v1/transactions'
      : 'https://app.sandbox.midtrans.com/snap/v1/transactions',
    coreStatusBaseUrl: isProduction
      ? 'https://api.midtrans.com/v2'
      : 'https://api.sandbox.midtrans.com/v2',
  }
}

export function isDevTestingEnvironment() {
  const nodeEnv = (process.env.NODE_ENV || 'development').trim().toLowerCase()
  const isMidtransProd = process.env.MIDTRANS_IS_PRODUCTION === 'true'
  return nodeEnv !== 'production' && !isMidtransProd
}

export function isDevResetAllowed() {
  if (!isDevTestingEnvironment()) return false
  const explicitFlag = (process.env.ALLOW_DEV_PREMIUM_RESET || '').trim().toLowerCase()
  if (explicitFlag === 'false' || explicitFlag === '0') return false
  return true
}

export function isDevSimulatorAllowed() {
  if (!isDevTestingEnvironment()) return false
  const explicitFlag = (process.env.ALLOW_DEV_PAYMENT_SIMULATOR || '').trim().toLowerCase()
  if (explicitFlag === 'false' || explicitFlag === '0') return false
  return true
}

export function resolveCatalogItem(itemId, expectedType = '') {
  const cleanId = String(itemId || '').trim()
  const item = PAYMENT_CATALOG[cleanId] || null
  if (!item) {
    return { valid: false, code: 'INVALID_PACKAGE', message: 'Pilihan paket atau tiket tidak valid.' }
  }
  if (expectedType && item.itemType !== expectedType) {
    return {
      valid: false,
      code: 'PACKAGE_TYPE_MISMATCH',
      message: 'Jenis item pembayaran tidak sesuai dengan katalog resmi.',
    }
  }
  return { valid: true, item }
}

export function computeMidtransSignature(orderId, statusCode, grossAmount, serverKey) {
  const payload = `${String(orderId || '')}${String(statusCode || '')}${String(grossAmount || '')}${String(serverKey || '')}`
  return crypto.createHash('sha512').update(payload, 'utf-8').digest('hex')
}

export function isMidtransTestNotificationOrderId(orderId) {
  return /^payment_notif_test_/i.test(String(orderId || '').trim())
}

export function verifyMidtransMerchantId(receivedMerchantId) {
  const configuredMerchantId = (process.env.MIDTRANS_MERCHANT_ID || '').trim()
  if (!configuredMerchantId) return true
  const received = String(receivedMerchantId || '').trim()
  if (!received) return false
  return configuredMerchantId === received
}

export function verifyMidtransWebhookSignature({
  orderId,
  statusCode,
  grossAmount,
  signatureKey,
  serverKey,
  signatureSecretKey = '',
}) {
  const candidateKeys = Array.from(
    new Set([sanitizeEnvSecret(signatureSecretKey), sanitizeEnvSecret(serverKey)].filter(Boolean))
  )
  if (!orderId || !statusCode || !grossAmount || !signatureKey || candidateKeys.length === 0) {
    return false
  }
  const receivedHex = String(signatureKey).trim().toLowerCase()
  for (const key of candidateKeys) {
    const expectedHex = computeMidtransSignature(orderId, statusCode, grossAmount, key)
    if (expectedHex.length !== receivedHex.length) {
      continue
    }
    try {
      if (
        crypto.timingSafeEqual(
          Buffer.from(expectedHex, 'utf-8'),
          Buffer.from(receivedHex, 'utf-8')
        )
      ) {
        return true
      }
    } catch (_) {
      continue
    }
  }
  return false
}

export function classifyMidtransStatus(midtransPayload = {}) {
  const statusCode = String(midtransPayload.status_code || '').trim()
  const txStatus = String(midtransPayload.transaction_status || '')
    .trim()
    .toLowerCase()
  const fraudStatus = String(midtransPayload.fraud_status || '')
    .trim()
    .toLowerCase()

  if (statusCode === '404' || !txStatus) {
    return {
      paymentState: 'pending',
      normalizedStatus: 'pending',
      shouldFulfill: false,
      reason: 'Metode pembayaran pada popup Midtrans Snap belum diselesaikan.',
    }
  }

  if (txStatus === 'settlement') {
    if (fraudStatus && fraudStatus !== 'accept') {
      return {
        paymentState: 'pending',
        normalizedStatus: txStatus,
        shouldFulfill: false,
        reason: `Transaksi memerlukan peninjauan fraud (${fraudStatus}).`,
      }
    }
    return {
      paymentState: 'paid',
      normalizedStatus: 'settlement',
      shouldFulfill: true,
      reason: 'Pembayaran telah lunas (settlement) dan terverifikasi oleh Midtrans.',
    }
  }

  if (txStatus === 'capture') {
    if (!fraudStatus || fraudStatus === 'accept') {
      return {
        paymentState: 'paid',
        normalizedStatus: 'capture',
        shouldFulfill: true,
        reason: 'Pembayaran kartu berhasil di-capture (accept) dan terverifikasi oleh Midtrans.',
      }
    }
    if (fraudStatus === 'challenge') {
      return {
        paymentState: 'pending',
        normalizedStatus: 'challenge',
        shouldFulfill: false,
        reason: 'Pembayaran masih berstatus challenge (menunggu verifikasi anti-fraud).',
      }
    }
    return {
      paymentState: 'failed',
      normalizedStatus: 'deny',
      shouldFulfill: false,
      reason: 'Pembayaran ditolak oleh sistem anti-fraud.',
    }
  }

  if (txStatus === 'pending' || txStatus === 'authorize') {
    return {
      paymentState: 'pending',
      normalizedStatus: txStatus,
      shouldFulfill: false,
      reason: 'Pembayaran masih menunggu pelunasan (pending). Status Premium belum diaktifkan.',
    }
  }

  if (txStatus === 'refund' || txStatus === 'partial_refund') {
    return {
      paymentState: 'refunded',
      normalizedStatus: txStatus,
      shouldFulfill: false,
      reason:
        txStatus === 'partial_refund'
          ? 'Transaksi mengalami pengembalian dana sebagian (partial_refund).'
          : 'Dana transaksi telah dikembalikan (refund).',
    }
  }

  if (['deny', 'cancel', 'expire', 'failure', 'chargeback'].includes(txStatus)) {
    return {
      paymentState: 'failed',
      normalizedStatus: txStatus,
      shouldFulfill: false,
      reason: `Transaksi berstatus ${txStatus} (gagal/dibatalkan/kedaluwarsa). Paket tidak diaktifkan.`,
    }
  }

  return {
    paymentState: 'pending',
    normalizedStatus: txStatus,
    shouldFulfill: false,
    reason: `Status transaksi (${txStatus}) belum memenuhi syarat aktivasi.`,
  }
}

function formatPaymentMethodLabel(paymentType, fallbackChannel = 'Midtrans Sandbox') {
  const clean = String(paymentType || '').trim().toLowerCase()
  if (!clean) return fallbackChannel
  const map = {
    qris: 'Midtrans Sandbox (QRIS)',
    gopay: 'Midtrans Sandbox (GoPay)',
    shopeepay: 'Midtrans Sandbox (ShopeePay)',
    bank_transfer: 'Midtrans Sandbox (Virtual Account)',
    echannel: 'Midtrans Sandbox (Mandiri Bill)',
    permata: 'Midtrans Sandbox (Permata VA)',
    credit_card: 'Midtrans Sandbox (Kartu Kredit/Debit)',
    cstore: 'Midtrans Sandbox (Gerai Retail)',
  }
  return map[clean] || `Midtrans Sandbox (${paymentType})`
}

function mapTransactionRow(row) {
  if (!row) return null
  return {
    id: Number(row.id),
    orderId: row.order_id,
    userId: Number(row.user_id),
    userEmail: normalizeEmail(row.user_email),
    userName: row.user_name,
    itemId: row.item_id,
    itemType: row.item_type,
    itemName: row.item_name,
    grossAmount: Number(row.gross_amount) || 0,
    bonusTickets: Number(row.bonus_tickets) || 0,
    bonusXp: Number(row.bonus_xp) || 0,
    durationDays: Number(row.duration_days) || 0,
    requestedChannel: row.requested_channel,
    provider: row.provider,
    snapToken: row.snap_token,
    redirectUrl: row.redirect_url,
    transactionStatus: row.transaction_status,
    fraudStatus: row.fraud_status,
    paymentType: row.payment_type,
    paymentMethodLabel: row.payment_method_label,
    midtransTransactionId: row.midtrans_transaction_id,
    statusCode: row.status_code,
    fulfilled: Boolean(row.fulfilled),
    fulfilledAt: row.fulfilled_at || null,
    fulfilledSource: row.fulfilled_source || null,
    webhookDeliveryCount: Number(row.webhook_delivery_count) || 0,
    fulfillmentSummary: safeParseJson(row.fulfillment_summary_json, null),
    statusHistory: safeParseJson(row.status_history_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function sanitizeTransactionForClient(tx) {
  if (!tx) return null
  return {
    orderId: tx.orderId,
    itemId: tx.itemId,
    itemType: tx.itemType,
    itemName: tx.itemName,
    grossAmount: tx.grossAmount,
    bonusTickets: tx.bonusTickets,
    bonusXp: tx.bonusXp,
    provider: tx.provider,
    transactionStatus: tx.transactionStatus,
    paymentType: tx.paymentType || null,
    paymentMethodLabel: tx.paymentMethodLabel || null,
    fulfilled: Boolean(tx.fulfilled),
    fulfilledAt: tx.fulfilledAt || null,
    createdAt: tx.createdAt,
    updatedAt: tx.updatedAt,
  }
}

export async function createPaymentTransactionInMysql(txData) {
  const db = getDbPool()
  const statusHistory = [
    {
      at: new Date().toISOString(),
      status: 'pending',
      source: txData.provider === 'dev_simulator' ? 'dev_simulator_create' : 'snap_create',
      note: txData.initialNote || 'Transaksi dibuat dan menunggu pembayaran.',
    },
  ]

  await db.query(
    `INSERT INTO \`payment_transactions\` (
      \`order_id\`, \`user_id\`, \`user_email\`, \`user_name\`, \`item_id\`, \`item_type\`,
      \`item_name\`, \`gross_amount\`, \`bonus_tickets\`, \`bonus_xp\`, \`duration_days\`,
      \`requested_channel\`, \`provider\`, \`snap_token\`, \`redirect_url\`,
      \`transaction_status\`, \`payment_type\`, \`fulfilled\`, \`status_history_json\`
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, 0, ?)`,
    [
      txData.orderId,
      Number(txData.userId),
      normalizeEmail(txData.userEmail),
      txData.userName || null,
      txData.itemId,
      txData.itemType,
      txData.itemName,
      Number(txData.grossAmount),
      Number(txData.bonusTickets) || 0,
      Number(txData.bonusXp) || 0,
      Number(txData.durationDays) || 0,
      txData.requestedChannel || null,
      txData.provider,
      txData.snapToken || null,
      txData.redirectUrl || null,
      txData.paymentType || null,
      JSON.stringify(statusHistory),
    ]
  )

  return getTransactionByOrderId(txData.orderId)
}

export async function getTransactionByOrderId(orderId) {
  const cleanId = String(orderId || '').trim()
  if (!cleanId) return null
  const db = getDbPool()
  const [rows] = await db.query(
    'SELECT * FROM `payment_transactions` WHERE `order_id` = ? LIMIT 1',
    [cleanId]
  )
  return rows.length > 0 ? mapTransactionRow(rows[0]) : null
}

export async function listUserTransactions(email, limit = 30) {
  const normalized = normalizeEmail(email)
  if (!normalized) return []
  const db = getDbPool()
  const [rows] = await db.query(
    'SELECT * FROM `payment_transactions` WHERE `user_email` = ? ORDER BY `created_at` DESC, `id` DESC LIMIT ?',
    [normalized, Number(limit) || 30]
  )
  return rows.map((r) => sanitizeTransactionForClient(mapTransactionRow(r)))
}

/**
 * Memenuhi (fulfill) transaksi lunas di MySQL menggunakan row-level lock (`SELECT ... FOR UPDATE`)
 * sehingga notifikasi webhook berulang maupun pemanggilan paralel dijamin 100% idempoten.
 */
export async function fulfillVerifiedTransaction(orderId, verificationMeta = {}) {
  const cleanOrderId = String(orderId || '').trim()
  if (!cleanOrderId) {
    return { success: false, code: 'MISSING_ORDER_ID', message: 'Order ID tidak valid.' }
  }

  const db = getDbPool()
  // Pastikan streak harian pengguna tercatat sebelum membuka transaksi pemenuhan
  const existingTx = await getTransactionByOrderId(cleanOrderId)
  if (!existingTx) {
    return { success: false, code: 'TRANSACTION_NOT_FOUND', message: 'Transaksi tidak ditemukan.' }
  }

  await recordDailyLoginStreak(existingTx.userEmail).catch((streakErr) => {
    console.warn('[Midtrans Fulfill] Non-fatal streak update warning:', streakErr?.message || streakErr)
  })

  const conn = await db.getConnection()
  let alreadyFulfilled = false
  let summary = null
  let finalTx = null

  try {
    await conn.beginTransaction()

    const [txRows] = await conn.query(
      'SELECT * FROM `payment_transactions` WHERE `order_id` = ? FOR UPDATE',
      [cleanOrderId]
    )
    if (txRows.length === 0) {
      await conn.rollback()
      return { success: false, code: 'TRANSACTION_NOT_FOUND', message: 'Transaksi tidak ditemukan.' }
    }

    const tx = mapTransactionRow(txRows[0])
    const now = new Date()
    const nowDt = toWitaMysqlDatetime(now)

    if (tx.fulfilled) {
      alreadyFulfilled = true
      const healedStatus =
        tx.transactionStatus === 'pending' || !tx.transactionStatus
          ? verificationMeta.rawStatus || 'settlement'
          : tx.transactionStatus
      await conn.query(
        `UPDATE \`payment_transactions\`
         SET \`transaction_status\` = ?,
             \`webhook_delivery_count\` = \`webhook_delivery_count\` + 1,
             \`last_duplicate_notification_at\` = ?
         WHERE \`order_id\` = ?`,
        [healedStatus, nowDt, cleanOrderId]
      )
      await conn.commit()
      summary = tx.fulfillmentSummary
      finalTx = { ...tx, transactionStatus: healedStatus }
    } else {
      const [stRows] = await conn.query(
        'SELECT * FROM `user_stats` WHERE `user_id` = ? FOR UPDATE',
        [tx.userId]
      )
      const stRow = stRows[0] || null
      if (!stRow) {
        await conn.query(
          'INSERT INTO `user_stats` (`user_id`, `xp`, `tickets`, `streak`, `active_theme`) VALUES (?, 0, 1, 1, ?)',
          [tx.userId, 'blue']
        )
      }

      const [lockedStRows] = await conn.query(
        'SELECT * FROM `user_stats` WHERE `user_id` = ? FOR UPDATE',
        [tx.userId]
      )
      const currentSt = lockedStRows[0]
      const currentPremium = extractEffectivePremiumFromStatsRow(currentSt)

      const addedTickets = Math.max(0, Number(tx.bonusTickets) || 0)
      const addedXp = Math.max(0, Number(tx.bonusXp) || 0)
      const nextTickets = (Number(currentSt.tickets) || 0) + addedTickets
      const nextXp = (Number(currentSt.xp) || 0) + addedXp
      const nextXpMonth = (Number(currentSt.xp_month) || 0) + addedXp
      const nextActMonth = (Number(currentSt.activity_month) || 0) + 1

      const paymentMethodLabel =
        verificationMeta.paymentMethodLabel ||
        formatPaymentMethodLabel(
          verificationMeta.paymentType,
          tx.requestedChannel || 'Midtrans Sandbox'
        )
      const activatedDateLabel = now.toLocaleDateString('id-ID', { timeZone: STREAK_TIMEZONE })

      if (tx.itemType === 'plan') {
        const durationMs = Math.max(1, Number(tx.durationDays) || 30) * 86400000
        const existingExpMs =
          currentPremium.isPremium && currentPremium.premiumExpiresAt
            ? Date.parse(currentPremium.premiumExpiresAt)
            : NaN
        const baseTimeMs =
          !Number.isNaN(existingExpMs) && existingExpMs > now.getTime()
            ? existingExpMs
            : now.getTime()
        const expiresAtDt = toWitaMysqlDatetime(new Date(baseTimeMs + durationMs))

        await conn.query(
          `UPDATE \`user_stats\`
           SET \`tickets\` = ?,
               \`xp\` = ?,
               \`xp_month\` = ?,
               \`activity_month\` = ?,
               \`is_premium\` = 1,
               \`premium_plan\` = ?,
               \`premium_activated_label\` = ?,
               \`premium_activated_at\` = ?,
               \`premium_expires_at\` = ?,
               \`premium_payment_method\` = ?,
               \`premium_invoice\` = ?,
               \`premium_payer_info\` = ?,
               \`last_premium_bonus_tickets\` = ?,
               \`last_premium_bonus_xp\` = ?
           WHERE \`user_id\` = ?`,
          [
            nextTickets,
            nextXp,
            nextXpMonth,
            nextActMonth,
            tx.itemId,
            activatedDateLabel,
            nowDt,
            expiresAtDt,
            paymentMethodLabel,
            cleanOrderId,
            verificationMeta.payerInfo || tx.userEmail,
            addedTickets,
            addedXp,
            tx.userId,
          ]
        )
      } else {
        await conn.query(
          `UPDATE \`user_stats\`
           SET \`tickets\` = ?,
               \`xp\` = ?,
               \`xp_month\` = ?,
               \`activity_month\` = ?
           WHERE \`user_id\` = ?`,
          [nextTickets, nextXp, nextXpMonth, nextActMonth, tx.userId]
        )
      }

      // Tambahkan entri riwayat pembayaran/aktivasi ke user_history_items
      const histDateLabel = now.toLocaleDateString('id-ID', {
        timeZone: STREAK_TIMEZONE,
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
      const histDayName = now.toLocaleDateString('id-ID', {
        timeZone: STREAK_TIMEZONE,
        weekday: 'long',
      })
      const histTitle =
        tx.itemType === 'plan' ? `Aktivasi ${tx.itemName}` : `Pembelian ${tx.itemName}`
      const histSubtitle =
        tx.itemType === 'plan'
          ? `Metode: ${paymentMethodLabel} (${cleanOrderId}) | Bonus +${addedTickets} Tiket Blind Box & +${addedXp} XP`
          : `Metode: ${paymentMethodLabel} (${cleanOrderId}) | +${addedTickets} Tiket Blind Box & +${addedXp} XP`

      await conn.query(
        `INSERT INTO \`user_history_items\` (
          \`user_id\`, \`history_uid\`, \`date_label\`, \`day_name\`, \`item_type\`,
          \`title\`, \`subtitle\`, \`badge_text\`, \`badge_class\`, \`has_action\`,
          \`group_order\`, \`item_order\`
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'bg-purple-100 text-purple-700', 0, 0, 0)
        ON DUPLICATE KEY UPDATE \`title\` = VALUES(\`title\`)`,
        [
          tx.userId,
          `hi_tx_${cleanOrderId}`,
          histDateLabel,
          histDayName,
          tx.itemType === 'plan' ? 'badge' : 'ticket',
          histTitle,
          histSubtitle,
          `+${addedTickets} Tiket`,
        ]
      )

      summary = {
        success: true,
        planId: tx.itemId,
        packId: tx.itemId,
        itemType: tx.itemType,
        planName: tx.itemName,
        bonusTickets: addedTickets,
        bonusXp: addedXp,
        totalTickets: nextTickets,
        totalXp: nextXp,
        paymentMethod: paymentMethodLabel,
        invoiceId: cleanOrderId,
        payerInfo: verificationMeta.payerInfo || tx.userEmail,
        verifiedBy: verificationMeta.source || 'midtrans_sandbox',
      }

      const nextHistory = [
        ...tx.statusHistory,
        {
          at: now.toISOString(),
          status: verificationMeta.rawStatus || 'settlement',
          source: verificationMeta.source || 'midtrans_sandbox',
          note: 'Fulfilled once in MySQL (idempotent)',
        },
      ]

      await conn.query(
        `UPDATE \`payment_transactions\`
         SET \`transaction_status\` = ?,
             \`fraud_status\` = ?,
             \`payment_type\` = ?,
             \`payment_method_label\` = ?,
             \`midtrans_transaction_id\` = COALESCE(?, \`midtrans_transaction_id\`),
             \`status_code\` = ?,
             \`fulfilled\` = 1,
             \`fulfilled_at\` = ?,
             \`fulfilled_source\` = ?,
             \`webhook_delivery_count\` = \`webhook_delivery_count\` + 1,
             \`fulfillment_summary_json\` = ?,
             \`status_history_json\` = ?
         WHERE \`order_id\` = ?`,
        [
          verificationMeta.rawStatus || 'settlement',
          verificationMeta.fraudStatus || 'accept',
          verificationMeta.paymentType || tx.paymentType || 'midtrans',
          paymentMethodLabel,
          verificationMeta.midtransTransactionId || null,
          String(verificationMeta.statusCode || '200'),
          nowDt,
          verificationMeta.source || 'midtrans_sandbox',
          JSON.stringify(summary),
          JSON.stringify(nextHistory),
          cleanOrderId,
        ]
      )

      await conn.commit()
      finalTx = await getTransactionByOrderId(cleanOrderId)
    }
  } catch (err) {
    await conn.rollback()
    throw err
  } finally {
    conn.release()
  }

  const accData = await getAccountDataFromMysql(existingTx.userEmail)
  const stats = accData?.data?.stats || null
  const history = accData?.data?.history || null

  return {
    success: true,
    paymentState: 'paid',
    alreadyFulfilled,
    orderId: cleanOrderId,
    transaction: sanitizeTransactionForClient(finalTx),
    checkoutResult: summary || {
      success: true,
      planId: existingTx.itemId,
      packId: existingTx.itemId,
      itemType: existingTx.itemType,
      planName: existingTx.itemName,
      bonusTickets: existingTx.bonusTickets,
      bonusXp: existingTx.bonusXp,
      totalTickets: stats?.tickets ?? 0,
      totalXp: stats?.xp ?? 0,
      paymentMethod: finalTx?.paymentMethodLabel || 'Midtrans Sandbox',
      invoiceId: cleanOrderId,
      payerInfo: existingTx.userEmail,
    },
    stats,
    history,
  }
}

export async function updateTransactionNonFulfilledStatus(orderId, statusUpdate = {}) {
  const cleanOrderId = String(orderId || '').trim()
  const existing = await getTransactionByOrderId(cleanOrderId)
  if (!existing) return null

  const normalizedNext = String(statusUpdate.normalizedStatus || existing.transactionStatus || 'pending')
    .trim()
    .toLowerCase()
  const isRefundStatus = normalizedNext === 'refund' || normalizedNext === 'partial_refund'

  // Transaksi yang sudah lunas tidak boleh diturunkan kembali ke pending/expire/cancel,
  // kecuali pembaruan resmi refund / partial_refund dari Midtrans.
  if (existing.fulfilled && !isRefundStatus) {
    return existing
  }

  const nextHistory = [
    ...existing.statusHistory,
    {
      at: new Date().toISOString(),
      status: normalizedNext,
      source: statusUpdate.source || 'midtrans',
      note: statusUpdate.reason || null,
    },
  ]

  const db = getDbPool()
  const whereClause = isRefundStatus ? 'WHERE `order_id` = ?' : 'WHERE `order_id` = ? AND `fulfilled` = 0'
  await db.query(
    `UPDATE \`payment_transactions\`
     SET \`transaction_status\` = ?,
         \`fraud_status\` = COALESCE(?, \`fraud_status\`),
         \`payment_type\` = COALESCE(?, \`payment_type\`),
         \`midtrans_transaction_id\` = COALESCE(?, \`midtrans_transaction_id\`),
         \`status_code\` = COALESCE(?, \`status_code\`),
         \`status_history_json\` = ?
     ${whereClause}`,
    [
      normalizedNext,
      statusUpdate.fraudStatus ?? null,
      statusUpdate.paymentType ?? null,
      statusUpdate.midtransTransactionId ?? null,
      statusUpdate.statusCode ? String(statusUpdate.statusCode) : null,
      JSON.stringify(nextHistory),
      cleanOrderId,
    ]
  )

  return getTransactionByOrderId(cleanOrderId)
}

export async function queryMidtransTransactionStatus(orderId, customFetch = fetch) {
  const cfg = getMidtransConfig()
  if (!cfg.hasValidKeys) {
    return {
      ok: false,
      code: 'MIDTRANS_KEYS_MISSING',
      message: 'MIDTRANS_SERVER_KEY belum dikonfigurasi pada server/.env.',
    }
  }

  const authHeader = Buffer.from(`${cfg.serverKey}:`).toString('base64')
  const url = `${cfg.coreStatusBaseUrl}/${encodeURIComponent(orderId)}/status`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)

  try {
    const resp = await customFetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Basic ${authHeader}`,
      },
      signal: controller.signal,
    })

    const text = await resp.text()
    let data = null
    try {
      data = text ? JSON.parse(text) : {}
    } catch (_) {
      data = { raw: text }
    }

    if (resp.status === 401 || resp.status === 403) {
      return {
        ok: false,
        httpStatus: resp.status,
        code: 'MIDTRANS_STATUS_API_UNREACHABLE',
        message:
          'Endpoint verifikasi status Midtrans Core API tidak dapat diakses dari jaringan saat ini. Menunggu notifikasi webhook resmi Midtrans.',
        data,
      }
    }

    return {
      ok: true,
      httpStatus: resp.status,
      data,
    }
  } catch (err) {
    return {
      ok: false,
      code: err?.name === 'AbortError' ? 'MIDTRANS_TIMEOUT' : 'MIDTRANS_NETWORK_ERROR',
      message: `Gagal menghubungi Midtrans Sandbox Status API: ${err.message}`,
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Merekonsiliasi transaksi Midtrans milik pengguna yang masih berstatus `pending` di MySQL
 * terhadap Midtrans Status API (menggunakan Server Key backend, idempotent, & tervalidasi).
 */
export async function reconcilePendingTransactionsForUser(
  email,
  { maxToCheck = 8, customFetch = fetch } = {}
) {
  const normalized = normalizeEmail(email)
  if (!normalized) return { checked: 0, updated: 0, fulfilled: 0 }

  const cfg = getMidtransConfig()
  if (!cfg.hasValidKeys) {
    return { checked: 0, updated: 0, fulfilled: 0 }
  }

  const db = getDbPool()
  const [pendingRows] = await db.query(
    `SELECT * FROM \`payment_transactions\`
     WHERE \`user_email\` = ?
       AND \`fulfilled\` = 0
       AND \`transaction_status\` IN ('pending', 'authorize', 'challenge')
       AND \`provider\` <> 'dev_simulator'
     ORDER BY \`created_at\` DESC, \`id\` DESC
     LIMIT ?`,
    [normalized, Math.max(1, Math.min(20, Number(maxToCheck) || 8))]
  )

  let checked = 0
  let updated = 0
  let fulfilledCount = 0

  for (const row of pendingRows) {
    const tx = mapTransactionRow(row)
    if (!tx || tx.fulfilled) continue
    checked += 1

    const statusResp = await queryMidtransTransactionStatus(tx.orderId, customFetch)
    if (!statusResp.ok || !statusResp.data) {
      console.warn(
        '[Midtrans Reconcile] Gagal query status Midtrans:',
        JSON.stringify({
          orderId: tx.orderId,
          code: statusResp.code || 'UNKNOWN',
          httpStatus: statusResp.httpStatus || null,
        })
      )
      continue
    }

    const mData = statusResp.data
    if (String(mData.status_code || '') === '404' || !mData.order_id) {
      continue
    }
    if (String(mData.order_id) !== tx.orderId) {
      console.warn(
        '[Midtrans Reconcile] Order ID mismatch:',
        JSON.stringify({ expectedOrderId: tx.orderId, returnedOrderId: String(mData.order_id) })
      )
      continue
    }
    const returnedAmount = Math.round(Number(mData.gross_amount))
    if (!Number.isFinite(returnedAmount) || returnedAmount !== tx.grossAmount) {
      console.warn(
        '[Midtrans Reconcile] Gross amount mismatch:',
        JSON.stringify({
          orderId: tx.orderId,
          expectedAmount: tx.grossAmount,
          returnedAmount: mData.gross_amount,
        })
      )
      continue
    }

    const verdict = classifyMidtransStatus(mData)
    if (verdict.shouldFulfill) {
      const fulfilled = await fulfillVerifiedTransaction(tx.orderId, {
        source: 'midtrans_auto_reconcile',
        rawStatus: mData.transaction_status,
        fraudStatus: mData.fraud_status,
        paymentType: mData.payment_type,
        midtransTransactionId: mData.transaction_id,
        statusCode: mData.status_code,
      })
      if (fulfilled?.success) {
        updated += 1
        if (!fulfilled.alreadyFulfilled) fulfilledCount += 1
        console.info(
          '[Midtrans Reconcile] Transaksi tersinkronisasi:',
          JSON.stringify({
            orderId: tx.orderId,
            status: mData.transaction_status,
            alreadyFulfilled: Boolean(fulfilled.alreadyFulfilled),
          })
        )
      }
    } else if (verdict.normalizedStatus && verdict.normalizedStatus !== tx.transactionStatus) {
      await updateTransactionNonFulfilledStatus(tx.orderId, {
        normalizedStatus: verdict.normalizedStatus,
        fraudStatus: mData.fraud_status || null,
        paymentType: mData.payment_type || null,
        midtransTransactionId: mData.transaction_id || null,
        statusCode: mData.status_code || null,
        source: 'midtrans_auto_reconcile',
        reason: verdict.reason,
      })
      updated += 1
      console.info(
        '[Midtrans Reconcile] Status non-paid diperbarui:',
        JSON.stringify({
          orderId: tx.orderId,
          previousStatus: tx.transactionStatus,
          nextStatus: verdict.normalizedStatus,
        })
      )
    }
  }

  return { checked, updated, fulfilled: fulfilledCount }
}

/**
 * Reset status Premium di MySQL KHUSUS mode development/testing.
 * Tidak pernah menghapus baris payment_transactions maupun mengurangi XP, tiket, streak, atau koleksi.
 */
export async function resetPremiumStatusForDevTesting(email) {
  if (!isDevResetAllowed()) {
    return {
      success: false,
      httpStatus: 403,
      code: 'DEV_RESET_FORBIDDEN',
      message:
        'Fitur reset status Premium dinonaktifkan pada mode produksi dan tidak dapat digunakan oleh pengguna biasa.',
    }
  }

  const normalized = normalizeEmail(email)
  if (!normalized) {
    return {
      success: false,
      httpStatus: 400,
      code: 'INVALID_USER',
      message: 'Akun pengguna tidak valid.',
    }
  }

  const db = getDbPool()
  const [uRows] = await db.query('SELECT `id` FROM `users` WHERE `email` = ? LIMIT 1', [normalized])
  if (uRows.length === 0) {
    return {
      success: false,
      httpStatus: 404,
      code: 'USER_NOT_FOUND',
      message: 'Akun pengguna tidak ditemukan.',
    }
  }
  const userId = Number(uRows[0].id)

  const [stRows] = await db.query('SELECT * FROM `user_stats` WHERE `user_id` = ? LIMIT 1', [
    userId,
  ])
  const prevRow = stRows[0] || {}
  const nowDt = toWitaMysqlDatetime(new Date())

  await db.query(
    `UPDATE \`user_stats\`
     SET \`is_premium\` = 0,
         \`premium_plan\` = 'free',
         \`premium_activated_label\` = NULL,
         \`premium_activated_at\` = NULL,
         \`premium_expires_at\` = NULL,
         \`premium_payment_method\` = NULL,
         \`premium_invoice\` = NULL,
         \`premium_payer_info\` = NULL,
         \`last_premium_bonus_tickets\` = 0,
         \`last_dev_reset_at\` = ?,
         \`previous_invoice_before_reset\` = ?,
         \`previous_plan_before_reset\` = ?
     WHERE \`user_id\` = ?`,
    [nowDt, prevRow.premium_invoice || null, prevRow.premium_plan || 'free', userId]
  )

  const accData = await getAccountDataFromMysql(normalized)
  return {
    success: true,
    httpStatus: 200,
    stats: accData?.data?.stats || null,
    serverPremium: accData?.premiumInfo || { isPremium: false, premiumPlan: 'free' },
    message:
      'Status Premium direset ke Paket Gratis di MySQL (Mode Development/Testing). Riwayat transaksi, XP, tiket, streak, dan koleksi tetap tersimpan utuh.',
  }
}
