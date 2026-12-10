import jwt from 'jsonwebtoken'
import dotenv from 'dotenv'
import path from 'path'
import { fileURLToPath } from 'url'
import { findUserByEmail, normalizeEmail, sanitizeUser } from '../utils/usersStore.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const SERVER_ENV_PATH = path.join(__dirname, '..', '.env')

dotenv.config({ path: SERVER_ENV_PATH, override: false })

export function getJwtSecret() {
  const secret = (process.env.JWT_SECRET || '').trim()
  if (!secret || secret === 'replace_with_min_64_char_random_hex_jwt_secret') {
    throw new Error('JWT_SECRET belum dikonfigurasi dengan secret aman pada server/.env')
  }
  return secret
}

export function getJwtExpiresIn() {
  return (process.env.JWT_EXPIRES_IN || '1d').trim()
}

export function signAuthToken(user) {
  const normalizedEmail = normalizeEmail(user?.email)
  if (!normalizedEmail) {
    throw new Error('Tidak dapat membuat token JWT tanpa email pengguna.')
  }

  const payload = {
    sub: String(user.id || normalizedEmail),
    id: Number(user.id) || user.id,
    email: normalizedEmail,
    name: user.name || normalizedEmail.split('@')[0],
    provider: user.provider || 'email',
  }

  return jwt.sign(payload, getJwtSecret(), {
    algorithm: 'HS256',
    expiresIn: getJwtExpiresIn(),
    issuer: 'equest-api',
  })
}

export async function verifyAuthToken(req, res, next) {
  const authHeader = req.headers.authorization || ''
  const [scheme, token] = authHeader.split(' ')

  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) {
    return res.status(401).json({
      success: false,
      code: 'AUTH_TOKEN_MISSING',
      message: 'Token autentikasi tidak ditemukan. Silakan masuk terlebih dahulu.',
    })
  }

  let decoded
  try {
    decoded = jwt.verify(token.trim(), getJwtSecret(), {
      algorithms: ['HS256'],
      issuer: 'equest-api',
    })
  } catch (err) {
    if (err?.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        code: 'AUTH_TOKEN_EXPIRED',
        message: 'Sesi login telah berakhir. Silakan masuk kembali.',
      })
    }
    return res.status(401).json({
      success: false,
      code: 'AUTH_TOKEN_INVALID',
      message: 'Token autentikasi tidak valid atau kunci keamanan telah diperbarui. Silakan masuk kembali.',
    })
  }

  try {
    const email = normalizeEmail(decoded?.email)
    const user = await findUserByEmail(email)
    if (!user) {
      return res.status(401).json({
        success: false,
        code: 'AUTH_USER_NOT_FOUND',
        message: 'Akun pengguna tidak ditemukan.',
      })
    }

    req.auth = {
      id: user.id,
      email: user.email,
      name: user.name,
      provider: user.provider || 'email',
    }
    req.user = sanitizeUser(user)
    return next()
  } catch (dbErr) {
    console.error('Auth DB lookup error:', dbErr.message)
    return res.status(500).json({
      success: false,
      code: 'AUTH_DB_ERROR',
      message: 'Gagal memverifikasi sesi pengguna ke basis data.',
    })
  }
}

export async function getOptionalAuthUser(req) {
  const authHeader = req.headers.authorization || ''
  const [scheme, token] = authHeader.split(' ')
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) {
    return null
  }
  try {
    const decoded = jwt.verify(token.trim(), getJwtSecret(), {
      algorithms: ['HS256'],
      issuer: 'equest-api',
    })
    const user = await findUserByEmail(decoded?.email)
    return user ? sanitizeUser(user) : null
  } catch (_) {
    return null
  }
}
