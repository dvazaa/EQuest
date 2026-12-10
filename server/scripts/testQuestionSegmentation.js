import assert from 'node:assert/strict'
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import getDbPool from '../config/database.js'
import {
  segmentQuestionsFromText as backendSegment,
  normalizeAiAnalyzedQuestions,
} from '../utils/questionParser.js'
import { segmentQuestionsFromText as frontendSegment } from '../../src/utils/questionParser.js'

// Hook ringan Node.js ESM agar modul frontend src/ (yang mengimpor aset gambar Vite atau path tanpa .js) dapat diuji langsung secara native
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context)
    } catch (err) {
      if (
        (specifier.startsWith('./') || specifier.startsWith('../')) &&
        context.parentURL &&
        !/\.[a-z0-9]+$/i.test(specifier)
      ) {
        const candidateUrl = new URL(`${specifier}.js`, context.parentURL)
        if (fs.existsSync(fileURLToPath(candidateUrl))) {
          return nextResolve(candidateUrl.href, context)
        }
      }
      throw err
    }
  },
  load(url, context, nextLoad) {
    if (/\.(?:png|jpe?g|webp|gif|svg)(?:\?.*)?$/i.test(url)) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `export default ${JSON.stringify(url)};`,
      }
    }
    return nextLoad(url, context)
  },
})

const {
  buildQuestionsFromText,
  generateQuestionObject,
  applyUserAnswersToQuestions,
  evaluateSingleAnswer,
} = await import('../../src/utils/equestState.js')

const pool = getDbPool()

const API_BASE = process.env.TEST_API_BASE_URL || 'http://localhost:3000'

// ============================================================================
// 5 SKENARIO UJI REGRESI WAJIB (TES A - TES E)
// ============================================================================

const TES_A_SPLDV = `Sebuah toko menjual buku tulis dan pensil.
Harga 2 buku tulis dan 3 pensil adalah Rp19.000.
Harga 3 buku tulis dan 2 pensil adalah Rp21.000.
Tentukan harga satu buku tulis dan satu pensil!`

const TES_B_LONG_STORY = `Pada liburan semester ini, Koperasi Mahasiswa mengadakan bazar buku edukasi selama tiga hari berturut-turut di aula kampus. Pada hari pertama, panitia berhasil menjual 45 eksemplar buku dengan harga rata-rata Rp40.000 per buku.

Memasuki hari kedua, jumlah pengunjung meningkat sehingga koperasi berhasil menjual 60 eksemplar buku dengan harga rata-rata Rp35.000 per buku. Namun untuk operasional stan selama dua hari tersebut, panitia mengeluarkan biaya sewa perlengkapan sebesar Rp350.000.

Berdasarkan seluruh informasi di atas, hitunglah total pendapatan bersih yang diperoleh Koperasi Mahasiswa selama dua hari pelaksanaan bazar tersebut!`

const TES_C_SUBQUESTIONS = `1. Diketahui dua buah fungsi aljabar pada bilangan real yaitu f(x) = 2x + 4 dan g(x) = x - 1.
a. Tentukan rumus fungsi penjumlahan (f + g)(x)!
b. Tentukan rumus fungsi pengurangan (f - g)(x)!
c. Hitunglah nilai dari (f + g)(3)!`

const TES_D_MULTIPLE_QUESTIONS = `1. Sebuah taman berbentuk persegi panjang memiliki panjang 15 meter dan lebar 8 meter. Hitunglah luas taman tersebut!
2. Jelaskan perbedaan utama antara Primary Key dan Foreign Key dalam basis data relasional!
3. Sebuah kereta api melaju menempuh jarak 180 km dalam waktu 3 jam dengan kelajuan tetap. Berapakah kelajuan rata-rata kereta api tersebut dalam satuan km/jam?`

const TES_E_TABLE_AND_FORMULA = `Perhatikan tabel hasil pengukuran massa panen apel pada 4 kebun percobaan berikut ini:
| Kebun | Massa Panen (kg) |
| 1 | 24 |
| 2 | 30 |
| 3 | 28 |
| 4 | 38 |

Gunakan rumus rata-rata aritmetika:
x̄ = (∑x) / n
dengan ∑x adalah jumlah seluruh data dan n adalah banyaknya kebun.

Berdasarkan data tabel dan rumus di atas, tentukan rata-rata massa panen apel per kebun!`

const TES_E2_SPACE_TABLE_ROWS = `Sebuah laboratorium mencatat data suhu larutan pada percobaan pemanasan berikut:
1   Larutan A   28
2   Larutan B   32
3   Larutan C   36
Gunakan rumus rata-rata T = (T1 + T2 + T3) / 3 untuk menentukan suhu rata-rata ketiga larutan tersebut!`

function logPass(label, detail = '') {
  console.log(`  [PASS] ${label}${detail ? ` -> ${detail}` : ''}`)
}

async function runDeterministicParserTests() {
  console.log('\n=== 1. PENGUJIAN PARSER DETERMINISTIK & NORMALISASI AI (TES A - TES E) ===')

  // --- TES A ---
  const segABack = backendSegment(TES_A_SPLDV)
  const segAFront = frontendSegment(TES_A_SPLDV)
  const builtA = buildQuestionsFromText(TES_A_SPLDV)
  assert.equal(segABack.length, 1, 'Tes A backend harus menghasilkan tepat 1 soal')
  assert.equal(segAFront.length, 1, 'Tes A frontend harus menghasilkan tepat 1 soal')
  assert.equal(builtA.length, 1, 'Tes A buildQuestionsFromText harus menghasilkan tepat 1 objek soal')
  for (const sentence of [
    'Sebuah toko menjual buku tulis dan pensil.',
    'Harga 2 buku tulis dan 3 pensil adalah Rp19.000.',
    'Harga 3 buku tulis dan 2 pensil adalah Rp21.000.',
    'Tentukan harga satu buku tulis dan satu pensil!',
  ]) {
    assert.ok(
      builtA[0].question.includes(sentence),
      `Tes A kehilangan kalimat: "${sentence}"`
    )
  }
  assert.ok(
    evaluateSingleAnswer('Harga buku tulis Rp5.000 dan pensil Rp3.000', builtA[0].correctAnswer, builtA[0].question),
    'Tes A solver lokal harus mengenali jawaban benar Rp5.000 dan Rp3.000'
  )
  assert.ok(
    !evaluateSingleAnswer('Harga buku tulis Rp5.000 dan pensil Rp9.000', builtA[0].correctAnswer, builtA[0].question),
    'Tes A evaluator lokal harus menolak jawaban angka yang salah'
  )

  // Simulasi kasus buruk OCR Gambar/PDF bila LLM memecah tiap kalimat SPLDV menjadi 4 objek tanpa originalQuestionText
  const simulatedOverSplitOcrA = normalizeAiAnalyzedQuestions(
    [
      { question: 'Sebuah toko menjual buku tulis dan pensil.', correctAnswer: '-', explanation: '-' },
      { question: 'Harga 2 buku tulis dan 3 pensil adalah Rp19.000.', correctAnswer: '-', explanation: '-' },
      { question: 'Harga 3 buku tulis dan 2 pensil adalah Rp21.000.', correctAnswer: '-', explanation: '-' },
      {
        question: 'Tentukan harga satu buku tulis dan satu pensil!',
        correctAnswer: 'Buku tulis Rp5.000, pensil Rp3.000',
        explanation: 'Eliminasi dan substitusi.',
      },
    ],
    ''
  )
  assert.equal(
    simulatedOverSplitOcrA.length,
    1,
    'Tes A normalizer OCR harus menyatukan 4 kalimat yang terpecah menjadi 1 soal utuh'
  )
  assert.ok(simulatedOverSplitOcrA[0].question.includes('Sebuah toko menjual buku tulis dan pensil.'))
  assert.ok(simulatedOverSplitOcrA[0].question.includes('Tentukan harga satu buku tulis dan satu pensil!'))
  logPass('Tes A (Satu soal banyak kalimat / SPLDV)', `1 soal utuh (${builtA[0].question.split('\n').length} baris terjaga), Jawaban lokal: "${builtA[0].correctAnswer}"`)

  // --- TES B ---
  const segBBack = backendSegment(TES_B_LONG_STORY)
  const builtB = buildQuestionsFromText(TES_B_LONG_STORY)
  assert.equal(segBBack.length, 1, 'Tes B cerita multi-paragraf harus menghasilkan tepat 1 soal')
  assert.equal(builtB.length, 1, 'Tes B frontend harus menghasilkan tepat 1 soal')
  assert.ok(builtB[0].question.includes('45 eksemplar buku'))
  assert.ok(builtB[0].question.includes('Rp350.000'))
  assert.ok(builtB[0].question.includes('hitunglah total pendapatan bersih'))
  logPass('Tes B (Satu soal cerita panjang multi-paragraf)', '1 soal utuh, seluruh 3 paragraf & angka terjaga')

  // --- TES C ---
  const segCBack = backendSegment(TES_C_SUBQUESTIONS)
  const builtC = buildQuestionsFromText(TES_C_SUBQUESTIONS)
  assert.equal(segCBack.length, 1, 'Tes C nomor tunggal dengan subpertanyaan a, b, c harus tetap 1 soal')
  assert.equal(builtC.length, 1, 'Tes C frontend harus tetap 1 soal')
  assert.ok(builtC[0].question.includes('f(x) = 2x + 4'))
  assert.ok(builtC[0].question.includes('a. Tentukan rumus fungsi penjumlahan'))
  assert.ok(builtC[0].question.includes('b. Tentukan rumus fungsi pengurangan'))
  assert.ok(builtC[0].question.includes('c. Hitunglah nilai dari (f + g)(3)!'))

  // Simulasi OCR jika LLM memecah stem + a + b + c menjadi 4 objek terpisah tanpa originalQuestionText
  const simulatedOverSplitOcrC = normalizeAiAnalyzedQuestions(
    [
      { question: 'Diketahui dua buah fungsi aljabar f(x) = 2x + 4 dan g(x) = x - 1.', correctAnswer: '-' },
      { question: 'a. Tentukan rumus fungsi penjumlahan (f + g)(x)!', correctAnswer: 'a. 3x + 3' },
      { question: 'b. Tentukan rumus fungsi pengurangan (f - g)(x)!', correctAnswer: 'b. x + 5' },
      { question: 'c. Hitunglah nilai dari (f + g)(3)!', correctAnswer: 'c. 12' },
    ],
    ''
  )
  assert.equal(simulatedOverSplitOcrC.length, 1, 'Tes C normalizer OCR harus menyatukan subbagian a, b, c ke soal induknya')
  assert.ok(simulatedOverSplitOcrC[0].correctAnswer.includes('3x + 3'))
  assert.ok(simulatedOverSplitOcrC[0].correctAnswer.includes('12'))
  logPass('Tes C (Satu nomor soal dengan subpertanyaan a, b, c)', '1 soal utuh beserta subbagian a, b, dan c')

  // --- TES D ---
  const segDBack = backendSegment(TES_D_MULTIPLE_QUESTIONS)
  const builtD = buildQuestionsFromText(TES_D_MULTIPLE_QUESTIONS)
  assert.equal(segDBack.length, 3, 'Tes D tiga nomor soal berbeda harus menghasilkan tepat 3 soal')
  assert.equal(builtD.length, 3, 'Tes D frontend harus menghasilkan tepat 3 soal')
  assert.ok(builtD[0].question.includes('panjang 15 meter') && builtD[0].question.includes('Hitunglah luas taman'))
  assert.ok(builtD[1].question.includes('Primary Key dan Foreign Key'))
  assert.ok(builtD[2].question.includes('180 km dalam waktu 3 jam') && builtD[2].question.includes('Berapakah kelajuan rata-rata'))
  logPass('Tes D (Beberapa soal berbeda bernomor 1, 2, 3)', '3 soal terpisah secara akurat (kalimat ganda di dalam masing-masing nomor tetap utuh)')

  // --- TES E ---
  const segEBack = backendSegment(TES_E_TABLE_AND_FORMULA)
  const builtE = buildQuestionsFromText(TES_E_TABLE_AND_FORMULA)
  const segE2Back = backendSegment(TES_E2_SPACE_TABLE_ROWS)
  assert.equal(segEBack.length, 1, 'Tes E soal dengan tabel pipe & rumus harus menghasilkan tepat 1 soal')
  assert.equal(builtE.length, 1, 'Tes E frontend harus menghasilkan tepat 1 soal')
  assert.equal(segE2Back.length, 1, 'Tes E2 soal dengan tabel baris bernomor spasi & rumus harus tetap 1 soal')
  assert.ok(builtE[0].question.includes('| Kebun | Massa Panen (kg) |'))
  assert.ok(builtE[0].question.includes('x̄ = (∑x) / n'))
  assert.ok(builtE[0].question.includes('tentukan rata-rata massa panen apel'))
  logPass('Tes E (Soal dengan tabel data & rumus matematika)', '1 soal utuh, tabel & rumus x̄ = (∑x) / n terjaga lengkap')

  // Pengujian jawaban multi-baris untuk 1 soal utuh
  const appliedSubAnswers = applyUserAnswersToQuestions(
    builtC,
    'a. 3x + 3\nb. x + 5\nc. 12'
  )
  assert.equal(appliedSubAnswers.length, 1)
  assert.equal(appliedSubAnswers[0].userAnswer, 'a. 3x + 3\nb. x + 5\nc. 12')
  logPass('Pemetaan Jawaban Multi-baris (applyUserAnswersToQuestions)', 'Jawaban multi-baris a/b/c tidak terpotong pada soal tunggal')
}

async function postAnalyzeText(label, questionText, expectedCount) {
  const form = new FormData()
  form.append('questionText', questionText)

  const res = await fetch(`${API_BASE}/api/analyze`, {
    method: 'POST',
    body: form,
  })
  assert.equal(res.status, 200, `${label}: HTTP status /api/analyze harus 200`)
  const data = await res.json()
  assert.equal(data.success, true, `${label}: response.success harus true`)

  const questions = Array.isArray(data.questions)
    ? data.questions
    : (data.segmentedTexts || []).map((seg, idx) => generateQuestionObject(seg, idx))

  assert.equal(
    questions.length,
    expectedCount,
    `${label}: Diharapkan ${expectedCount} soal dari /api/analyze, tetapi mendapat ${questions.length}`
  )
  logPass(
    `Live API /api/analyze — ${label}`,
    `source=${data.source}${data.model ? ` (${data.model})` : ''}, jumlah soal=${questions.length}`
  )
  return { data, questions }
}

async function runLiveBackendAndMysqlTests() {
  console.log('\n=== 2. PENGUJIAN LIVE GEMINI AI (/api/analyze), PENILAIAN AI, & MYSQL ROUND-TRIP ===')

  const healthRes = await fetch(`${API_BASE}/api/health`)
  assert.equal(healthRes.status, 200, 'Endpoint /api/health harus aktif')
  const health = await healthRes.json()
  assert.equal(health.database?.connected, true, 'MySQL equest_db harus terhubung')
  logPass('Koneksi Backend & MySQL equest_db', `primaryStorage=${health.primaryStorage}, model=${health.model}`)

  // Uji kelima skenario langsung ke endpoint live POST /api/analyze
  const resA = await postAnalyzeText('Tes A (SPLDV 4 Kalimat)', TES_A_SPLDV, 1)
  assert.ok(resA.questions[0].question.includes('Sebuah toko menjual buku tulis dan pensil.'))
  assert.ok(resA.questions[0].question.includes('Harga 2 buku tulis dan 3 pensil adalah Rp19.000.'))
  assert.ok(resA.questions[0].question.includes('Harga 3 buku tulis dan 2 pensil adalah Rp21.000.'))
  assert.ok(resA.questions[0].question.includes('Tentukan harga satu buku tulis dan satu pensil!'))

  const resB = await postAnalyzeText('Tes B (Cerita Panjang Multi-Paragraf)', TES_B_LONG_STORY, 1)
  assert.ok(resB.questions[0].question.includes('Koperasi Mahasiswa'))
  assert.ok(resB.questions[0].question.includes('hitunglah total pendapatan bersih'))

  const resC = await postAnalyzeText('Tes C (Satu Nomor dengan Subpertanyaan a, b, c)', TES_C_SUBQUESTIONS, 1)
  assert.ok(resC.questions[0].question.includes('a.'))
  assert.ok(resC.questions[0].question.includes('b.'))
  assert.ok(resC.questions[0].question.includes('c.'))

  const resD = await postAnalyzeText('Tes D (Tiga Nomor Soal Berbeda 1, 2, 3)', TES_D_MULTIPLE_QUESTIONS, 3)
  assert.equal(resD.questions.length, 3)
  assert.notEqual(
    resD.questions[0].correctAnswer,
    resD.questions[1].correctAnswer,
    'Tes D tiap nomor soal harus memiliki kunci jawaban AI masing-masing yang berbeda'
  )

  const resE = await postAnalyzeText('Tes E (Soal dengan Tabel & Rumus)', TES_E_TABLE_AND_FORMULA, 1)
  assert.ok(resE.questions[0].question.includes('x̄ = (∑x) / n'))

  // Uji regresi penilaian AI (/api/evaluate-answers) dan tutor chat (/api/ask-question-ai) sesuai kontrak JSON frontend
  const questionsForEval = applyUserAnswersToQuestions(
    resA.questions,
    'Harga 1 buku tulis adalah Rp5.000 dan harga 1 pensil adalah Rp3.000'
  )
  const evalRes = await fetch(`${API_BASE}/api/evaluate-answers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ questions: questionsForEval }),
  })
  assert.equal(evalRes.status, 200, '/api/evaluate-answers harus merespons 200')
  const evalData = await evalRes.json()
  assert.equal(evalData.success, true)
  if (Array.isArray(evalData.evaluations) && evalData.evaluations.length > 0) {
    assert.equal(evalData.evaluations.length, 1, 'Evaluasi AI untuk SPLDV harus menilai tepat 1 item soal')
    assert.equal(evalData.evaluations[0].isCorrect, true, 'Jawaban Rp5.000 dan Rp3.000 harus dinilai benar oleh AI')
    logPass('Live Penilaian AI (/api/evaluate-answers)', `1 item dinilai benar, hint: "${String(evalData.evaluations[0].hint || '').slice(0, 70)}"`)
  } else {
    assert.equal(questionsForEval[0].isCorrect, true, 'Fallback lokal harus tetap menilai jawaban benar')
    logPass('Live Penilaian AI (/api/evaluate-answers)', 'Mode fallback evaluator lokal aktif & akurat tanpa error')
  }

  const askRes = await fetch(`${API_BASE}/api/ask-question-ai`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question: resA.questions[0].question,
      currentAnswer: resA.questions[0].correctAnswer,
      userPrompt: 'Mengapa kita mengalikan persamaan pertama dengan 3 dan persamaan kedua dengan 2?',
    }),
  })
  assert.equal(askRes.status, 200, '/api/ask-question-ai harus merespons 200')
  const askData = await askRes.json()
  assert.equal(askData.success, true)
  assert.ok(String(askData.reply || '').trim().length > 15)
  logPass('Live Tutor AI Pembahasan (/api/ask-question-ai)', `Balasan diterima (${askData.reply.length} karakter)`)

  // Uji penyimpanan & pembacaan tugas soal multi-kalimat ke MySQL (user_tasks) tanpa menyentuh akun pengguna asli
  const [[beforeCountRow]] = await pool.query('SELECT COUNT(*) AS cnt FROM users')
  const initialUserCount = Number(beforeCountRow.cnt)
  const tempEmail = `qa.spldv.${Date.now()}@equest.test`

  try {
    const regRes = await fetch(`${API_BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'QA Regression Tester',
        email: tempEmail,
        password: 'PasswordQA123!',
      }),
    })
    assert.equal(regRes.status, 201, 'Registrasi akun uji sementara harus berhasil')
    const regData = await regRes.json()
    const token = regData.token
    assert.ok(token, 'JWT token akun uji harus tersedia')

    const taskId = Date.now()
    const newTaskPayload = {
      id: taskId,
      name: 'Soal: Sebuah toko menjual buku tulis dan pen...',
      fileName: 'Soal: Sebuah toko menjual buku tulis dan pen...',
      fileSize: '1 KB',
      fileType: 'TEKS',
      rawQuestionText: TES_A_SPLDV,
      questionCount: resA.questions.length,
      uploadDate: '9 Des 2026',
      status: 'Sedang Dikerjakan',
      remainingAttempts: 2,
      questions: resA.questions,
      userScore: 0,
    }

    const saveRes = await fetch(`${API_BASE}/api/account-data`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        email: tempEmail,
        tasks: [newTaskPayload],
      }),
    })
    assert.equal(saveRes.status, 200, 'Penyimpanan tugas SPLDV ke MySQL harus berhasil')

    const loadRes = await fetch(`${API_BASE}/api/account-data/${encodeURIComponent(tempEmail)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    assert.equal(loadRes.status, 200, 'Pengambilan tugas dari MySQL harus berhasil')
    const loadData = await loadRes.json()
    const savedTasks = loadData?.data?.tasks || []
    assert.equal(savedTasks.length, 1, 'Harus ada tepat 1 tugas tersimpan')
    assert.equal(savedTasks[0].questionCount, 1, 'questionCount di MySQL harus 1 (bukan 4)')
    assert.equal(savedTasks[0].questions.length, 1, 'questions.length di MySQL harus 1 (bukan 4)')
    assert.equal(savedTasks[0].questions[0].question, TES_A_SPLDV.trim(), 'Seluruh 4 kalimat soal SPLDV di MySQL harus utuh 100%')
    logPass('MySQL Round-Trip Persistence (user_tasks)', 'questionCount=1, keempat kalimat soal SPLDV tersimpan & terbaca utuh 100%')
  } finally {
    await pool.query('DELETE FROM users WHERE email = ?', [tempEmail])
  }

  const [[afterCountRow]] = await pool.query('SELECT COUNT(*) AS cnt FROM users')
  assert.equal(
    Number(afterCountRow.cnt),
    initialUserCount,
    'Jumlah akun pengguna asli di MySQL tidak boleh berubah setelah pengujian'
  )
  logPass('Integritas Data Pengguna MySQL', `Jumlah akun tetap utuh (${initialUserCount} akun asli tidak tersentuh)`)
}

async function main() {
  try {
    await runDeterministicParserTests()
    await runLiveBackendAndMysqlTests()
    console.log('\n✅ SELURUH PENGUJIAN REGRESI PEMISAHAN SOAL (TES A - TES E, LIVE AI, & MYSQL) LULUS 100%!\n')
  } finally {
    await pool.end()
  }
}

main().catch((err) => {
  console.error('\n❌ PENGUJIAN GAGAL:', err)
  process.exit(1)
})
