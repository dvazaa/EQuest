import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const SERVER_ENV_PATH = path.join(__dirname, '..', '.env')

/**
 * Mengganti JWT_SECRET pada server/.env dengan secret acak kriptografis 64-byte (128 hex karakter)
 * tanpa menampilkan nilai secret ke layar/log.
 */
export function rotateServerJwtSecret() {
  if (!fs.existsSync(SERVER_ENV_PATH)) {
    throw new Error('File server/.env tidak ditemukan.')
  }

  const freshSecret = crypto.randomBytes(64).toString('hex')
  const rawLines = fs.readFileSync(SERVER_ENV_PATH, 'utf-8').split(/\r?\n/)
  let replaced = false

  const updatedLines = rawLines.map((line) => {
    if (/^\s*JWT_SECRET\s*=/.test(line)) {
      replaced = true
      return `JWT_SECRET=${freshSecret}`
    }
    return line
  })

  if (!replaced) {
    updatedLines.push(`JWT_SECRET=${freshSecret}`)
  }

  fs.writeFileSync(SERVER_ENV_PATH, updatedLines.join('\n'), 'utf-8')
  return {
    rotated: true,
    length: freshSecret.length,
  }
}

const isCliDirect =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)

if (isCliDirect) {
  const res = rotateServerJwtSecret()
  console.log(`JWT_SECRET berhasil diperbarui dengan secret acak baru (${res.length} karakter hex). Sesi token lama otomatis dicabut dan pengguna akan diminta login ulang.`)
}
