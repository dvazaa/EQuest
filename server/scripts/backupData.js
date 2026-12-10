import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import getDbPool, { getDbConnectionConfig, closeDbPool } from '../config/database.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const DATA_DIR = path.join(__dirname, '..', 'data')
const BACKUPS_ROOT = path.join(DATA_DIR, 'backups')

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function makeTimestampSlug(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(
    date.getHours()
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

/**
 * Backup aman seluruh file JSON sumber (users_store.json, accounts_store.json, transactions_store.json)
 * beserta checksum SHA-256 dan ringkasan jumlah record sebelum migrasi dijalankan.
 */
export function createJsonStoresBackup(label = 'pre_mysql_migration') {
  const slug = `${label}_${makeTimestampSlug()}`
  const targetDir = path.join(BACKUPS_ROOT, slug)
  fs.mkdirSync(targetDir, { recursive: true })

  const sourceFiles = ['users_store.json', 'accounts_store.json', 'transactions_store.json']
  const manifest = {
    backupId: slug,
    createdAt: new Date().toISOString(),
    files: [],
  }

  for (const fileName of sourceFiles) {
    const srcPath = path.join(DATA_DIR, fileName)
    if (!fs.existsSync(srcPath)) {
      manifest.files.push({ fileName, exists: false, entriesCount: 0 })
      continue
    }

    const buf = fs.readFileSync(srcPath)
    const destPath = path.join(targetDir, fileName)
    fs.writeFileSync(destPath, buf)

    let entriesCount = 0
    try {
      const parsed = JSON.parse(buf.toString('utf-8'))
      entriesCount =
        parsed && typeof parsed === 'object'
          ? Array.isArray(parsed)
            ? parsed.length
            : Object.keys(parsed).length
          : 0
    } catch (_) {
      entriesCount = -1
    }

    manifest.files.push({
      fileName,
      exists: true,
      bytes: buf.length,
      sha256: sha256Buffer(buf),
      entriesCount,
    })
  }

  fs.writeFileSync(path.join(targetDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8')
  return { backupDir: targetDir, manifest }
}

/**
 * Backup snapshot penuh seluruh tabel MySQL `equest_db` ke dalam berkas JSON terstruktur
 * (alternatif/pendamping mysqldump yang bisa dijalankan kapan saja via `npm run backup:db`).
 */
export async function createMysqlSnapshotBackup(label = 'mysql_snapshot') {
  const cfg = getDbConnectionConfig()
  const db = getDbPool()
  const slug = `${label}_${makeTimestampSlug()}`
  const targetDir = path.join(BACKUPS_ROOT, slug)
  fs.mkdirSync(targetDir, { recursive: true })

  const tables = [
    'users',
    'user_stats',
    'user_unlocked_figures',
    'user_unlocked_themes',
    'blind_box_rewards',
    'user_tasks',
    'user_history_items',
    'payment_transactions',
  ]

  const summary = {
    backupId: slug,
    database: cfg.database,
    createdAt: new Date().toISOString(),
    tableCounts: {},
  }

  for (const tbl of tables) {
    const [rows] = await db.query(`SELECT * FROM \`${tbl}\``)
    summary.tableCounts[tbl] = rows.length
    fs.writeFileSync(path.join(targetDir, `${tbl}.json`), JSON.stringify(rows, null, 2), 'utf-8')
  }

  fs.writeFileSync(path.join(targetDir, 'manifest.json'), JSON.stringify(summary, null, 2), 'utf-8')
  return { backupDir: targetDir, summary }
}

// Eksekusi langsung lewat CLI: `node scripts/backupData.js [--mysql]`
const isCliDirect =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)

if (isCliDirect) {
  ;(async () => {
    try {
      const jsonRes = createJsonStoresBackup('manual_json_backup')
      console.log('JSON Backup selesai:', jsonRes.backupDir)
      for (const f of jsonRes.manifest.files) {
        console.log(`  - ${f.fileName}: exists=${f.exists}, entries=${f.entriesCount}`)
      }

      if (process.argv.includes('--mysql')) {
        const dbRes = await createMysqlSnapshotBackup('manual_mysql_backup')
        console.log('MySQL Snapshot Backup selesai:', dbRes.backupDir)
        console.log('  Table counts:', dbRes.summary.tableCounts)
      }
    } catch (err) {
      console.error('Backup gagal:', err.message)
      process.exitCode = 1
    } finally {
      await closeDbPool()
    }
  })()
}
