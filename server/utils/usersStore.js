import bcrypt from 'bcryptjs'
import getDbPool from '../config/database.js'

export const DEMO_EMAIL = 'diva.novaliza@equest.edu'

export const DEFAULT_AVATAR_ID = 'scholar_blue'
export const ALLOWED_AVATAR_IDS = [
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

export function normalizeAvatarId(raw) {
  if (typeof raw === 'string' && ALLOWED_AVATAR_IDS.includes(raw)) {
    return raw
  }
  if (typeof raw === 'string' && LEGACY_AVATAR_MAP[raw]) {
    return LEGACY_AVATAR_MAP[raw]
  }
  return DEFAULT_AVATAR_ID
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase()
}

export function deterministicIdFromEmail(email) {
  const normalized = normalizeEmail(email)
  let hash = 2166136261
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return 100000 + (Math.abs(hash) % 899999999)
}

function mapUserRow(row) {
  if (!row) return null
  return {
    id: Number(row.id),
    name: row.name,
    email: normalizeEmail(row.email),
    passwordHash: row.password_hash || null,
    avatar: normalizeAvatarId(row.avatar),
    provider: row.provider || 'email',
    googleSub: row.google_sub || null,
    picture: null,
    isDemo: Boolean(row.is_demo),
    isAutoIndexedFromProgress: Boolean(row.is_auto_indexed),
    createdAt: row.created_label || '2026',
    updatedAt: row.updated_at || null,
  }
}

/**
 * Menghapus field password_hash & kredensial internal sebelum dikirim ke klien.
 */
export function sanitizeUser(user) {
  if (!user) return null
  return {
    id: Number(user.id),
    name: user.name,
    email: normalizeEmail(user.email),
    avatar: normalizeAvatarId(user.avatar),
    provider: user.provider || 'email',
    picture: null,
    createdAt: user.createdAt || user.created_label || new Date().toLocaleDateString('id-ID'),
  }
}

/**
 * Memastikan akun demo tersedia di MySQL apabila database baru diinisialisasi dari kosong
 * (dikontrol oleh ENABLE_DEMO_ACCOUNT, default aktif untuk kebutuhan demo/pengujian).
 */
export async function ensureDemoUserInDb() {
  const enableDemo = (process.env.ENABLE_DEMO_ACCOUNT || 'true').trim().toLowerCase() !== 'false'
  if (!enableDemo) return false

  const db = getDbPool()
  const [rows] = await db.query('SELECT id, password_hash FROM `users` WHERE email = ? LIMIT 1', [
    DEMO_EMAIL,
  ])

  if (rows.length > 0 && rows[0].password_hash) {
    return false
  }

  const passwordHash = await bcrypt.hash('password123', 10)
  await db.query(
    `INSERT INTO \`users\`
      (\`id\`, \`name\`, \`email\`, \`password_hash\`, \`avatar\`, \`provider\`, \`is_demo\`, \`is_auto_indexed\`, \`created_label\`)
     VALUES (1, 'Diva Novaliza (Demo)', ?, ?, 'explorer_mint', 'email', 1, 0, '01/10/2026')
     ON DUPLICATE KEY UPDATE
      \`password_hash\` = COALESCE(\`password_hash\`, VALUES(\`password_hash\`)),
      \`is_demo\` = 1`,
    [DEMO_EMAIL, passwordHash]
  )

  const [demoRows] = await db.query('SELECT id FROM `users` WHERE email = ? LIMIT 1', [DEMO_EMAIL])
  const demoId = Number(demoRows[0].id)

  await db.query(
    `INSERT IGNORE INTO \`user_stats\`
      (\`user_id\`, \`xp\`, \`tickets\`, \`streak\`, \`previous_streak\`, \`soal_selesai\`, \`completed_latihan\`, \`opened_boxes\`, \`active_theme\`)
     VALUES (?, 320, 10, 18, 17, 45, 2, 3, 'blue')`,
    [demoId]
  )
  await db.query(
    'INSERT IGNORE INTO `user_unlocked_themes` (`user_id`, `theme_id`) VALUES (?, ?)',
    [demoId, 'blue']
  )

  return true
}

export async function findUserByEmail(email) {
  const normalized = normalizeEmail(email)
  if (!normalized) return null
  const db = getDbPool()
  const [rows] = await db.query('SELECT * FROM `users` WHERE `email` = ? LIMIT 1', [normalized])
  return rows.length > 0 ? mapUserRow(rows[0]) : null
}

export async function findUserById(id) {
  const raw = String(id || '').trim()
  if (!raw || !/^\d+$/.test(raw)) return null
  const db = getDbPool()
  const [rows] = await db.query('SELECT * FROM `users` WHERE `id` = ? LIMIT 1', [Number(raw)])
  return rows.length > 0 ? mapUserRow(rows[0]) : null
}

export async function isNameTakenByOther(name, excludeEmail = '') {
  const targetName = String(name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
  const excluded = normalizeEmail(excludeEmail)
  if (!targetName) return false

  const db = getDbPool()
  const [rows] = await db.query('SELECT `name`, `email` FROM `users` WHERE `email` <> ?', [
    excluded,
  ])
  return rows.some(
    (r) =>
      String(r.name || '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase() === targetName
  )
}

export async function upsertUser(userRecord) {
  const normalized = normalizeEmail(userRecord?.email)
  if (!normalized) {
    throw new Error('Email pengguna wajib diisi.')
  }

  const db = getDbPool()
  const existing = await findUserByEmail(normalized)

  const name = String(userRecord.name ?? existing?.name ?? normalized.split('@')[0])
    .trim()
    .slice(0, 100)
  const passwordHash =
    userRecord.passwordHash !== undefined
      ? userRecord.passwordHash
      : existing?.passwordHash || null
  const avatar = normalizeAvatarId(userRecord.avatar ?? existing?.avatar ?? DEFAULT_AVATAR_ID)
  const provider =
    (userRecord.provider ?? existing?.provider) === 'google' ? 'google' : 'email'
  const googleSub =
    userRecord.googleSub !== undefined ? userRecord.googleSub : existing?.googleSub || null
  const isDemo = Boolean(userRecord.isDemo ?? existing?.isDemo ?? normalized === DEMO_EMAIL) ? 1 : 0
  const isAutoIndexed =
    Boolean(userRecord.isAutoIndexedFromProgress ?? false) && !passwordHash ? 1 : 0
  const createdLabel =
    existing?.createdAt ||
    userRecord.createdAt ||
    new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Makassar' })

  if (existing) {
    await db.query(
      `UPDATE \`users\`
       SET \`name\` = ?,
           \`password_hash\` = ?,
           \`avatar\` = ?,
           \`provider\` = ?,
           \`google_sub\` = ?,
           \`picture\` = NULL,
           \`is_demo\` = ?,
           \`is_auto_indexed\` = ?
       WHERE \`id\` = ?`,
      [name, passwordHash, avatar, provider, googleSub, isDemo, isAutoIndexed, existing.id]
    )
  } else {
    const explicitId = Number(userRecord.id) > 0 ? Math.floor(Number(userRecord.id)) : null
    if (explicitId) {
      await db.query(
        `INSERT INTO \`users\`
          (\`id\`, \`name\`, \`email\`, \`password_hash\`, \`avatar\`, \`provider\`, \`google_sub\`, \`picture\`, \`is_demo\`, \`is_auto_indexed\`, \`created_label\`)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
        [
          explicitId,
          name,
          normalized,
          passwordHash,
          avatar,
          provider,
          googleSub,
          isDemo,
          isAutoIndexed,
          String(createdLabel).slice(0, 40),
        ]
      )
    } else {
      await db.query(
        `INSERT INTO \`users\`
          (\`name\`, \`email\`, \`password_hash\`, \`avatar\`, \`provider\`, \`google_sub\`, \`picture\`, \`is_demo\`, \`is_auto_indexed\`, \`created_label\`)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
        [
          name,
          normalized,
          passwordHash,
          avatar,
          provider,
          googleSub,
          isDemo,
          isAutoIndexed,
          String(createdLabel).slice(0, 40),
        ]
      )
    }
  }

  const saved = await findUserByEmail(normalized)
  if (saved) {
    await db.query(
      `INSERT IGNORE INTO \`user_stats\` (\`user_id\`, \`xp\`, \`tickets\`, \`streak\`, \`active_theme\`)
       VALUES (?, 0, 1, 1, 'blue')`,
      [saved.id]
    )
    await db.query(
      'INSERT IGNORE INTO `user_unlocked_themes` (`user_id`, `theme_id`) VALUES (?, ?)',
      [saved.id, 'blue']
    )
  }
  return saved
}

export async function deleteUserByEmail(email) {
  const normalized = normalizeEmail(email)
  if (!normalized) return false
  const db = getDbPool()
  await db.query(
    'DELETE pt FROM `payment_transactions` pt INNER JOIN `users` u ON u.id = pt.user_id WHERE u.email = ?',
    [normalized]
  )
  const [res] = await db.query('DELETE FROM `users` WHERE `email` = ?', [normalized])
  return res.affectedRows > 0
}
