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

export function getDbConnectionConfig() {
  return {
    host: (process.env.DB_HOST || 'localhost').trim(),
    port: Number(process.env.DB_PORT) || 3306,
    user: (process.env.DB_USER || 'root').trim(),
    password: process.env.DB_PASSWORD || '',
    database: (process.env.DB_NAME || 'equest_db').trim(),
  }
}

export function getDbPool() {
  if (!pool) {
    const cfg = getDbConnectionConfig()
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
      connectTimeout: 4000,
      enableKeepAlive: true,
      keepAliveInitialDelay: 0,
    })
  }
  return pool
}

/**
 * Memastikan database `equest_db` dan seluruh 8 tabel skema utama sudah tersedia
 * menggunakan DDL resmi pada `server/database/schema.sql`.
 */
export async function ensureDatabaseSchema() {
  if (schemaInitPromise) return schemaInitPromise

  schemaInitPromise = (async () => {
    const cfg = getDbConnectionConfig()
    const safeDbName = cfg.database.replace(/[^a-zA-Z0-9_]/g, '')
    if (!safeDbName) {
      throw new Error('DB_NAME pada server/.env tidak valid.')
    }

    const bootstrapConn = await mysql.createConnection({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      charset: 'utf8mb4',
      multipleStatements: true,
      connectTimeout: 4000,
    })

    try {
      await bootstrapConn.query(
        `CREATE DATABASE IF NOT EXISTS \`${safeDbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
      )
      await bootstrapConn.query(`USE \`${safeDbName}\``)

      const rawSql = fs.readFileSync(SCHEMA_SQL_PATH, 'utf-8')
      // Ganti USE `equest_db` jika DB_NAME dikustomisasi pada env
      const executableSql = rawSql
        .replace(/CREATE DATABASE IF NOT EXISTS `equest_db`/g, `CREATE DATABASE IF NOT EXISTS \`${safeDbName}\``)
        .replace(/USE `equest_db`;/g, `USE \`${safeDbName}\`;`)

      await bootstrapConn.query(executableSql)
    } finally {
      await bootstrapConn.end()
    }

    return true
  })().catch((err) => {
    schemaInitPromise = null
    throw err
  })

  return schemaInitPromise
}

export async function testDbConnection() {
  try {
    const cfg = getDbConnectionConfig()
    const db = getDbPool()
    const [verRows] = await db.query('SELECT VERSION() AS version')
    const [tblRows] = await db.query('SHOW TABLES')
    return {
      connected: true,
      engine: 'mysql',
      database: cfg.database,
      version: verRows?.[0]?.version || '8.x',
      tablesCount: tblRows.length,
      primaryStorage: 'mysql',
      message: `Koneksi database MySQL ${cfg.database} aktif (${tblRows.length} tabel).`,
    }
  } catch (error) {
    return {
      connected: false,
      engine: 'mysql',
      primaryStorage: 'mysql',
      message: `Database MySQL belum tersambung (${error.message}). Pastikan MySQL Laragon / MariaDB sudah dinyalakan.`,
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
