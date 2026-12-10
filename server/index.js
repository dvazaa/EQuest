import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import multer from 'multer'
import fs from 'fs'
import crypto from 'crypto'
import path from 'path'
import { fileURLToPath } from 'url'
import { GoogleGenAI } from '@google/genai'
import getDbPool, {
  ensureDatabaseSchema,
  getDbConnectionConfig,
  getSafeConnectionDiagnostics,
  isRailwayEnvironment,
  testDbConnection,
} from './config/database.js'
import authRoutes from './routes/authRoutes.js'
import paymentRoutes from './routes/paymentRoutes.js'
import { verifyAuthToken, getOptionalAuthUser } from './middleware/authMiddleware.js'
import {
  ensureDemoUserInDb,
  findUserById,
  normalizeAvatarId,
  normalizeEmail,
} from './utils/usersStore.js'
import {
  buildSortedLeaderboardFromMysql,
  deleteUserTaskFromMysql,
  getAccountDataFromMysql,
  getRankTierServer,
  saveAccountProgressToMysql,
} from './utils/streakService.js'
import {
  normalizeAiAnalyzedQuestions,
  parseAiJsonSafely,
  segmentQuestionsFromText,
} from './utils/questionParser.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

dotenv.config({ path: path.join(__dirname, '.env') })

const app = express()
const PORT = Number(process.env.PORT) || 3000
const HOST = (process.env.HOST || '0.0.0.0').trim()
const NODE_ENV = (process.env.NODE_ENV || 'development').trim().toLowerCase()

const GEMINI_MODEL = 'gemini-3.5-flash-lite'
const GEMINI_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
  'gemini-3.8-flash',
]

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
})

// Initialize Gemini Client
const apiKey = (process.env.GEMINI_API_KEY || '').trim()
let ai = null
if (apiKey && apiKey !== 'your_gemini_api_key_here') {
  try {
    ai = new GoogleGenAI({ apiKey })
  } catch (err) {
    console.warn('Inisialisasi GoogleGenAI gagal:', err.message)
  }
}

// Konfigurasi CORS berbasis FRONTEND_ORIGIN (mendukung multi-origin dipisah koma + localhost saat dev)
function buildAllowedOriginsSet() {
  const raw = (process.env.FRONTEND_ORIGIN || '').trim()
  const list = raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean)

  if (NODE_ENV !== 'production') {
    list.push(
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://localhost:4173',
      'http://127.0.0.1:4173'
    )
  }
  return new Set(list)
}

app.use(
  cors({
    origin(origin, callback) {
      // Izinkan server-to-server request tanpa header Origin (mis. Midtrans Webhook / health check)
      if (!origin) return callback(null, true)
      const normalizedOrigin = origin.trim().replace(/\/+$/, '')
      const allowedSet = buildAllowedOriginsSet()
      if (allowedSet.size === 0 || allowedSet.has(normalizedOrigin)) {
        return callback(null, true)
      }
      if (NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalizedOrigin)) {
        return callback(null, true)
      }
      return callback(new Error(`Origin ${origin} tidak diizinkan oleh kebijakan CORS EQuest.`))
    },
    allowedHeaders: ['Content-Type', 'Authorization'],
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  })
)
app.use(express.json({ limit: '5mb' }))

// Rute Autentikasi JWT & Google OAuth (Berbasis MySQL)
app.use('/api/auth', authRoutes)
// Rute Pembayaran Midtrans Sandbox, Webhook SHA-512, & Status Premium Otoritatif (Berbasis MySQL)
app.use('/api/payment', paymentRoutes)

function withTimeout(promise, ms = 12000) {
  let timer
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Waktu permintaan AI habis (Timeout)')), ms)
  })
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer))
}

async function generateWithGeminiCascade(contents, perModelTimeoutMs = 12000) {
  if (!ai) {
    throw new Error('Gemini client belum diinisialisasi.')
  }
  let lastError = null
  for (let idx = 0; idx < GEMINI_FALLBACK_MODELS.length; idx += 1) {
    const modelName = GEMINI_FALLBACK_MODELS[idx]
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: modelName,
          contents,
        }),
        perModelTimeoutMs
      )
      if (response?.text) {
        return { text: response.text, model: modelName }
      }
    } catch (err) {
      lastError = err
      const msg = String(err?.message || '')
      const isInvalidFileInput =
        msg.includes('INVALID_ARGUMENT') &&
        (msg.includes('Unable to process input') ||
          msg.includes('corrupted') ||
          msg.includes('malformed') ||
          msg.includes('no pages'))
      const isInvalidApiKey =
        msg.includes('API_KEY_INVALID') ||
        (msg.includes('PERMISSION_DENIED') && msg.toLowerCase().includes('api key'))
      if (isInvalidFileInput || isInvalidApiKey) {
        throw err
      }
      console.warn(`Gemini model ${modelName} gagal (${msg}), mencoba model cadangan...`)
      if (idx + 1 < GEMINI_FALLBACK_MODELS.length && (msg.includes('503') || msg.includes('UNAVAILABLE'))) {
        await new Promise((resolve) => setTimeout(resolve, 1100))
      }
    }
  }
  throw lastError || new Error('Seluruh model Gemini gagal merespons.')
}

// 1. Health check & status database MySQL
app.get('/api/health', async (req, res) => {
  const dbStatus = await testDbConnection()
  res.json({
    status: dbStatus.connected ? 'ok' : 'degraded',
    message: 'Backend EQuest berjalan dengan basis data utama MySQL!',
    environment: NODE_ENV,
    primaryStorage: 'mysql',
    hasGeminiKey: Boolean(apiKey && apiKey !== 'your_gemini_api_key_here'),
    model: GEMINI_MODEL,
    database: dbStatus,
  })
})

app.get('/api/database/status', async (req, res) => {
  const dbStatus = await testDbConnection()
  res.json(dbStatus)
})

// 2. Tes koneksi Gemini
app.get('/api/test-gemini', async (req, res) => {
  if (!ai) {
    return res.json({
      success: true,
      mode: 'simulasi',
      answer:
        'Gemini API Key belum diset di server/.env, backend menggunakan mode simulasi cerdas EQuest.',
    })
  }

  try {
    const response = await generateWithGeminiCascade(
      'Jawab dalam satu kalimat ramah: apakah AI EQuest siap membantu belajar?',
      8000
    )

    res.json({
      success: true,
      mode: 'live-gemini',
      model: response.model,
      answer: response.text,
    })
  } catch (error) {
    console.error('Tes Gemini error:', error.message)
    res.json({
      success: true,
      mode: 'fallback',
      answer: 'AI EQuest siap digunakan dalam mode cadangan cepat.',
      detail: error.message,
    })
  }
})

const SUPPORTED_GEMINI_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
])

function resolveGeminiFileMimeType(file) {
  if (!file) return null
  const rawMime = String(file.mimetype || '')
    .trim()
    .toLowerCase()
  const ext = (path.extname(file.originalname || '') || '').trim().toLowerCase()

  if (rawMime === 'image/jpg') return 'image/jpeg'
  if (rawMime === 'application/x-pdf') return 'application/pdf'
  if (SUPPORTED_GEMINI_MIME_TYPES.has(rawMime)) return rawMime

  if (ext === '.pdf') return 'application/pdf'
  if (ext === '.png') return 'image/png'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  return null
}

function handleAnalyzeFileUpload(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (!err) return next()
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        success: false,
        code: 'FILE_TOO_LARGE',
        message: 'Ukuran file melebihi batas maksimal 10 MB. Silakan unggah file yang lebih kecil.',
      })
    }
    return res.status(400).json({
      success: false,
      code: 'FILE_UPLOAD_ERROR',
      message: `Gagal membaca file yang diunggah: ${err.message || 'format multipart tidak valid'}.`,
    })
  })
}

// 3. Analisis Soal (Ekstraksi Soal & Pembahasan Sederhana dengan Aturan Ketat Anti-Pemecahan Kalimat)
app.post('/api/analyze', handleAnalyzeFileUpload, async (req, res) => {
  try {
    let questionText = req.body?.questionText?.trim() || ''
    const file = req.file

    if (!file && !questionText) {
      return res.status(400).json({
        success: false,
        code: 'EMPTY_QUESTION_INPUT',
        message: 'Masukkan teks soal atau unggah file soal.',
      })
    }

    let resolvedFileMime = null
    if (file) {
      if (!file.buffer || file.buffer.length === 0) {
        return res.status(400).json({
          success: false,
          code: 'EMPTY_UPLOADED_FILE',
          message: 'File soal yang diunggah kosong (0 byte). Silakan pilih file PDF atau gambar yang valid.',
        })
      }

      const ext = (path.extname(file.originalname || '') || '').trim().toLowerCase()
      if (ext === '.txt' || String(file.mimetype || '').toLowerCase() === 'text/plain') {
        if (!questionText) {
          questionText = file.buffer.toString('utf-8').trim()
        }
        if (!questionText) {
          return res.status(400).json({
            success: false,
            code: 'EMPTY_UPLOADED_FILE',
            message: 'File teks yang diunggah tidak berisi soal. Silakan periksa kembali isi file.',
          })
        }
      } else {
        resolvedFileMime = resolveGeminiFileMimeType(file)
        if (!resolvedFileMime) {
          return res.status(400).json({
            success: false,
            code: 'UNSUPPORTED_FILE_TYPE',
            message: 'Format file belum didukung. Unggah dokumen PDF, JPG, atau PNG (maksimal 10 MB).',
          })
        }
      }
    }

    if (!ai) {
      console.error('[Analyze Soal Error] GEMINI_API_KEY belum terkonfigurasi di server:', {
        hasFile: Boolean(file),
        fileName: file?.originalname || null,
        mimeType: resolvedFileMime,
      })
      return res.status(503).json({
        success: false,
        code: 'GEMINI_API_KEY_MISSING',
        message:
          'Layanan analisis Gemini AI belum terkonfigurasi di server (GEMINI_API_KEY belum disetel). Hubungi pengelola untuk mengaktifkan layanan AI.',
      })
    }

    const preSegmented = questionText ? segmentQuestionsFromText(questionText) : []

    let lastAiFailureStatus = 503
    let lastAiFailureCode = 'AI_EXTRACTION_UNAVAILABLE'
    let lastAiFailureMessage = ''

    try {
      const expectedCountHint =
        preSegmented.length === 1
          ? `\nINSTRUKSI JUMLAH OBJEK: Teks masukan pengguna ini adalah TEPAT 1 SOAL UTUH. Kembalikan array JSON berisi TEPAT 1 objek soal saja (jangan dipecah menjadi beberapa objek!).`
          : preSegmented.length > 1
            ? `\nINSTRUKSI JUMLAH OBJEK: Teks masukan pengguna ini terdiri dari TEPAT ${preSegmented.length} NOMOR SOAL BERBEDA ([SOAL 1] s/d [SOAL ${preSegmented.length}]). Kembalikan array JSON berisi TEPAT ${preSegmented.length} objek soal (1 objek lengkap untuk masing-masing nomor soal, JANGAN menggabungkan nomor soal yang berbeda ke dalam 1 objek!).`
            : ''

      const formattedUserQuestionBlock = questionText
        ? preSegmented.length > 1
          ? `Daftar Soal Pengguna (${preSegmented.length} Soal Berbeda):\n` +
            preSegmented.map((seg, idx) => `[SOAL ${idx + 1}]\n${seg}`).join('\n\n')
          : `Teks Soal Pengguna (1 Soal Utuh):\n${preSegmented[0] || questionText}`
        : 'Ekstrak seluruh teks soal dari gambar/dokumen PDF terlampir secara lengkap dan akurat mengikuti aturan pemisahan & penggabungan soal di atas.'

      const contents = [
        {
          text: `Kamu adalah guru pendamping belajar yang ramah dan teliti di EQuest untuk pelajar dari berbagai jenjang dan jurusan (Matematika, Sains, Bahasa, IPS, Umum, maupun Teknologi).

ATURAN WAJIB PEMISAHAN & PENGGABUNGAN SOAL:
A. KAPAN DIGABUNG MENJADI SATU OBJEK SOAL:
1. Satu soal cerita yang terdiri dari banyak kalimat atau beberapa paragraf, data diketahui/angka, dan satu instruksi pertanyaan di akhir (contoh: soal cerita SPLDV 4 kalimat) WAJIB digabung menjadi SATU objek soal utuh.
2. Tanda titik (.), pergantian baris (enter), atau paragraf BUKAN batas soal baru.
3. Subpertanyaan huruf atau romawi kecil (seperti bagian a, b, c atau i, ii, iii) di bawah satu nomor soal yang sama WAJIB dipertahankan dalam SATU objek soal yang sama (sertakan teks pengantar beserta seluruh subbagian a, b, c di dalam "question", dan jawab seluruh subbagian di dalam "correctAnswer" & "explanation").
4. Tabel data, rumus matematika, dan kalimat pendukung bukan soal tersendiri; pertahankan menyatu bersama kalimat pertanyaannya menggunakan pemisah baris baru (\\n).
5. Jika ragu apakah suatu kalimat tanpa nomor adalah soal baru atau informasi pendukung, pertahankan menyatu dalam soal tersebut.

B. KAPAN DIPISAH MENJADI BEBERAPA OBJEK SOAL:
6. Apabila sumber memuat BEBERAPA nomor soal tingkat atas yang berdiri sendiri (misalnya nomor 1., 2., 3. atau Soal 1, Soal 2, Soal 3 yang masing-masing memiliki pertanyaan tersendiri), WAJIB pisahkan menjadi beberapa objek di dalam array JSON (id: 1 untuk nomor 1, id: 2 untuk nomor 2, id: 3 untuk nomor 3, dst.). Jangan menggabungkan nomor soal tingkat atas yang berbeda ke dalam satu objek, dan tetap jaga seluruh kalimat di dalam masing-masing nomor agar utuh.
7. Jangan menghilangkan kalimat, angka, tabel, rumus, atau instruksi apa pun yang penting untuk menyelesaikan soal.${expectedCountHint}

Kembalikan HANYA format JSON murni berupa Array of Objects (tanpa markdown \`\`\`json).

PEDOMAN KUALITAS PENJELASAN ("explanation") & BAGIAN PENDUKUNG (SANGAT PENTING):
1. Gunakan Bahasa Indonesia yang sederhana, runtut, ramah pelajar, dan konsisten di seluruh field.
2. Untuk soal Matematika / Sains / Hitungan:
   - Jelaskan KONSEP atau metode yang digunakan terlebih dahulu sebelum masuk ke angka.
   - Sebutkan informasi yang diketahui secara ringkas bila soal berbentuk cerita/tabel.
   - Tuliskan LANGKAH PENYELESAIAN secara berurutan (1., 2., 3., dst.) dengan baris baru (\\n), jelaskan alasan mengapa tiap langkah dilakukan (jangan melompat langsung ke hasil tanpa alasan).
   - Pisahkan rumus utama atau perhitungan penting ke baris tersendiri menggunakan blok matematika \\[ ... \\] dan gunakan \\( ... \\) untuk variabel/rumus sebaris (pastikan setiap pembuka matematika ditutup dengan pasangannya secara seimbang, jangan menyisakan tanda $ yatim!).
   - Akhiri dengan KESIMPULAN yang jelas dan 100% konsisten dengan "correctAnswer".
3. Untuk soal Non-Matematika (Teori, Bahasa, IPS, Pemrograman, Umum):
   - JANGAN memaksakan label "Diketahui / Perhitungan". Jelaskan pengertian konsep utama, alasan/hubungan logisnya, dan kesimpulannya dalam 2-3 paragraf atau poin ringkas yang terstruktur dengan pemisah baris baru (\\n).
4. Untuk bagian pendukung agar rapi dan tidak mengulang kalimat yang sama persis dengan "explanation":
   - "exampleCode": Jika soal pemrograman/SQL, tulis contoh kode ringkas; jika soal matematika/umum, berikan 1 contoh kasus mini serupa yang ringkas dan terformat rapi per baris (bukan menyalin ulang seluruh penjelasan utama).
   - "exampleCaption": 1 kalimat keterangan singkat yang menjelaskan makna contoh di atas.
   - "terms": 2-3 istilah/konsep kunci dalam Bahasa Indonesia yang relevan dengan soal beserta arti sederhananya.
   - "memoryTip": 1 kalimat jembatan keledai / tips praktis singkat agar konsep mudah diingat tanpa simbol mentah.

Format JSON Array (WAJIB tuliskan "explanation" terlebih dahulu langkah demi langkah sampai Kesimpulan, BARU tuliskan "correctAnswer" yang 100% sama dengan hasil akhir perhitungan pada Kesimpulan!):
[
  {
    "id": 1,
    "question": "Seluruh teks soal untuk nomor ini secara utuh (pisahkan antarbaris dengan \\n jika terdiri dari beberapa baris)",
    "explanation": "Penjelasan terstruktur langkah demi langkah sesuai bidang soal hingga memperoleh hasil akhir pada Kesimpulan (pisahkan tiap bagian dan langkah dengan \\n agar rapi dan tidak menumpuk dalam satu paragraf panjang)",
    "correctAnswer": "Jawaban akhir yang akurat, lengkap, dan 100% konsisten dengan hasil perhitungan pada Kesimpulan di atas (gunakan \\( ... \\) hanya bila memuat ekspresi matematika)",
    "exampleCode": "Contoh sederhana yang ringkas dan konsisten (pisahkan langkah dengan \\n) atau kode program jika soal pemrograman",
    "exampleCaption": "1 kalimat keterangan singkat mengenai contoh sederhana di atas",
    "terms": [
      { "name": "Istilah Penting 1", "desc": "Penjelasan singkat dengan Bahasa Indonesia yang sederhana" },
      { "name": "Istilah Penting 2", "desc": "Penjelasan singkat dengan Bahasa Indonesia yang sederhana" }
    ],
    "memoryTip": "1 kalimat tips praktis agar konsep soal ini mudah diingat"
  }
]

${formattedUserQuestionBlock}`,
        },
      ]

      if (file && resolvedFileMime) {
        contents.push({
          inlineData: {
            data: file.buffer.toString('base64'),
            mimeType: resolvedFileMime,
          },
        })
      }

      const response = await generateWithGeminiCascade(
        contents,
        file && resolvedFileMime ? 55000 : 25000
      )

      const rawText = response.text || ''
      if (rawText) {
        const parsedQuestions = parseAiJsonSafely(rawText)

        if (Array.isArray(parsedQuestions) && parsedQuestions.length > 0) {
          const normalizedQuestions = normalizeAiAnalyzedQuestions(
            parsedQuestions,
            questionText || ''
          )

          if (normalizedQuestions.length > 0) {
            return res.json({
              success: true,
              source: 'gemini-live',
              model: response.model,
              questionCount: normalizedQuestions.length,
              questions: normalizedQuestions,
            })
          }
        }

        lastAiFailureStatus = 422
        lastAiFailureCode = 'NO_QUESTIONS_DETECTED'
        lastAiFailureMessage =
          'Dokumen tidak memuat teks soal yang dapat dikenali oleh AI. Pastikan PDF atau gambar berisi teks soal yang jelas.'
        console.warn('[Analyze Soal Warning] Respons Gemini tidak menghasilkan array soal valid:', {
          model: response.model,
          fileName: file?.originalname || null,
          previewLength: rawText.length,
        })
      }
    } catch (aiErr) {
      const errMsg = String(aiErr?.message || aiErr || '')
      console.error('[Analyze Soal Error] Gemini gagal memproses soal:', {
        fileName: file?.originalname || null,
        mimeType: resolvedFileMime,
        sizeKB: file ? Math.round(file.size / 1024) : 0,
        message: errMsg.slice(0, 240),
      })
      if (
        errMsg.includes('INVALID_ARGUMENT') ||
        errMsg.includes('Unable to process input') ||
        errMsg.includes('corrupted') ||
        errMsg.includes('malformed') ||
        errMsg.includes('no pages')
      ) {
        lastAiFailureStatus = 422
        lastAiFailureCode = 'UNREADABLE_UPLOADED_FILE'
        lastAiFailureMessage =
          'File PDF atau gambar tidak dapat dibaca (rusak, terproteksi password, atau tidak valid). Silakan pilih file soal lain yang utuh.'
      } else if (errMsg.includes('Timeout') || errMsg.includes('Waktu permintaan AI habis')) {
        lastAiFailureStatus = 504
        lastAiFailureCode = 'AI_ANALYSIS_TIMEOUT'
        lastAiFailureMessage =
          'Waktu pemrosesan AI habis karena dokumen cukup padat. Silakan coba klik Lanjutkan kembali.'
      } else if (errMsg.includes('429') || errMsg.includes('RESOURCE_EXHAUSTED')) {
        lastAiFailureStatus = 429
        lastAiFailureCode = 'AI_QUOTA_EXCEEDED'
        lastAiFailureMessage =
          'Kuota permintaan Gemini AI sedang penuh sementara. Tunggu beberapa detik lalu klik Lanjutkan kembali.'
      } else if (
        errMsg.includes('API_KEY_INVALID') ||
        errMsg.includes('403') ||
        errMsg.includes('PERMISSION_DENIED')
      ) {
        lastAiFailureStatus = 503
        lastAiFailureCode = 'GEMINI_API_KEY_INVALID'
        lastAiFailureMessage =
          'Konfigurasi GEMINI_API_KEY pada server tidak valid atau ditolak oleh layanan AI.'
      }
    }

    return res.status(lastAiFailureStatus).json({
      success: false,
      code: lastAiFailureCode,
      message:
        lastAiFailureMessage ||
        'Layanan analisis Gemini AI sedang tidak dapat merespons. Silakan coba klik Lanjutkan sekali lagi.',
    })
  } catch (error) {
    console.error('[Analyze Soal Unhandled Error]:', error?.message || error)
    res.status(500).json({
      success: false,
      code: 'ANALYZE_INTERNAL_ERROR',
      message: 'Gagal menganalisis soal di server. Silakan coba unggah ulang.',
    })
  }
})

// 4. Evaluasi & Periksa Jawaban Siswa dengan AI
app.post('/api/evaluate-answers', async (req, res) => {
  try {
    const { questions } = req.body || {}
    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ message: 'Daftar soal dan jawaban tidak valid.' })
    }

    if (ai) {
      try {
        const qaSummary = questions
          .map(
            (q, i) =>
              `${i + 1}. Soal: "${q.question}" | Kunci Referensi: "${q.correctAnswer}" | Jawaban Siswa: "${q.userAnswer}"`
          )
          .join('\n')

        const prompt = `Kamu adalah pemeriksa jawaban yang adil, bijak, dan ramah di EQuest.
Periksa apakah "Jawaban Siswa" sudah benar secara makna/konsep untuk masing-masing "Soal" (meskipun kata-katanya sedikit berbeda, huruf besar/kecil berbeda, atau sinonim yang setara, tetap anggap BENAR / true!). Jika jawaban kosong atau salah konsep, beri false dan tulis hint singkat yang sangat sederhana tanpa membocorkan jawaban langsung.

Daftar Soal & Jawaban:
${qaSummary}

Kembalikan HANYA JSON Array murni tanpa markdown:
[
  { "id": 1, "isCorrect": true, "hint": "Jawabanmu sudah tepat!" }
]`

        const response = await generateWithGeminiCascade(prompt, 10000)

        if (response.text) {
          const evalResults = parseAiJsonSafely(response.text)
          if (Array.isArray(evalResults)) {
            return res.json({
              success: true,
              source: 'gemini-live',
              model: response.model,
              evaluations: evalResults,
            })
          }
        }
      } catch (err) {
        console.warn('Evaluate answers AI fallback:', err.message)
      }
    }

    res.json({
      success: true,
      source: 'local-evaluator',
      evaluations: null,
    })
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    })
  }
})

// 5. Tanya AI tentang Soal Spesifik
app.post('/api/ask-question-ai', async (req, res) => {
  try {
    const { question, currentAnswer, userPrompt } = req.body || {}

    if (!userPrompt) {
      return res.status(400).json({ message: 'Pertanyaan pengguna harus diisi.' })
    }

    if (ai) {
      try {
        const prompt = `Kamu adalah teman belajar AI yang ramah dan jelas di EQuest.
Bantu siswa memahami soal berikut dengan Bahasa Indonesia yang sederhana, terstruktur, dan mudah dimengerti (jangan gunakan istilah pemrograman/SQL kecuali soalnya memang tentang itu):
Soal: ${question}
Kunci Jawaban: ${currentAnswer}
Pertanyaan siswa: "${userPrompt}"

Ketentuan format:
- Jelaskan konsep atau alasan langkahnya secara runtut (pisahkan paragraf atau langkah dengan baris baru agar tidak menumpuk).
- Jika menuliskan variabel atau rumus matematika, bungkus dengan \\( ... \\) untuk rumus sebaris atau \\[ ... \\] untuk rumus tersendiri pada baris baru (jangan menyisakan tanda $ mentah yang tidak berpasangan).`

        const response = await generateWithGeminiCascade(prompt, 10000)

        if (response.text) {
          return res.json({
            success: true,
            source: 'gemini-live',
            model: response.model,
            reply: response.text,
          })
        }
      } catch (aiErr) {
        console.warn('Ask AI fallback cepat:', aiErr.message)
      }
    }

    const simulatedReply = `Gampang kok! Untuk soal "${question}", jawaban yang tepat adalah "${currentAnswer}". Sederhananya, bayangkan konsep ini dari fungsi utamanya sehari-hari agar kamu langsung ingat kata kuncinya tanpa perlu menghafal kalimat panjang.`

    res.json({
      success: true,
      source: 'equest-instant-mentor',
      reply: simulatedReply,
    })
  } catch (error) {
    res.status(500).json({
      message: 'Gagal menjawab pertanyaan AI.',
      error: error.message,
    })
  }
})

// 6. Pemeriksaan Jawaban Umum (/api/grade)
app.post('/api/grade', upload.single('answerFile'), async (req, res) => {
  try {
    const { originalQuestion, studentAnswerText } = req.body
    const file = req.file

    if (!file && !studentAnswerText) {
      return res.status(400).json({
        message: 'Unggah file jawaban atau tuliskan jawabanmu terlebih dahulu.',
      })
    }

    if (ai) {
      try {
        const contents = [
          {
            text: `Evaluasi jawaban siswa untuk soal: "${originalQuestion || 'Soal latihan'}".
Jawaban siswa: "${studentAnswerText || 'Lihat lampiran'}".
Berikan JSON murni tanpa markdown: {"isCorrect": boolean, "score": number, "feedback": "umpan balik ramah dan sederhana", "correctionGuidance": "saran singkat"}`,
          },
        ]

        if (file) {
          contents.push({
            inlineData: {
              data: file.buffer.toString('base64'),
              mimeType: file.mimetype,
            },
          })
        }

        const response = await generateWithGeminiCascade(contents, 12000)

        if (response.text) {
          const cleanJson = response.text
            .replace(/```json/gi, '')
            .replace(/```/g, '')
            .trim()
          return res.json({
            success: true,
            source: 'gemini-live',
            model: response.model,
            evaluation: JSON.parse(cleanJson),
          })
        }
      } catch (aiErr) {
        console.warn('Grade fallback:', aiErr.message)
      }
    }

    res.json({
      success: true,
      source: 'equest-fast-grade',
      evaluation: {
        isCorrect: true,
        score: 80,
        feedback: 'Jawabanmu sudah menunjukkan pemahaman konsep yang baik!',
        correctionGuidance: 'Lanjutkan latihan untuk mempertahankan ketelitianmu.',
      },
    })
  } catch (error) {
    res.status(500).json({
      message: 'Gagal mengevaluasi jawaban.',
      error: error.message,
    })
  }
})

// 7. Penyimpanan & Pengambilan Progres Permanen Per Akun dari MySQL (Terlindungi JWT)
app.get('/api/account-data/:email', verifyAuthToken, async (req, res) => {
  try {
    const requestedEmail = decodeURIComponent(req.params.email || '')
      .trim()
      .toLowerCase()
    const authEmail = (req.auth?.email || '').trim().toLowerCase()

    if (!requestedEmail) {
      return res.status(400).json({ success: false, found: false, message: 'Email tidak valid.' })
    }
    if (requestedEmail !== authEmail) {
      return res.status(403).json({
        success: false,
        found: false,
        message: 'Akses ditolak: Anda hanya dapat mengakses data progres milik akun sendiri.',
      })
    }

    const result = await getAccountDataFromMysql(authEmail)
    if (result?.found) {
      return res.json({
        success: true,
        found: true,
        storage: 'mysql',
        data: result.data,
        streakInfo: result.streakInfo,
        premiumInfo: result.premiumInfo,
      })
    }
    return res.json({
      success: true,
      found: false,
      storage: 'mysql',
      streakInfo: result?.streakInfo || null,
      premiumInfo: result?.premiumInfo || null,
    })
  } catch (err) {
    console.error('GET /api/account-data MySQL error:', err.message)
    return res.status(500).json({
      success: false,
      found: false,
      message: 'Gagal memuat data progres akun dari MySQL.',
    })
  }
})

app.post('/api/account-data', verifyAuthToken, async (req, res) => {
  try {
    const { email, stats, tasks, history } = req.body || {}
    const authEmail = (req.auth?.email || '').trim().toLowerCase()
    const requestedEmail = (email || '').trim().toLowerCase()

    if (requestedEmail && requestedEmail !== authEmail) {
      return res.status(403).json({
        success: false,
        message: 'Akses ditolak: Anda hanya dapat mengubah data progres milik akun sendiri.',
      })
    }

    const saved = await saveAccountProgressToMysql(authEmail, { stats, tasks, history })
    return res.json({
      success: true,
      storage: 'mysql',
      streakInfo: saved.streakInfo,
      premiumInfo: saved.premiumInfo,
      authoritativeTickets: saved.authoritativeTickets,
    })
  } catch (err) {
    console.error('POST /api/account-data MySQL error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal menyimpan data progres akun ke MySQL.',
    })
  }
})

// 7A. Penghapusan Satu Tugas Milik Pengguna dari MySQL secara Aman & Atomik (Terlindungi JWT)
app.delete('/api/tasks/:taskId', verifyAuthToken, async (req, res) => {
  try {
    const authEmail = (req.auth?.email || '').trim().toLowerCase()
    const authUserId = Number(req.auth?.id)

    // Tolak segala upaya manipulasi kepemilikan melalui body atau query parameter
    const suppliedEmail = String(req.body?.email || req.query?.email || '')
      .trim()
      .toLowerCase()
    if (suppliedEmail && suppliedEmail !== authEmail) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN_ACCOUNT_SPOOF',
        message: 'Akses ditolak: Anda hanya boleh menghapus tugas milik akun Anda sendiri.',
      })
    }

    const suppliedUserId = req.body?.userId ?? req.query?.userId
    if (
      suppliedUserId !== undefined &&
      suppliedUserId !== null &&
      String(suppliedUserId).trim() !== '' &&
      Number(suppliedUserId) !== authUserId
    ) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN_ACCOUNT_SPOOF',
        message: 'Akses ditolak: User ID tidak sesuai dengan pemilik sesi login.',
      })
    }

    const result = await deleteUserTaskFromMysql(authEmail, req.params.taskId)
    if (!result.ok) {
      return res.status(result.status || 400).json({
        success: false,
        code: result.code,
        message: result.message,
      })
    }

    return res.json({
      success: true,
      storage: 'mysql',
      deletedTaskId: result.deletedTaskId,
      deletedTaskName: result.deletedTaskName,
      deletedQuestionCount: result.deletedQuestionCount,
      remainingCount: result.remainingCount,
      tasks: result.tasks,
      message: `Tugas "${result.deletedTaskName}" berhasil dihapus.`,
    })
  } catch (err) {
    console.error('DELETE /api/tasks/:taskId MySQL error:', err.message)
    return res.status(500).json({
      success: false,
      code: 'DB_DELETE_FAILED',
      message: 'Gagal menghapus tugas karena gangguan basis data. Data tugas Anda tetap aman.',
    })
  }
})

const PUBLIC_BADGE_DEFINITIONS = [
  { id: 'first_step', name: 'First Step', desc: 'Selesaikan 1 latihan pertama' },
  { id: 'task_explorer', name: 'Task Explorer', desc: 'Selesaikan 10 latihan tugas' },
  { id: 'streak_7', name: '7 Days Streak', desc: 'Belajar 7 hari berturut-turut' },
  {
    id: 'streak_30',
    name: '30 Days Consistency',
    desc: 'Pertahankan streak belajar 30 hari berturut-turut',
  },
  {
    id: 'streak_100',
    name: '100 Days Unstoppable',
    desc: 'Capai streak belajar 100 hari berturut-turut',
  },
  { id: 'problem_solver', name: 'Problem Solver', desc: 'Selesaikan 50 soal dengan benar' },
  { id: 'master_learner', name: 'Master Learner', desc: 'Selesaikan 100 soal dengan benar' },
  { id: 'grand_scholar', name: 'Grand Scholar', desc: 'Selesaikan 250 soal dengan benar' },
  { id: 'legend_1000', name: 'EQuest Legend', desc: 'Selesaikan 500 soal & raih 2.000 XP' },
  { id: 'curious_mind', name: 'Curious Mind', desc: 'Unggah 50 file soal untuk dipelajari' },
  { id: 'box_hunter', name: 'Blind Box Hunter', desc: 'Buka 15 Mystery Blind Box' },
  { id: 'figure_collector', name: 'Figure Collector', desc: 'Kumpulkan Figure 3D di Lemari Koleksi' },
]

function evaluatePublicBadgesServer(stats = {}) {
  const completedLatihan = stats.completedLatihan ?? (stats.soalSelesai > 0 ? 1 : 0)
  const streak = stats.streak ?? 0
  const soalSelesai = stats.soalSelesai ?? 0
  const filesUploaded = stats.filesUploaded ?? 0
  const openedBoxes = stats.openedBoxes ?? 0
  const figureCount = Number(stats.unlockedFiguresCount) || 0
  const xp = stats.xp ?? 0

  return PUBLIC_BADGE_DEFINITIONS.map((b) => {
    let unlocked = false
    if (b.id === 'first_step') unlocked = completedLatihan >= 1 || soalSelesai >= 1
    else if (b.id === 'task_explorer') unlocked = completedLatihan >= 10
    else if (b.id === 'streak_7') unlocked = streak >= 7
    else if (b.id === 'streak_30') unlocked = streak >= 30
    else if (b.id === 'streak_100') unlocked = streak >= 100
    else if (b.id === 'problem_solver') unlocked = soalSelesai >= 50
    else if (b.id === 'master_learner') unlocked = soalSelesai >= 100
    else if (b.id === 'grand_scholar') unlocked = soalSelesai >= 250
    else if (b.id === 'legend_1000') unlocked = soalSelesai >= 500 && xp >= 2000
    else if (b.id === 'curious_mind') unlocked = filesUploaded >= 50
    else if (b.id === 'box_hunter') unlocked = openedBoxes >= 15
    else if (b.id === 'figure_collector') unlocked = figureCount >= 3
    return { ...b, unlocked }
  })
}

// 7B. Leaderboard Publik Aman dari MySQL (Tanpa Mengirim Email / Data Pribadi)
app.get('/api/leaderboard', async (req, res) => {
  try {
    const viewer = await getOptionalAuthUser(req)
    const sorted = await buildSortedLeaderboardFromMysql(viewer?.email || '')
    const publicList = sorted.map(({ _email, ...publicFields }) => publicFields)
    return res.json({
      success: true,
      storage: 'mysql',
      leaderboard: publicList,
    })
  } catch (err) {
    console.error('Leaderboard MySQL error:', err.message)
    return res.status(500).json({
      success: false,
      leaderboard: [],
      message: 'Gagal memuat papan peringkat dari MySQL.',
    })
  }
})

// 7C. Profil Publik / Profil Sendiri Berdasarkan ID dari MySQL
app.get('/api/users/profile/:id', async (req, res) => {
  try {
    const targetUser = await findUserById(req.params.id)
    if (!targetUser) {
      return res.status(404).json({
        success: false,
        message: 'Profil pengguna tidak ditemukan.',
      })
    }

    const viewer = await getOptionalAuthUser(req)
    const targetEmail = normalizeEmail(targetUser.email)
    const isOwnProfile = Boolean(viewer?.email && normalizeEmail(viewer.email) === targetEmail)

    const db = getDbPool()
    const [stRows] = await db.query('SELECT * FROM `user_stats` WHERE `user_id` = ? LIMIT 1', [
      targetUser.id,
    ])
    const st = stRows[0] || {}
    const [figCntRows] = await db.query(
      'SELECT COUNT(*) AS c FROM `user_unlocked_figures` WHERE `user_id` = ?',
      [targetUser.id]
    )
    const [themeCntRows] = await db.query(
      'SELECT COUNT(*) AS c FROM `user_unlocked_themes` WHERE `user_id` = ?',
      [targetUser.id]
    )
    const [showcaseRows] = await db.query(
      `SELECT s.slot_index AS slotIndex, s.figure_id AS figureId
       FROM \`user_figure_showcase\` s
       INNER JOIN \`user_unlocked_figures\` uf
         ON uf.user_id = s.user_id AND uf.figure_id = s.figure_id
       WHERE s.user_id = ?
       ORDER BY s.slot_index ASC`,
      [targetUser.id]
    )

    let ownedFigureIds = undefined
    if (isOwnProfile) {
      const [ownedRows] = await db.query(
        'SELECT `figure_id` FROM `user_unlocked_figures` WHERE `user_id` = ? ORDER BY `id` ASC',
        [targetUser.id]
      )
      ownedFigureIds = ownedRows.map((r) => r.figure_id).filter(Boolean)
    }

    const showcase = [1, 2, 3].map((slotIndex) => {
      const found = showcaseRows.find((r) => Number(r.slotIndex) === slotIndex)
      return {
        slotIndex,
        figureId: found ? found.figureId : null,
      }
    })

    const xp = Number(st.xp) || 0
    const streak = Number(st.streak) || 0
    const soalSelesai = Number(st.soal_selesai) || 0
    const completedLatihan = Number(st.completed_latihan) || 0
    const filesUploaded = Number(st.files_uploaded) || 0
    const openedBoxes = Number(st.opened_boxes) || 0
    const unlockedFiguresCount = Number(figCntRows[0]?.c) || 0
    const unlockedThemesCount = Math.max(1, Number(themeCntRows[0]?.c) || 1)

    const sortedBoard = await buildSortedLeaderboardFromMysql(targetEmail)
    const rankEntry = sortedBoard.find((entry) => entry._email === targetEmail)
    const rank = rankEntry ? rankEntry.rank : '-'
    const level = Math.floor(xp / 100) + 1
    const evaluatedBadges = evaluatePublicBadgesServer({
      xp,
      streak,
      soalSelesai,
      completedLatihan,
      filesUploaded,
      openedBoxes,
      unlockedFiguresCount,
    })

    return res.json({
      success: true,
      storage: 'mysql',
      isOwnProfile,
      profile: {
        id: targetUser.id,
        name: targetUser.name || targetEmail.split('@')[0],
        avatar: normalizeAvatarId(targetUser.avatar),
        picture: null,
        createdAt: targetUser.createdAt || '2026',
        ...(isOwnProfile
          ? {
              email: targetEmail,
              provider: targetUser.provider || 'email',
            }
          : {}),
        rank,
        level,
        tierLabel: getRankTierServer(xp),
        showcase,
        ...(isOwnProfile ? { ownedFigureIds } : {}),
        stats: {
          xp,
          xpMonth: Number(st.xp_month) || 0,
          streak,
          soalSelesai,
          completedLatihan,
          openedBoxes,
          unlockedFiguresCount,
          unlockedThemesCount,
          badges: evaluatedBadges,
          unlockedBadgesCount: evaluatedBadges.filter((b) => b.unlocked).length,
          totalBadgesCount: evaluatedBadges.length,
        },
      },
    })
  } catch (err) {
    console.error('User profile MySQL error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal memuat profil pengguna dari MySQL.',
    })
  }
})

// ============================================================================
// ETALASE FIGUR PROFIL (3 SLOT, MILIK SENDIRI SAJA, TERVALIDASI MYSQL)
// ============================================================================
app.put('/api/profile/showcase', verifyAuthToken, async (req, res) => {
  try {
    const userId = Number(req.auth?.id || req.user?.id)
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Sesi autentikasi tidak valid.' })
    }

    const rawSlots = req.body?.slots
    if (!Array.isArray(rawSlots) || rawSlots.length > 3) {
      return res.status(400).json({
        success: false,
        message: 'Format etalase tidak valid. Maksimal 3 slot figur yang dapat dipajang.',
      })
    }

    const normalizedSlots = [null, null, null]
    for (let idx = 0; idx < rawSlots.length; idx += 1) {
      const entry = rawSlots[idx]
      if (entry === null || entry === undefined || entry === '') continue

      if (typeof entry === 'object') {
        const sIdx = Number(entry.slotIndex ?? idx + 1)
        if (!Number.isInteger(sIdx) || sIdx < 1 || sIdx > 3) {
          return res.status(400).json({
            success: false,
            message: 'Nomor slot etalase harus berada di antara 1 sampai 3.',
          })
        }
        const fid = entry.figureId
        normalizedSlots[sIdx - 1] =
          fid === null || fid === undefined || String(fid).trim() === ''
            ? null
            : String(fid).trim().slice(0, 64)
      } else {
        normalizedSlots[idx] = String(entry).trim().slice(0, 64) || null
      }
    }

    const nonEmptyIds = normalizedSlots.filter(Boolean)
    if (new Set(nonEmptyIds).size !== nonEmptyIds.length) {
      return res.status(400).json({
        success: false,
        message: 'Figur yang sama tidak dapat dipajang lebih dari satu slot sekaligus.',
      })
    }

    const db = getDbPool()
    if (nonEmptyIds.length > 0) {
      const [ownedRows] = await db.query(
        'SELECT `figure_id` FROM `user_unlocked_figures` WHERE `user_id` = ?',
        [userId]
      )
      const ownedSet = new Set(ownedRows.map((r) => r.figure_id))
      const unowned = nonEmptyIds.filter((fid) => !ownedSet.has(fid))
      if (unowned.length > 0) {
        return res.status(403).json({
          success: false,
          message: 'Kamu hanya dapat memajang figur yang sudah dimiliki di koleksi.',
        })
      }
    }

    const conn = await db.getConnection()
    try {
      await conn.beginTransaction()
      await conn.query('DELETE FROM `user_figure_showcase` WHERE `user_id` = ?', [userId])
      for (let i = 0; i < 3; i += 1) {
        const figId = normalizedSlots[i]
        if (figId) {
          await conn.query(
            'INSERT INTO `user_figure_showcase` (`user_id`, `slot_index`, `figure_id`) VALUES (?, ?, ?)',
            [userId, i + 1, figId]
          )
        }
      }
      await conn.commit()
    } catch (txErr) {
      await conn.rollback()
      throw txErr
    } finally {
      conn.release()
    }

    const showcase = [1, 2, 3].map((slotIndex) => ({
      slotIndex,
      figureId: normalizedSlots[slotIndex - 1],
    }))

    return res.json({
      success: true,
      message: 'Etalase Figur berhasil diperbarui.',
      showcase,
    })
  } catch (err) {
    console.error('Update showcase MySQL error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal menyimpan Etalase Figur ke database.',
    })
  }
})

// ============================================================================
// BLIND BOX AUTHORITATIVE BACKEND DRAW (TIDAK MENGUBAH PELUANG & ANTI-MANIPULASI)
// ============================================================================
let cachedServerFiguresCatalog = null
function resolveServerFiguresCatalogPath() {
  const primaryServerPath = path.resolve(__dirname, 'config', 'figureGlbMetadata.json')
  if (fs.existsSync(primaryServerPath)) {
    return primaryServerPath
  }

  const fallbackFrontendPath = path.resolve(__dirname, '..', 'src', 'utils', 'figureGlbMetadata.json')
  if (fs.existsSync(fallbackFrontendPath)) {
    return fallbackFrontendPath
  }

  const notFoundErr = new Error(
    'File katalog figur 3D (figureGlbMetadata.json) tidak ditemukan di server/config maupun src/utils.'
  )
  notFoundErr.code = 'FIGURE_CATALOG_NOT_FOUND'
  throw notFoundErr
}

function getServerFiguresCatalog() {
  if (!cachedServerFiguresCatalog) {
    const metaPath = resolveServerFiguresCatalogPath()
    const raw = JSON.parse(fs.readFileSync(metaPath, 'utf-8'))
    cachedServerFiguresCatalog = Object.values(raw.figures || {}).sort(
      (a, b) => Number(a.slotNumber || 0) - Number(b.slotNumber || 0)
    )
  }
  return cachedServerFiguresCatalog
}

const SERVER_SPECIAL_THEMES = [
  { id: 'apple', name: 'Merah Apel', ornamentLabel: 'Hiasan Apel Merah Lucu' },
  { id: 'strawberry', name: 'Pink Strawberry', ornamentLabel: 'Hiasan Buah Strawberry Manis' },
  { id: 'lemon', name: 'Kuning Lemon', ornamentLabel: 'Hiasan Irisan Lemon Segar' },
  { id: 'cherry', name: 'Merah Cherry', ornamentLabel: 'Hiasan Buah Cherry Lucu' },
  { id: 'watermelon', name: 'Segar Semangka', ornamentLabel: 'Hiasan Irisan Semangka Lucu' },
  { id: 'purple', name: 'Ungu Lavender', ornamentLabel: 'Hiasan Bunga Lavender' },
  { id: 'pink', name: 'Pink Sakura', ornamentLabel: 'Hiasan Bunga Sakura' },
  { id: 'mint', name: 'Hijau Mint', ornamentLabel: 'Hiasan Daun Mint' },
  { id: 'daisy', name: 'Kuning Daisy', ornamentLabel: 'Hiasan Bunga Daisy Lucu' },
  { id: 'cyber_navy', name: 'Cyber Mecha', ornamentLabel: 'Hiasan Sirkuit Futuristik' },
  { id: 'emerald_matrix', name: 'Emerald Gamer', ornamentLabel: 'Hiasan Hexa Tech Teal' },
  { id: 'crimson_shonen', name: 'Crimson Shonen', ornamentLabel: 'Hiasan Energi Geometris Merah' },
  { id: 'royal_galactic', name: 'Galactic Space', ornamentLabel: 'Hiasan Planet & Konstelasi' },
  { id: 'racing_car', name: 'Turbo Racing Mobil', ornamentLabel: 'Hiasan Mobil Sport & Bendera Balap' },
  { id: 'mecha_robot', name: 'Titanium Robot', ornamentLabel: 'Hiasan Kepala Robot & Roda Gigi' },
  { id: 'stealth_drift', name: 'Nitro Drift Mobil', ornamentLabel: 'Hiasan Mobil Drift & Speedometer' },
]

app.post('/api/blind-box/open', verifyAuthToken, async (req, res) => {
  const userId = Number(req.auth?.id || req.user?.id)
  if (!userId) {
    return res.status(401).json({ success: false, message: 'Sesi autentikasi tidak valid.' })
  }

  const db = getDbPool()
  const conn = await db.getConnection()
  try {
    await conn.beginTransaction()

    const [stRows] = await conn.query(
      'SELECT * FROM `user_stats` WHERE `user_id` = ? FOR UPDATE',
      [userId]
    )
    if (!stRows.length) {
      await conn.rollback()
      return res.status(404).json({ success: false, message: 'Data statistik pengguna tidak ditemukan.' })
    }

    const st = stRows[0]
    const currentTickets = Number(st.tickets) || 0
    if (currentTickets <= 0) {
      await conn.rollback()
      return res.status(400).json({
        success: false,
        message: 'Tiket kamu belum mencukupi. Selesaikan latihan soal untuk mendapatkan tiket!',
      })
    }

    const [figRows] = await conn.query(
      'SELECT `figure_id` FROM `user_unlocked_figures` WHERE `user_id` = ?',
      [userId]
    )
    const [themeRows] = await conn.query(
      'SELECT `theme_id` FROM `user_unlocked_themes` WHERE `user_id` = ?',
      [userId]
    )
    const unlockedFigureSet = new Set(figRows.map((r) => r.figure_id))
    const unlockedThemeSet = new Set(['blue', ...themeRows.map((r) => r.theme_id)])
    const hasMysteryBadge = Boolean(st.blind_box_badge_unlocked)

    const allFigures = getServerFiguresCatalog()
    const lockedFigures = allFigures.filter((f) => !unlockedFigureSet.has(f.id))
    const lockedThemes = SERVER_SPECIAL_THEMES.filter((t) => !unlockedThemeSet.has(t.id))

    // Pertahankan tepat 6 jenis hadiah & peluang seragam yang sama persis dengan sistem sebelumnya
    const basePool = [
      { type: 'xp', name: '+ 50 XP', xp: 50, icon: '⭐', desc: 'Bonus pengalaman belajar ekstra' },
      { type: 'xp', name: '+ 100 XP', xp: 100, icon: '🌟', desc: 'Hadiah XP besar untuk akselerasi peringkat' },
      { type: 'ticket', name: '+ 1 Tiket', tickets: 1, icon: '🎟️', desc: 'Tiket gratis untuk membuka Blind Box lagi' },
      { type: 'badge', name: 'Badge', icon: '🎖️', desc: 'Pencapaian pemburu misteri' },
      { type: 'theme', name: 'Tema Spesial', icon: '🎨', desc: 'Membuka tema latar berhias untuk website EQuest' },
      { type: 'figure', name: 'Figure Collection', icon: '🧸', desc: 'Miniatur koleksi figure 3D eksklusif di Lemari Koleksi' },
    ]

    const eligibleRewards = basePool.filter((r) => {
      if (r.type === 'figure') return lockedFigures.length > 0
      if (r.type === 'theme') return lockedThemes.length > 0
      if (r.type === 'badge') return !hasMysteryBadge
      return true
    })

    const wonReward = { ...eligibleRewards[crypto.randomInt(eligibleRewards.length)] }
    let nextTickets = currentTickets - 1
    let nextXp = Number(st.xp) || 0
    let nextXpMonth = Number(st.xp_month) || 0
    const nextOpenedBoxes = (Number(st.opened_boxes) || 0) + 1
    let nextBadgeUnlocked = hasMysteryBadge ? 1 : 0

    if (wonReward.type === 'figure') {
      const chosen = lockedFigures[crypto.randomInt(lockedFigures.length)]
      await conn.query(
        'INSERT IGNORE INTO `user_unlocked_figures` (`user_id`, `figure_id`) VALUES (?, ?)',
        [userId, chosen.id]
      )
      unlockedFigureSet.add(chosen.id)
      wonReward.figureId = chosen.id
      wonReward.figureName = chosen.name
      wonReward.figureCategory = chosen.category
      wonReward.figureRarity = chosen.rarity || 'Common'
      wonReward.name = `Figure: ${chosen.name}`
      wonReward.desc = chosen.desc
      wonReward.rarity = chosen.rarity || 'Common'
    } else if (wonReward.type === 'theme') {
      const chosenTheme = lockedThemes[crypto.randomInt(lockedThemes.length)]
      await conn.query(
        'INSERT IGNORE INTO `user_unlocked_themes` (`user_id`, `theme_id`) VALUES (?, ?)',
        [userId, chosenTheme.id]
      )
      unlockedThemeSet.add(chosenTheme.id)
      wonReward.themeId = chosenTheme.id
      wonReward.name = `Tema Spesial: ${chosenTheme.name}`
      wonReward.desc = `Tema "${chosenTheme.name}" dengan ${chosenTheme.ornamentLabel} kini terbuka dan bisa kamu aktifkan.`
      wonReward.rarity = 'Epic'
    } else if (wonReward.type === 'badge') {
      nextBadgeUnlocked = 1
      wonReward.rarity = 'Common'
    } else if (wonReward.xp) {
      nextXp += wonReward.xp
      nextXpMonth += wonReward.xp
      wonReward.rarity = wonReward.xp >= 100 ? 'Rare' : 'Common'
    } else if (wonReward.tickets) {
      nextTickets += wonReward.tickets
      wonReward.rarity = 'Rare'
    }

    await conn.query(
      `UPDATE \`user_stats\`
       SET \`tickets\` = ?, \`xp\` = ?, \`xp_month\` = ?, \`opened_boxes\` = ?, \`blind_box_badge_unlocked\` = ?
       WHERE \`user_id\` = ?`,
      [nextTickets, nextXp, nextXpMonth, nextOpenedBoxes, nextBadgeUnlocked, userId]
    )

    const rewardUid = `rw_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`
    const dateLabel = new Date().toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
    await conn.query(
      `INSERT INTO \`blind_box_rewards\` (
        \`user_id\`, \`reward_uid\`, \`reward_type\`, \`reward_name\`, \`reward_icon\`,
        \`reward_desc\`, \`xp_gained\`, \`tickets_gained\`, \`figure_id\`, \`theme_id\`,
        \`date_label\`, \`reward_payload_json\`, \`sort_order\`
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        userId,
        rewardUid,
        wonReward.type,
        wonReward.name,
        wonReward.icon || null,
        wonReward.desc || null,
        wonReward.xp || 0,
        wonReward.tickets || 0,
        wonReward.figureId || null,
        wonReward.themeId || null,
        dateLabel,
        JSON.stringify({ ...wonReward, id: rewardUid, date: dateLabel }),
      ]
    )

    await conn.commit()

    return res.json({
      success: true,
      reward: {
        ...wonReward,
        id: rewardUid,
        date: dateLabel,
      },
      stats: {
        tickets: nextTickets,
        xp: nextXp,
        xpMonth: nextXpMonth,
        openedBoxes: nextOpenedBoxes,
        blindBoxBadgeUnlocked: Boolean(nextBadgeUnlocked),
        unlockedFigures: Array.from(unlockedFigureSet),
        unlockedThemes: Array.from(unlockedThemeSet),
      },
    })
  } catch (err) {
    await conn.rollback().catch(() => {})
    console.error('[Blind Box Open Error] Gagal memproses pembukaan Blind Box:', {
      errorCode: err?.code || 'UNKNOWN',
      errno: err?.errno ?? null,
      sqlState: err?.sqlState || null,
      userId,
      message: err?.message || String(err),
    })
    return res.status(500).json({
      success: false,
      code: err?.code || 'BLIND_BOX_OPEN_FAILED',
      message: 'Gagal membuka Mystery Blind Box di server.',
    })
  } finally {
    conn.release()
  }
})

// Penanganan Error Global (Multer > 10MB & CORS Error)
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        success: false,
        code: 'FILE_TOO_LARGE',
        message: 'Ukuran file melebihi batas maksimal 10 MB.',
      })
    }
    return res.status(400).json({
      success: false,
      code: err.code,
      message: `Kesalahan unggah berkas: ${err.message}`,
    })
  }

  if (err?.message?.includes('CORS')) {
    return res.status(403).json({
      success: false,
      code: 'CORS_ORIGIN_DENIED',
      message: err.message,
    })
  }

  console.error('Unhandled Express Error:', err)
  return res.status(500).json({
    success: false,
    message: 'Terjadi kesalahan internal pada server EQuest.',
  })
})

async function startServer() {
  try {
    await ensureDatabaseSchema()
    await ensureDemoUserInDb()
    const diag = getSafeConnectionDiagnostics(getDbConnectionConfig())
    app.listen(PORT, HOST, () => {
      console.log(
        `Backend EQuest aktif di http://${HOST}:${PORT} (Env: ${diag.environment} | Storage: MySQL ${diag.host}:${diag.port}/${diag.database} | Model: ${GEMINI_MODEL})`
      )
    })
  } catch (err) {
    const diag = getSafeConnectionDiagnostics(getDbConnectionConfig())
    const guidance = isRailwayEnvironment()
      ? 'Periksa Railway Variables pada service backend (khususnya DB_HOST=${{MySQL.MYSQLHOST}}, DB_PORT=${{MySQL.MYSQLPORT}}, DB_USER=${{MySQL.MYSQLUSER}}, DB_PASSWORD=${{MySQL.MYSQLPASSWORD}}, dan DB_NAME=${{MySQL.MYSQLDATABASE}}) serta pastikan nama service MySQL sama persis.'
      : 'Pastikan MySQL Laragon / MariaDB lokal sudah aktif dan konfigurasi server/.env sudah sesuai.'

    console.error('[EQuest Startup Error] Gagal menghubungkan backend ke MySQL:', {
      errorCode: err?.code || 'UNKNOWN',
      errno: err?.errno ?? null,
      sqlState: err?.sqlState || null,
      errorMessage: err?.message || String(err),
      connection: diag,
      hint: guidance,
    })
    process.exit(1)
  }
}

startServer()
