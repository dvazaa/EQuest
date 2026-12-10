import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import mysql from 'mysql2/promise'
import dotenv from 'dotenv'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const SERVER_ENV_PATH = path.join(__dirname, '..', '.env')
const SCHEMA_SQL_PATH = path.join(__dirname, '..', 'database', 'schema.sql')

dotenv.config({ path: SERVER_ENV_PATH, override: false })

let pool = null
let schemaInitPromise = null

export function isRailwayEnvironment() {
  return Boolean(
    process.env.RAILWAY_ENVIRONMENT ||
      process.env.RAILWAY_ENVIRONMENT_NAME ||
      process.env.RAILWAY_PROJECT_ID ||
      process.env.RAILWAY_SERVICE_ID
  )
}

function cleanEnvValue(raw) {
  if (raw === undefined || raw === null) return ''
  const trimmed = String(raw).trim()
  // Abaikan referensi template Railway yang gagal ter-resolve (mis. "${{MySQL...}}")
  if (!trimmed || trimmed.startsWith('${{')) return ''
  return trimmed
}

function firstNonEmpty(...candidates) {
  for (const candidate of candidates) {
    const cleaned = cleanEnvValue(candidate)
    if (cleaned) return cleaned
  }
  return ''
}

function parseMysqlUrlFromEnv() {
  const rawUrl = firstNonEmpty(
    process.env.MYSQL_URL,
    process.env.DATABASE_URL,
    process.env.MYSQL_PUBLIC_URL
  )
  if (!rawUrl || !/^mysql:\/\//i.test(rawUrl)) return null
  try {
    const parsed = new URL(rawUrl)
    return {
      host: parsed.hostname || '',
      port: parsed.port ? Number(parsed.port) : 3306,
      user: parsed.username ? decodeURIComponent(parsed.username) : '',
      password: parsed.password ? decodeURIComponent(parsed.password) : '',
      database: parsed.pathname ? decodeURIComponent(parsed.pathname.replace(/^\/+/, '')) : '',
    }
  } catch (_) {
    return null
  }
}

export function getDbConnectionConfig() {
  const onRailway = isRailwayEnvironment()
  const urlCfg = parseMysqlUrlFromEnv()

  const host = firstNonEmpty(
    process.env.DB_HOST,
    process.env.MYSQLHOST,
    process.env.MYSQL_HOST,
    urlCfg?.host,
    onRailway ? '' : 'localhost'
  )

  const portRaw = firstNonEmpty(
    process.env.DB_PORT,
    process.env.MYSQLPORT,
    process.env.MYSQL_PORT,
    urlCfg?.port ? String(urlCfg.port) : ''
  )
  const port = Number(portRaw) || 3306

  const user = firstNonEmpty(
    process.env.DB_USER,
    process.env.MYSQLUSER,
    process.env.MYSQL_USER,
    urlCfg?.user,
    onRailway ? '' : 'root'
  )

  let password = ''
  const rawDbPass = process.env.DB_PASSWORD
  if (rawDbPass !== undefined && rawDbPass !== null && !String(rawDbPass).trim().startsWith('${{')) {
    if (String(rawDbPass) !== '') {
      password = String(rawDbPass)
    } else if (onRailway) {
      password =
        cleanEnvValue(process.env.MYSQLPASSWORD) ||
        cleanEnvValue(process.env.MYSQL_PASSWORD) ||
        cleanEnvValue(process.env.MYSQL_ROOT_PASSWORD) ||
        urlCfg?.password ||
        ''
    } else {
      // Kompatibel Laragon lokal (root dengan password kosong)
      password = ''
    }
  } else {
    password =
      cleanEnvValue(process.env.MYSQLPASSWORD) ||
      cleanEnvValue(process.env.MYSQL_PASSWORD) ||
      cleanEnvValue(process.env.MYSQL_ROOT_PASSWORD) ||
      urlCfg?.password ||
      ''
  }

  const database = firstNonEmpty(
    process.env.DB_NAME,
    process.env.MYSQLDATABASE,
    process.env.MYSQL_DATABASE,
    urlCfg?.database,
    onRailway ? '' : 'equest_db'
  )

  const connectTimeoutMs = Math.max(4000, Number(process.env.DB_CONNECT_TIMEOUT_MS) || 15000)

  return {
    host,
    port,
    user,
    password,
    database,
    connectTimeoutMs,
  }
}

/**
 * Mengembalikan informasi diagnostik koneksi MySQL yang AMAN untuk log
 * (tanpa pernah menyertakan password, URL kredensial, atau secret).
 */
export function getSafeConnectionDiagnostics(cfg = getDbConnectionConfig()) {
  return {
    environment: isRailwayEnvironment() ? 'railway' : process.env.NODE_ENV || 'development',
    host: cfg.host || '(kosong)',
    port: cfg.port || 3306,
    user: cfg.user || '(kosong)',
    database: cfg.database || '(kosong)',
    hasPassword: Boolean(cfg.password),
  }
}

function validateDbConfigOrThrow(cfg) {
  const missing = []
  if (!cfg.host) missing.push('DB_HOST (atau MYSQLHOST)')
  if (!cfg.user) missing.push('DB_USER (atau MYSQLUSER)')
  if (!cfg.database) missing.push('DB_NAME (atau MYSQLDATABASE)')

  if (missing.length > 0) {
    const err = new Error(
      `Konfigurasi MySQL belum lengkap: ${missing.join(', ')} kosong. Di Railway, pastikan DB_NAME=${'${{MySQL.MYSQLDATABASE}}'} dan nama service MySQL sesuai.`
    )
    err.code = 'DB_CONFIG_MISSING'
    throw err
  }

  if (!/^[a-zA-Z0-9_-]+$/.test(cfg.database)) {
    const err = new Error(`Nama database "${cfg.database}" mengandung karakter yang tidak valid.`)
    err.code = 'DB_NAME_INVALID'
    throw err
  }
}

export function getDbPool() {
  if (!pool) {
    const cfg = getDbConnectionConfig()
    validateDbConfigOrThrow(cfg)
    pool = mysql.createPool({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      charset: 'utf8mb4',
      timezone: '+08:00', // Konsisten dengan Asia/Makassar (WITA, UTC+8)
      dateStrings: true, // DATE dikembalikan sebagai 'YYYY-MM-DD' murni tanpa pergeseran UTC
      supportBigNumbers: true,
      bigNumberStrings: false,
      waitForConnections: true,
      connectionLimit: 12,
      queueLimit: 0,
      connectTimeout: cfg.connectTimeoutMs,
      enableKeepAlive: true,
      keepAliveInitialDelay: 0,
    })
  }
  return pool
}

/**
 * Mengambil hanya perintah DDL tabel non-destruktif (`CREATE TABLE IF NOT EXISTS ...`)
 * dari `server/database/schema.sql` tanpa menjalankan `CREATE DATABASE` atau mengganti database.
 */
function loadTableOnlySchemaSql() {
  const rawSql = fs.readFileSync(SCHEMA_SQL_PATH, 'utf-8')
  return rawSql
    .replace(/CREATE\s+DATABASE\s+IF\s+NOT\s+EXISTS[\s\S]*?;/gi, '')
    .replace(/USE\s+`[^`]+`\s*;/gi, '')
    .trim()
}

function isRetryableStartupError(err) {
  const nonRetryableCodes = new Set([
    'DB_CONFIG_MISSING',
    'DB_NAME_INVALID',
    'ER_PARSE_ERROR',
    'ER_ACCESS_DENIED_ERROR',
    'ER_DBACCESS_DENIED_ERROR',
    'ER_BAD_DB_ERROR',
  ])
  if (err?.code && nonRetryableCodes.has(err.code)) {
    return false
  }
  return true
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Memastikan koneksi ke database MySQL yang sudah tersedia (Railway maupun Laragon lokal)
 * serta memverifikasi ke-9 tabel menggunakan `CREATE TABLE IF NOT EXISTS` secara non-destruktif,
 * dilengkapi mekanisme retry saat startup untuk menunggu kesiapan jaringan privat Railway.
 */
export async function ensureDatabaseSchema() {
  if (schemaInitPromise) return schemaInitPromise

  schemaInitPromise = (async () => {
    const onRailway = isRailwayEnvironment()
    const maxAttempts = Math.max(
      1,
      Number(process.env.DB_CONNECT_MAX_RETRIES) || (onRailway ? 8 : 3)
    )
    const retryDelayMs = Math.max(
      500,
      Number(process.env.DB_CONNECT_RETRY_DELAY_MS) || (onRailway ? 3000 : 1500)
    )

    const tableDdlSql = loadTableOnlySchemaSql()
    let lastError = null

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const cfg = getDbConnectionConfig()
      validateDbConfigOrThrow(cfg)

      let bootstrapConn = null
      try {
        bootstrapConn = await mysql.createConnection({
          host: cfg.host,
          port: cfg.port,
          user: cfg.user,
          password: cfg.password,
          database: cfg.database,
          charset: 'utf8mb4',
          multipleStatements: true,
          connectTimeout: cfg.connectTimeoutMs,
        })

        if (tableDdlSql) {
          await bootstrapConn.query(tableDdlSql)
        }
        await bootstrapConn.end()
        bootstrapConn = null

        // Verifikasi koneksi pool aktif pada database yang sama
        const activePool = getDbPool()
        await activePool.query('SELECT 1')
        return true
      } catch (err) {
        lastError = err
        if (bootstrapConn) {
          await bootstrapConn.end().catch(() => {})
        }
        if (pool) {
          const stalePool = pool
          pool = null
          await stalePool.end().catch(() => {})
        }

        const diag = getSafeConnectionDiagnostics(cfg)
        const canRetry = attempt < maxAttempts && isRetryableStartupError(err)

        console.warn(
          `[MySQL Startup] Percobaan ${attempt}/${maxAttempts} gagal ` +
            `(code=${err?.code || 'UNKNOWN'}, errno=${err?.errno ?? '-'}, ` +
            `host=${diag.host}, port=${diag.port}, user=${diag.user}, db=${diag.database}, hasPassword=${diag.hasPassword}): ${err?.message || err}`
        )

        if (!canRetry) {
          break
        }
        await sleep(retryDelayMs)
      }
    }

    throw lastError || new Error('Gagal menghubungkan backend EQuest ke database MySQL.')
  })().catch((err) => {
    schemaInitPromise = null
    throw err
  })

  return schemaInitPromise
}

export async function testDbConnection() {
  const cfg = getDbConnectionConfig()
  const diag = getSafeConnectionDiagnostics(cfg)
  try {
    const db = getDbPool()
    const [verRows] = await db.query('SELECT VERSION() AS version')
    const [tblRows] = await db.query('SHOW TABLES')
    return {
      connected: true,
      engine: 'mysql',
      environment: diag.environment,
      host: diag.host,
      port: diag.port,
      database: cfg.database,
      version: verRows?.[0]?.version || '8.x',
      tablesCount: tblRows.length,
      primaryStorage: 'mysql',
      message: `Koneksi database MySQL ${cfg.database} aktif (${tblRows.length} tabel).`,
    }
  } catch (error) {
    const envHint = isRailwayEnvironment()
      ? 'Periksa Railway Variables (DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME=${{MySQL.MYSQLDATABASE}}) dan status service MySQL.'
      : 'Pastikan service MySQL / MariaDB lokal sudah aktif dan konfigurasi server/.env sudah sesuai.'
    return {
      connected: false,
      engine: 'mysql',
      environment: diag.environment,
      host: diag.host,
      port: diag.port,
      database: diag.database,
      errorCode: error?.code || 'UNKNOWN',
      primaryStorage: 'mysql',
      message: `Database MySQL belum tersambung [${error?.code || 'UNKNOWN'} pada ${diag.host}:${diag.port}/${diag.database}]: ${error.message}. ${envHint}`,
    }
  }
}

export async function closeDbPool() {
  if (pool) {
    const active = pool
    pool = null
    schemaInitPromise = null
    await active.end()
  }
}

export default getDbPool
