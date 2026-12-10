import express from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import {
  ALLOWED_AVATAR_IDS,
  DEFAULT_AVATAR_ID,
  findUserByEmail,
  isNameTakenByOther,
  normalizeAvatarId,
  normalizeEmail,
  sanitizeUser,
  upsertUser,
} from '../utils/usersStore.js'
import { getJwtSecret, signAuthToken, verifyAuthToken } from '../middleware/authMiddleware.js'
import { recordDailyLoginStreak } from '../utils/streakService.js'

const router = express.Router()

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

async function verifyGoogleCredentials({ accessToken, idToken }) {
  const expectedClientId = (process.env.GOOGLE_CLIENT_ID || '').trim()

  if (accessToken) {
    const tokenInfoUrl = `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
    const tokenInfoResp = await fetch(tokenInfoUrl)
    if (!tokenInfoResp.ok) {
      return { valid: false, message: 'Access token Google tidak valid atau telah kedaluwarsa.' }
    }
    const tokenInfo = await tokenInfoResp.json()
    if (Number(tokenInfo?.expires_in || 0) <= 0) {
      return { valid: false, message: 'Access token Google sudah kedaluwarsa.' }
    }
    if (
      expectedClientId &&
      tokenInfo?.aud &&
      tokenInfo.aud !== expectedClientId &&
      tokenInfo?.azp !== expectedClientId
    ) {
      return { valid: false, message: 'Client ID Google tidak cocok dengan konfigurasi server.' }
    }

    const userInfoResp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    })
    if (!userInfoResp.ok) {
      return { valid: false, message: 'Gagal memverifikasi profil akun dari server Google.' }
    }

    const profile = await userInfoResp.json()
    const email = normalizeEmail(profile?.email || tokenInfo?.email)
    const isVerified =
      profile?.email_verified === true ||
      profile?.email_verified === 'true' ||
      tokenInfo?.email_verified === true ||
      tokenInfo?.email_verified === 'true'

    if (!email || !isVerified) {
      return { valid: false, message: 'Email akun Google belum terverifikasi oleh Google.' }
    }

    return {
      valid: true,
      profile: {
        sub: String(profile?.sub || tokenInfo?.sub || ''),
        email,
        name: String(profile?.name || '').trim() || email.split('@')[0],
        picture: null,
      },
    }
  }

  if (idToken) {
    const idInfoUrl = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
    const idInfoResp = await fetch(idInfoUrl)
    if (!idInfoResp.ok) {
      return { valid: false, message: 'ID token Google tidak valid atau telah kedaluwarsa.' }
    }
    const idInfo = await idInfoResp.json()
    const expMs = Number(idInfo?.exp || 0) * 1000
    if (!expMs || expMs <= Date.now()) {
      return { valid: false, message: 'ID token Google sudah kedaluwarsa.' }
    }
    if (
      expectedClientId &&
      idInfo?.aud !== expectedClientId &&
      idInfo?.azp !== expectedClientId
    ) {
      return { valid: false, message: 'Audience ID token Google tidak sesuai.' }
    }
    const email = normalizeEmail(idInfo?.email)
    const isVerified = idInfo?.email_verified === true || idInfo?.email_verified === 'true'
    if (!email || !isVerified) {
      return { valid: false, message: 'Email akun Google belum terverifikasi.' }
    }

    return {
      valid: true,
      profile: {
        sub: String(idInfo?.sub || ''),
        email,
        name: String(idInfo?.name || '').trim() || email.split('@')[0],
        picture: null,
      },
    }
  }

  return { valid: false, message: 'Token Google wajib dikirimkan.' }
}

// POST /api/auth/register
router.post('/register', async (req, res) => {
  try {
    const rawName = String(req.body?.name || '').trim()
    const email = normalizeEmail(req.body?.email)
    const password = req.body?.password
    const avatar = ALLOWED_AVATAR_IDS.includes(req.body?.avatar)
      ? req.body.avatar
      : DEFAULT_AVATAR_ID

    if (rawName.length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Nama lengkap minimal 2 karakter.',
      })
    }

    if (!EMAIL_REGEX.test(email)) {
      return res.status(400).json({
        success: false,
        message: 'Format email tidak valid.',
      })
    }

    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Kata sandi minimal 8 karakter.',
      })
    }

    const existing = await findUserByEmail(email)
    if (existing && !(existing.isAutoIndexedFromProgress && !existing.passwordHash)) {
      return res.status(409).json({
        success: false,
        code: 'EMAIL_ALREADY_EXISTS',
        message: 'Email sudah terdaftar. Silakan masuk.',
      })
    }

    const passwordHash = await bcrypt.hash(password, 10)
    const newUser = await upsertUser({
      id: existing?.id,
      name: rawName,
      email,
      passwordHash,
      avatar,
      provider: 'email',
      picture: null,
      isAutoIndexedFromProgress: false,
    })

    const token = signAuthToken(newUser)
    const streakResult = await recordDailyLoginStreak(newUser.email)

    return res.status(201).json({
      success: true,
      message: 'Registrasi berhasil!',
      token,
      user: sanitizeUser(newUser),
      streakInfo: streakResult?.info || null,
    })
  } catch (err) {
    console.error('Auth register error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan pada server saat mendaftar akun.',
    })
  }
})

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email)
    const password = req.body?.password

    if (!email || typeof password !== 'string' || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email dan kata sandi wajib diisi.',
      })
    }

    const user = await findUserByEmail(email)
    if (!user || (user.isAutoIndexedFromProgress && !user.passwordHash)) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_CREDENTIALS',
        message: 'Email atau kata sandi salah. Periksa kembali atau daftar akun terlebih dahulu.',
      })
    }

    if (!user.passwordHash) {
      return res.status(400).json({
        success: false,
        code: 'GOOGLE_ACCOUNT_ONLY',
        message:
          'Akun ini terdaftar melalui Google. Silakan masuk menggunakan tombol "Masuk dengan Google".',
      })
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash)
    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_CREDENTIALS',
        message: 'Email atau kata sandi salah. Periksa kembali atau daftar akun terlebih dahulu.',
      })
    }

    const token = signAuthToken(user)
    const streakResult = await recordDailyLoginStreak(user.email)
    return res.json({
      success: true,
      message: 'Login berhasil!',
      token,
      user: sanitizeUser(user),
      streakInfo: streakResult?.info || null,
    })
  } catch (err) {
    console.error('Auth login error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan pada server saat proses login.',
    })
  }
})

// POST /api/auth/google
router.post('/google', async (req, res) => {
  try {
    const accessToken = String(req.body?.accessToken || '').trim()
    const idToken = String(req.body?.idToken || '').trim()

    if (!accessToken && !idToken) {
      return res.status(400).json({
        success: false,
        message: 'Token verifikasi Google wajib disertakan.',
      })
    }

    const verification = await verifyGoogleCredentials({ accessToken, idToken })
    if (!verification.valid) {
      return res.status(401).json({
        success: false,
        code: 'GOOGLE_VERIFICATION_FAILED',
        message: verification.message || 'Verifikasi akun Google gagal.',
      })
    }

    const { sub, email, name } = verification.profile
    const existing = await findUserByEmail(email)

    // Pengamanan pengaitan identitas Google: tolak jika google_sub berbeda pada email yang sudah terikat sub lain
    if (existing?.googleSub && sub && existing.googleSub !== sub) {
      return res.status(403).json({
        success: false,
        code: 'GOOGLE_SUB_MISMATCH',
        message: 'Identitas akun Google tidak sesuai dengan akun yang telah tertaut sebelumnya.',
      })
    }

    const savedUser = await upsertUser({
      id: existing?.id,
      name: existing?.isAutoIndexedFromProgress ? name : existing?.name || name,
      email,
      avatar: existing?.avatar ? normalizeAvatarId(existing.avatar) : DEFAULT_AVATAR_ID,
      provider: existing?.passwordHash ? existing.provider : 'google',
      googleSub: sub || existing?.googleSub || null,
      picture: null,
      passwordHash: existing?.passwordHash || null,
      isAutoIndexedFromProgress: false,
    })

    const token = signAuthToken(savedUser)
    const streakResult = await recordDailyLoginStreak(savedUser.email)
    return res.json({
      success: true,
      message: 'Login Google berhasil!',
      token,
      user: sanitizeUser(savedUser),
      streakInfo: streakResult?.info || null,
    })
  } catch (err) {
    console.error('Auth Google error:', err.message)
    return res.status(502).json({
      success: false,
      message: 'Gagal menghubungi layanan verifikasi Google.',
    })
  }
})

// GET /api/auth/me (Terlindungi JWT - Sekaligus mencatat aktivitas login harian Asia/Makassar di MySQL)
router.get('/me', verifyAuthToken, async (req, res) => {
  try {
    const streakResult = await recordDailyLoginStreak(req.auth?.email)
    return res.json({
      success: true,
      user: req.user,
      streakInfo: streakResult?.info || null,
    })
  } catch (err) {
    console.error('Auth me error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal memverifikasi sesi pengguna.',
    })
  }
})

// GET /api/auth/streak (Terlindungi JWT - Status streak harian otoritatif MySQL Asia/Makassar)
router.get('/streak', verifyAuthToken, async (req, res) => {
  try {
    const streakResult = await recordDailyLoginStreak(req.auth?.email)
    return res.json({
      success: true,
      streakInfo: streakResult?.info || null,
    })
  } catch (err) {
    console.error('Auth streak error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal memuat status streak harian.',
    })
  }
})

// PUT /api/auth/profile (Edit nama dan/atau avatar bawaan EQuest milik sendiri di MySQL - Terlindungi JWT)
router.put('/profile', verifyAuthToken, async (req, res) => {
  try {
    const hasNameField = req.body?.name !== undefined
    const hasAvatarField = req.body?.avatar !== undefined

    if (!hasNameField && !hasAvatarField) {
      return res.status(400).json({
        success: false,
        code: 'NO_PROFILE_FIELDS',
        message: 'Kirimkan nama pengguna atau pilihan avatar untuk diperbarui.',
      })
    }

    const user = await findUserByEmail(req.auth.email)
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Akun pengguna tidak ditemukan.',
      })
    }

    let nextName = user.name
    if (hasNameField) {
      const cleanName = String(req.body.name || '')
        .replace(/\s+/g, ' ')
        .trim()

      if (cleanName.length < 2) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_NAME_TOO_SHORT',
          message: 'Nama pengguna minimal 2 karakter.',
        })
      }

      if (cleanName.length > 40) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_NAME_TOO_LONG',
          message: 'Nama pengguna maksimal 40 karakter.',
        })
      }

      if (!/^[a-zA-Z0-9 .,_'()-]+$/.test(cleanName)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_NAME_CHARACTERS',
          message:
            "Nama pengguna hanya boleh berisi huruf, angka, spasi, dan karakter (. , _ ' -).",
        })
      }

      if (await isNameTakenByOther(cleanName, req.auth.email)) {
        return res.status(409).json({
          success: false,
          code: 'NAME_ALREADY_TAKEN',
          message:
            'Nama pengguna tersebut sudah digunakan oleh akun lain. Silakan pilih nama lain.',
        })
      }
      nextName = cleanName
    }

    let nextAvatar = normalizeAvatarId(user.avatar)
    if (hasAvatarField) {
      const candidateAvatar = req.body.avatar
      if (typeof candidateAvatar !== 'string' || !ALLOWED_AVATAR_IDS.includes(candidateAvatar)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_AVATAR',
          message: 'Pilihan avatar tidak valid. Gunakan avatar bawaan resmi EQuest.',
        })
      }
      nextAvatar = candidateAvatar
    }

    const updatedUser = await upsertUser({
      ...user,
      name: nextName,
      avatar: nextAvatar,
      picture: null,
      isAutoIndexedFromProgress: false,
    })

    const token = signAuthToken(updatedUser)
    return res.json({
      success: true,
      message: 'Profil berhasil diperbarui!',
      token,
      user: sanitizeUser(updatedUser),
    })
  } catch (err) {
    console.error('Update profile error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal memperbarui profil pengguna.',
    })
  }
})

// POST /api/auth/check-email
router.post('/check-email', async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email)
    if (!email) {
      return res.status(400).json({ exists: false, message: 'Silakan masukkan email Anda.' })
    }
    const user = await findUserByEmail(email)
    if (!user) {
      return res.json({ exists: false })
    }
    return res.json({
      exists: true,
      hasPassword: Boolean(user.passwordHash),
      provider: user.provider || 'email',
    })
  } catch (err) {
    console.error('Check email error:', err.message)
    return res.status(500).json({ exists: false, message: 'Gagal memeriksa akun pengguna.' })
  }
})

// POST /api/auth/reset-password
router.post('/reset-password', async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email)
    const newPassword = req.body?.newPassword
    const currentPassword = req.body?.currentPassword
    const googleAccessToken = String(req.body?.googleAccessToken || '').trim()

    if (!email) {
      return res.status(400).json({ success: false, message: 'Email wajib diisi.' })
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({ success: false, message: 'Kata sandi baru minimal 8 karakter.' })
    }

    const user = await findUserByEmail(email)
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Email tidak ditemukan dalam sistem.',
      })
    }

    if (user.provider === 'google' && !user.passwordHash) {
      return res.status(400).json({
        success: false,
        code: 'GOOGLE_ACCOUNT_ONLY',
        message:
          'Akun ini terdaftar menggunakan Google. Silakan masuk melalui tombol "Masuk dengan Google".',
      })
    }

    const authHeader = req.headers.authorization || ''
    const [scheme, bearerToken] = authHeader.split(' ')
    const hasBearerToken = Boolean(scheme && scheme.toLowerCase() === 'bearer' && bearerToken)

    let verifiedOwnership = false

    if (typeof currentPassword === 'string' && currentPassword.length > 0) {
      const isCurrentValid = await bcrypt.compare(currentPassword, user.passwordHash)
      if (!isCurrentValid) {
        return res.status(401).json({
          success: false,
          code: 'INVALID_CURRENT_PASSWORD',
          message: 'Verifikasi gagal: kata sandi saat ini tidak sesuai.',
        })
      }
      verifiedOwnership = true
    } else if (googleAccessToken) {
      const verification = await verifyGoogleCredentials({ accessToken: googleAccessToken })
      if (!verification.valid) {
        return res.status(401).json({
          success: false,
          code: 'GOOGLE_VERIFICATION_FAILED',
          message: verification.message || 'Verifikasi kepemilikan email melalui Google gagal.',
        })
      }
      if (normalizeEmail(verification.profile.email) !== email) {
        return res.status(403).json({
          success: false,
          code: 'EMAIL_OWNERSHIP_MISMATCH',
          message:
            'Akses ditolak: email akun Google yang diverifikasi tidak cocok dengan email akun yang ingin di-reset.',
        })
      }
      verifiedOwnership = true
    } else if (hasBearerToken) {
      let decoded
      try {
        decoded = jwt.verify(bearerToken.trim(), getJwtSecret(), {
          algorithms: ['HS256'],
          issuer: 'equest-api',
        })
      } catch (_) {
        return res.status(401).json({
          success: false,
          code: 'TOKEN_INVALID_OR_EXPIRED',
          message: 'Token sesi tidak valid atau sudah kedaluwarsa.',
        })
      }
      if (normalizeEmail(decoded?.email) !== email) {
        return res.status(403).json({
          success: false,
          code: 'TOKEN_OWNERSHIP_MISMATCH',
          message: 'Akses ditolak: token sesi tidak cocok dengan email akun.',
        })
      }
      verifiedOwnership = true
    }

    if (!verifiedOwnership) {
      return res.status(401).json({
        success: false,
        code: 'VERIFICATION_REQUIRED',
        message:
          'Verifikasi kepemilikan akun wajib dilakukan (masukkan kata sandi saat ini atau verifikasi kepemilikan email melalui Google).',
      })
    }

    const passwordHash = await bcrypt.hash(newPassword, 10)
    await upsertUser({
      ...user,
      passwordHash,
    })

    return res.json({
      success: true,
      message: 'Kata sandi berhasil diperbarui setelah verifikasi kepemilikan akun.',
    })
  } catch (err) {
    console.error('Reset password error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal memperbarui kata sandi.',
    })
  }
})

export default router
