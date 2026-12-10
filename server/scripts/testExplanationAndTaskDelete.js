import assert from 'node:assert/strict'
import getDbPool from '../config/database.js'
import { parseAiJsonSafely } from '../utils/questionParser.js'
import { deleteUserTaskFromMysql } from '../utils/streakService.js'
import {
  renderRichMathText,
  hasUnrenderedLatexArtifacts,
} from '../../src/utils/mathRenderer.js'

const API_BASE = process.env.TEST_API_BASE_URL || 'http://localhost:3000'
const pool = getDbPool()

function logPass(label, detail = '') {
  console.log(`  [PASS] ${label}${detail ? ` -> ${detail}` : ''}`)
}

// ============================================================================
// BAGIAN C.1 — PENGUJIAN RENDERING LATEX, SANITASI HTML, & PENJELASAN AI (A - E)
// ============================================================================
async function runLatexAndAiExplanationTests() {
  console.log('\n=== BAGIAN C.1: PENGUJIAN RENDERING LATEX & PENJELASAN AI (JENIS SOAL A - E) ===')

  // 1. Uji kasus nyata bug report: "$x$", "$y$", "$2x + 3y = 19.000$", serta tanda '$' yatim di akhir rumus!
  const bugReportRaw =
    'Kita gunakan metode eliminasi dan substitusi SPLDV. Misalkan buku tulis = $x$ dan pensil = $y$. Persamaan 1: $2x + 3y = 19.000$ dan Persamaan 2: 3x + 2y = 21.000$.'
  const bugRendered = renderRichMathText(bugReportRaw)
  assert.equal(
    hasUnrenderedLatexArtifacts(bugRendered),
    false,
    `Tidak boleh ada delimiter '$' mentah yang tersisa: ${bugRendered}`
  )
  assert.ok(bugRendered.includes('eq-math-inline'), 'Harus merender elemen inline math')
  assert.ok(!bugRendered.includes('$'), 'Tanda dolar LaTeX mentah harus bersih sepenuhnya')
  logPass('Kasus Bug Report ($x$, $y$, & trailing $ di akhir rumus)', 'Seluruh rumus ter-render rapi, 0 tanda $ mentah')

  // 2. Uji pecahan bersusun, akar, pangkat, integral, sigma, garis atas rata-rata, dan block math \[ ... \]
  const complexMathRaw = `Konsep yang Digunakan: Operasi aljabar dan kalkulus dasar.
\\[ \\frac{3}{4} + 2^{3} - \\sqrt{16} + \\sqrt[3]{27} = \\frac{3}{4} + 7 \\]
Rumus rata-rata: \\( \\bar{x} = \\frac{\\sum_{i=1}^{n} x_i}{n} \\) dan integral tentu \\( \\int_{0}^{2} 3x^2 \\, dx = 8 \\).`
  const complexRendered = renderRichMathText(complexMathRaw)
  assert.equal(hasUnrenderedLatexArtifacts(complexRendered), false, 'Tidak boleh ada LaTeX mentah pada rumus kompleks')
  assert.ok(complexRendered.includes('eq-math-block'), 'Block math \\[ ... \\] harus ter-render sebagai .eq-math-block')
  assert.ok(complexRendered.includes('eq-frac-num') && complexRendered.includes('eq-frac-den'), 'Pecahan harus memiliki pembilang & penyebut bersusun')
  assert.ok(complexRendered.includes('eq-sqrt-body'), 'Akar kuadrat/pangkat tiga harus memiliki garis akar')
  assert.ok(complexRendered.includes('eq-sup'), 'Pangkat harus menggunakan superscript')
  assert.ok(complexRendered.includes('eq-overline'), 'Rata-rata \\bar{x} harus memiliki garis atas')
  assert.ok(complexRendered.includes('∫') && complexRendered.includes('∑'), 'Simbol integral & sigma harus tampil')
  logPass('Rendering Pecahan, Pangkat, Akar, Integral, Sigma, & Block Math', 'Seluruh elemen struktur matematika tervalidasi')

  // 3. Uji keamanan parseAiJsonSafely terhadap single-backslash LaTeX di dalam JSON Gemini
  const trickyJsonFromAi = `[
    {
      "id": 1,
      "question": "Hitung nilai \\( \\frac{3}{4} \\times \\sqrt{16} \\)!",
      "correctAnswer": "\\( 3 \\)",
      "explanation": "Langkah Penyelesaian:\\n1. Hitung akar: \\[ \\sqrt{16} = 4 \\]\\n2. Kalikan pecahan: \\( \\frac{3}{4} \\times 4 = 3 \\neq 0 \\)."
    }
  ]`
  const parsedSafe = parseAiJsonSafely(trickyJsonFromAi)
  assert.equal(Array.isArray(parsedSafe) && parsedSafe.length, 1)
  assert.ok(parsedSafe[0].question.includes('\\frac{3}{4}'), '\\frac tidak boleh berubah menjadi form-feed \\x0Crac')
  assert.ok(parsedSafe[0].question.includes('\\times'), '\\times tidak boleh berubah menjadi tab \\times')
  assert.ok(parsedSafe[0].explanation.includes('\\neq'), '\\neq tidak boleh berubah menjadi newline')
  assert.equal(hasUnrenderedLatexArtifacts(renderRichMathText(parsedSafe[0].explanation)), false)
  logPass('Keamanan JSON Backslash LaTeX (parseAiJsonSafely)', '\\frac, \\times, \\sqrt, \\neq, \\(...\\), \\[...\\] utuh tanpa korupsi escape')

  // 4. Uji keamanan Sanitasi XSS pada teks biasa maupun di dalam rumus $...$
  const xssAttempt =
    'Penjelasan <script>alert("xss")</script> dengan rumus $<img src=x onerror=alert(1)> + x^2$'
  const xssRendered = renderRichMathText(xssAttempt)
  assert.ok(!xssRendered.includes('<script'), 'Tag <script> wajib di-escape')
  assert.ok(!xssRendered.includes('<img'), 'Tag <img> berbahaya di dalam rumus wajib di-escape')
  assert.ok(xssRendered.includes('&lt;script&gt;'), 'Karakter <script> harus ter-escape aman')
  assert.ok(xssRendered.includes('<sup class="eq-sup">2</sup>'), 'Format matematika x^2 tetap berfungsi setelah sanitasi')
  logPass('Sanitasi HTML Anti-XSS', 'Payload XSS ter-escape 100% tanpa merusak tag matematika')

  // 5. Uji Live Gemini AI (/api/analyze) pada 5 Jenis Soal (A - E)
  const liveScenarios = [
    {
      code: 'A (SPLDV Variabel, Eliminasi, & Substitusi)',
      text: `Sebuah toko menjual buku tulis dan pensil.
Harga 2 buku tulis dan 3 pensil adalah Rp19.000.
Harga 3 buku tulis dan 2 pensil adalah Rp21.000.
Tentukan harga satu buku tulis dan satu pensil!`,
      validateAnswer: (ans) => /5\.?000/.test(ans) && /3\.?000/.test(ans),
    },
    {
      code: 'B (Pecahan, Pangkat, Akar, & Operasi Campuran)',
      text: 'Hitunglah nilai dari operasi campuran berikut: (3/4 + 5/4) × 2^3 - √81!',
      validateAnswer: (ans) => /\b7\b/.test(ans),
    },
    {
      code: 'C (Soal Cerita dengan Perhitungan Bertahap)',
      text: 'Rina membeli sebuah tas seharga Rp250.000 yang sedang mendapat diskon 20%. Selain itu, Rina membayar ongkos kirim sebesar Rp15.000. Berapakah total uang yang harus dibayar Rina?',
      validateAnswer: (ans) => /215\.?000/.test(ans),
    },
    {
      code: 'D (Soal Non-Matematika Berbentuk Paragraf Konseptual)',
      text: 'Jelaskan mengapa proses fotosintesis pada tumbuhan hijau sangat penting bagi kelangsungan hidup makhluk hidup di bumi!',
      validateAnswer: (ans) => ans.length >= 10,
    },
    {
      code: 'E (Soal dengan Tabel Data & Rumus Rata-rata)',
      text: `Perhatikan tabel nilai ulangan matematika berikut:
| Siswa | Nilai |
| Andi | 75 |
| Budi | 85 |
| Citra | 80 |
| Dedi | 100 |
Gunakan rumus rata-rata x̄ = (∑x) / n untuk menghitung nilai rata-rata keempat siswa tersebut!`,
      validateAnswer: (ans) => /\b85\b/.test(ans),
    },
  ]

  for (const sc of liveScenarios) {
    let data = null
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const form = new FormData()
      form.append('questionText', sc.text)
      const res = await fetch(`${API_BASE}/api/analyze`, { method: 'POST', body: form })
      assert.equal(res.status, 200, `Soal ${sc.code}: HTTP status harus 200`)
      data = await res.json()
      if (Array.isArray(data.questions) && data.questions.length > 0) {
        break
      }
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 1500))
      }
    }

    assert.equal(data.success, true)
    assert.ok(
      Array.isArray(data.questions) && data.questions.length === 1,
      `Soal ${sc.code} harus menghasilkan 1 objek soal dari Gemini AI`
    )

    const q = data.questions[0]
    for (const [fieldName, fieldVal] of [
      ['question', q.question],
      ['correctAnswer', q.correctAnswer],
      ['explanation', q.explanation],
      ['exampleCode', q.exampleCode],
      ['exampleCaption', q.exampleCaption],
      ['memoryTip', q.memoryTip],
    ]) {
      const html = renderRichMathText(fieldVal, {
        inline: fieldName === 'correctAnswer' || fieldName === 'exampleCaption',
      })
      assert.equal(
        hasUnrenderedLatexArtifacts(html),
        false,
        `Soal ${sc.code} field "${fieldName}" masih menyisakan LaTeX mentah:\nRAW: ${fieldVal}\nHTML: ${html}`
      )
    }
    assert.ok(
      sc.validateAnswer(String(q.correctAnswer)),
      `Soal ${sc.code}: Jawaban akhir tidak sesuai perhitungan yang diharapkan -> "${q.correctAnswer}"`
    )
    assert.ok(String(q.explanation || '').trim().length >= 50, `Soal ${sc.code}: Penjelasan terlalu pendek/terpotong`)
    logPass(
      `Live AI & Render Matematika — Soal ${sc.code}`,
      `Jawaban: "${String(q.correctAnswer).slice(0, 65)}" | 0 LaTeX mentah`
    )
  }
}

// ============================================================================
// BAGIAN C.2 — PENGUJIAN FITUR HAPUS SOAL / TUGAS (SKENARIO A - F)
// ============================================================================
async function registerTempUser(name, email) {
  const res = await fetch(`${API_BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      email,
      password: 'PasswordQA123!',
    }),
  })
  assert.equal(res.status, 201, `Gagal registrasi akun uji ${email}`)
  return res.json()
}

async function runTaskDeletionScenarios() {
  console.log('\n=== BAGIAN C.2: PENGUJIAN FITUR HAPUS TUGAS & KEAMANAN MYSQL (SKENARIO A - F) ===')

  const [[beforeRow]] = await pool.query('SELECT COUNT(*) AS cnt FROM users')
  const initialUsersCount = Number(beforeRow.cnt)

  const ts = Date.now()
  const emailA = `qa.del.owner.${ts}@equest.test`
  const emailB = `qa.del.other.${ts}@equest.test`

  try {
    const userA = await registerTempUser(`QA Delete Owner ${ts}`, emailA)
    const userB = await registerTempUser(`QA Delete Other ${ts}`, emailB)
    const tokenA = userA.token
    const tokenB = userB.token

    // Siapkan data lengkap User A: XP=150, Tickets=5, Figure, Theme, History, dan 3 Tugas (1 tugas tunggal, 1 tugas multi-soal, 1 tugas cadangan)
    const taskA1Id = `task_a1_${ts}`
    const taskA2MultiId = `task_a2_multi_${ts}`
    const taskA3KeepId = `task_a3_keep_${ts}`
    const taskB1OtherId = `task_b1_other_${ts}`

    const seedARes = await fetch(`${API_BASE}/api/account-data`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({
        email: emailA,
        stats: {
          xp: 150,
          xpMonth: 150,
          tickets: 5,
          soalSelesai: 12,
          completedLatihan: 2,
          filesUploaded: 3,
          openedBoxes: 1,
          activeTheme: 'strawberry',
          unlockedFigures: ['star_fort'],
          unlockedThemes: ['blue', 'strawberry'],
          rewards: [
            { id: `rw_${ts}`, type: 'xp', name: '+50 XP Bonus', xp: 50, tickets: 0, date: '9 Des 2026' },
          ],
        },
        tasks: [
          {
            id: taskA1Id,
            name: 'Tugas_Salah_Upload.pdf',
            fileName: 'Tugas_Salah_Upload.pdf',
            fileSize: '120 KB',
            fileType: 'PDF',
            questionCount: 1,
            uploadDate: '9 Des 2026',
            status: 'Selesai',
            userScore: 100,
            questions: [{ id: 1, question: 'Berapa 5 + 5?', correctAnswer: '10', isCorrect: true }],
          },
          {
            id: taskA2MultiId,
            name: 'Paket_Multi_3_Soal.pdf',
            fileName: 'Paket_Multi_3_Soal.pdf',
            fileSize: '340 KB',
            fileType: 'PDF',
            questionCount: 3,
            uploadDate: '9 Des 2026',
            status: 'Sedang Dikerjakan',
            userScore: 0,
            questions: [
              { id: 1, question: 'Soal 1 dari 3', correctAnswer: 'A' },
              { id: 2, question: 'Soal 2 dari 3', correctAnswer: 'B' },
              { id: 3, question: 'Soal 3 dari 3', correctAnswer: 'C' },
            ],
          },
          {
            id: taskA3KeepId,
            name: 'Tugas_Tetap_Disimpan.pdf',
            fileName: 'Tugas_Tetap_Disimpan.pdf',
            fileSize: '210 KB',
            fileType: 'PDF',
            questionCount: 2,
            uploadDate: '9 Des 2026',
            status: 'Sedang Dikerjakan',
            userScore: 0,
            questions: [
              { id: 1, question: 'Soal simpan 1', correctAnswer: 'X' },
              { id: 2, question: 'Soal simpan 2', correctAnswer: 'Y' },
            ],
          },
        ],
        history: [
          {
            dateLabel: '9 Des 2026',
            dayName: 'Rabu',
            items: [
              {
                id: `hist_task_${ts}`,
                type: 'task',
                title: 'Menyelesaikan Tugas_Salah_Upload.pdf',
                subtitle: '1 soal | 1 benar',
                badgeText: '+10 XP',
                badgeClass: 'bg-[#E1F7E9] text-[#16A34A]',
                hasAction: true,
                taskId: taskA1Id,
              },
              {
                id: `hist_box_${ts}`,
                type: 'box',
                title: 'Membuka Blind Box',
                subtitle: 'Hadiah +50 XP',
                badgeText: '-1 Tiket',
                badgeClass: 'bg-[#DDF0FD] text-[#2D6BE4]',
                hasAction: false,
              },
            ],
          },
        ],
      }),
    })
    assert.equal(seedARes.status, 200)

    const seedBRes = await fetch(`${API_BASE}/api/account-data`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenB}`,
      },
      body: JSON.stringify({
        email: emailB,
        tasks: [
          {
            id: taskB1OtherId,
            name: 'Tugas_Rahasia_User_B.pdf',
            fileName: 'Tugas_Rahasia_User_B.pdf',
            questionCount: 1,
            uploadDate: '9 Des 2026',
            status: 'Sedang Dikerjakan',
            questions: [{ id: 1, question: 'Soal milik User B', correctAnswer: '42' }],
          },
        ],
      }),
    })
    assert.equal(seedBRes.status, 200)

    // --- SKENARIO B: Pengguna menekan Batal (tidak memanggil DELETE) -> Data tetap 3 tugas di MySQL ---
    const checkBeforeRes = await fetch(`${API_BASE}/api/account-data/${encodeURIComponent(emailA)}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    })
    const beforeData = await checkBeforeRes.json()
    assert.equal(beforeData.data.tasks.length, 3, 'Skenario B: Sebelum konfirmasi hapus, ke-3 tugas harus utuh')
    logPass('Skenario B (Pengguna membatalkan penghapusan)', 'Tidak ada request hapus dikirim, ke-3 tugas di MySQL tetap utuh')

    // --- SKENARIO A: Pengguna menghapus 1 tugas miliknya sendiri (taskA1Id) ---
    const delARes = await fetch(`${API_BASE}/api/tasks/${encodeURIComponent(taskA1Id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    })
    assert.equal(delARes.status, 200, 'Skenario A: DELETE tugas milik sendiri harus 200 OK')
    const delAData = await delARes.json()
    assert.equal(delAData.success, true)
    assert.equal(delAData.remainingCount, 2, 'Skenario A: Sisa tugas harus berkurang menjadi 2')
    assert.ok(!delAData.tasks.some((t) => String(t.id) === taskA1Id), 'Skenario A: taskA1Id harus hilang dari daftar')
    logPass('Skenario A (Hapus 1 tugas milik sendiri)', `Tugas "${delAData.deletedTaskName}" terhapus dari MySQL, sisa=${delAData.remainingCount}`)

    // --- SKENARIO C: Keamanan JWT & Kepemilikan (Tanpa Token, Hapus Tugas Akun Lain, & Manipulasi UserID/Email) ---
    const unauthRes = await fetch(`${API_BASE}/api/tasks/${encodeURIComponent(taskB1OtherId)}`, {
      method: 'DELETE',
    })
    assert.equal(unauthRes.status, 401, 'Skenario C1: Tanpa JWT harus ditolak 401')

    const crossDeleteRes = await fetch(`${API_BASE}/api/tasks/${encodeURIComponent(taskB1OtherId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    })
    assert.equal(crossDeleteRes.status, 403, 'Skenario C2: Menghapus tugas milik User B harus ditolak 403 Forbidden')

    const spoofEmailRes = await fetch(
      `${API_BASE}/api/tasks/${encodeURIComponent(taskA3KeepId)}?email=${encodeURIComponent(emailB)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenA}` },
      }
    )
    assert.equal(spoofEmailRes.status, 403, 'Skenario C3: Manipulasi parameter email akun lain harus ditolak 403')

    // Pastikan tugas User B sama sekali tidak terhapus di MySQL!
    const verifyBRes = await fetch(`${API_BASE}/api/account-data/${encodeURIComponent(emailB)}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    })
    const verifyBData = await verifyBRes.json()
    assert.equal(verifyBData.data.tasks.length, 1, 'Skenario C: Tugas milik User B harus tetap aman di MySQL')
    logPass('Skenario C (Proteksi JWT & Tolak Hapus Tugas Akun Lain)', 'Tanpa token=401, Tugas akun lain=403, Spoof email=403, Data User B 100% aman')

    // --- SKENARIO D: Refresh / Hydrate ulang dari MySQL + Verifikasi Perlindungan XP, Streak, Figure, Tema, & Riwayat ---
    const refreshARes = await fetch(`${API_BASE}/api/account-data/${encodeURIComponent(emailA)}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    })
    const refreshAData = await refreshARes.json()
    assert.equal(refreshAData.data.tasks.length, 2, 'Skenario D: Setelah refresh, tugas yang dihapus tetap tidak muncul')
    assert.ok(!refreshAData.data.tasks.some((t) => String(t.id) === taskA1Id))

    // Pastikan XP, Tiket, Streak, Koleksi Figure, Tema, dan Riwayat Belajar TIDAK terhapus/berkurang!
    assert.equal(refreshAData.data.stats.xp, 150, 'XP pengguna tidak boleh berkurang saat tugas dihapus')
    assert.equal(refreshAData.data.stats.tickets, 5, 'Tiket Blind Box tidak boleh berkurang')
    assert.ok(refreshAData.data.stats.streak >= 1, 'Streak pengguna harus tetap utuh')
    assert.ok(refreshAData.data.stats.unlockedFigures.includes('star_fort'), 'Koleksi figure harus tetap utuh')
    assert.ok(refreshAData.data.stats.unlockedThemes.includes('strawberry'), 'Koleksi tema harus tetap utuh')
    assert.equal(refreshAData.data.stats.rewards.length, 1, 'Log hadiah Blind Box harus tetap utuh')

    const histItemsAfter = refreshAData.data.history[0]?.items || []
    assert.equal(histItemsAfter.length, 2, 'Log riwayat belajar lainnya tidak boleh hilang')
    const unlinkedHist = histItemsAfter.find((it) => it.title.includes('Tugas_Salah_Upload.pdf'))
    assert.equal(unlinkedHist?.hasAction, false, 'Referensi tombol Lihat Hasil ke tugas yang dihapus harus diputus agar tidak yatim')
    assert.equal(unlinkedHist?.taskId, undefined, 'related_task_id pada riwayat tugas yang dihapus harus NULL (bebas orphan)')
    logPass('Skenario D (Refresh MySQL & Perlindungan Progres Akun)', 'Tugas tetap terhapus setelah refresh; XP=150, Tiket=5, Figure, Tema, & Riwayat aman 100%')

    // --- SKENARIO E: Menghapus 1 tugas yang memiliki beberapa soal (3 soal) ---
    const delMultiRes = await fetch(`${API_BASE}/api/tasks/${encodeURIComponent(taskA2MultiId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    })
    assert.equal(delMultiRes.status, 200, 'Skenario E: Hapus tugas multi-soal harus 200 OK')
    const delMultiData = await delMultiRes.json()
    assert.equal(delMultiData.deletedQuestionCount, 3, 'Skenario E: ke-3 soal di dalam tugas tersebut ikut ditangani')
    assert.equal(delMultiData.remainingCount, 1, 'Skenario E: Sisa tugas harus 1')
    assert.equal(String(delMultiData.tasks[0].id), taskA3KeepId, 'Skenario E: Tugas lain (taskA3KeepId) harus tetap utuh')
    assert.equal(delMultiData.tasks[0].questions.length, 2, 'Skenario E: Soal-soal pada tugas lain tetap utuh (2 soal)')
    logPass('Skenario E (Hapus tugas berisi beberapa soal)', 'Ke-3 soal dalam tugas tersebut terhapus bersih, tugas lain (2 soal) tetap utuh')

    // --- SKENARIO F: Kegagalan Database saat Penghapusan (Rollback Atomik & Konsistensi Data) ---
    let rollbackCalled = false
    let releaseCalled = false
    const failingMockPool = {
      async getConnection() {
        return {
          async beginTransaction() {},
          async query(sql) {
            if (sql.includes('FROM `users`')) {
              return [[{ id: userA.user.id, email: emailA }]]
            }
            if (sql.includes('FROM `user_tasks`') && sql.includes('FOR UPDATE')) {
              return [[{ id: 99999, user_id: userA.user.id, client_task_id: taskA3KeepId, name: 'Tugas_Tetap_Disimpan.pdf', question_count: 2 }]]
            }
            if (sql.startsWith('DELETE FROM `user_tasks`')) {
              throw new Error('SIMULATED_MYSQL_CONNECTION_LOST_DURING_DELETE')
            }
            return [[]]
          },
          async commit() {},
          async rollback() {
            rollbackCalled = true
          },
          release() {
            releaseCalled = true
          },
        }
      },
    }

    await assert.rejects(
      () => deleteUserTaskFromMysql(emailA, taskA3KeepId, { dbPool: failingMockPool }),
      /SIMULATED_MYSQL_CONNECTION_LOST_DURING_DELETE/,
      'Skenario F: Kegagalan query DELETE harus melempar error agar endpoint mengembalikan HTTP 500'
    )
    assert.equal(rollbackCalled, true, 'Skenario F: Transaksi MySQL wajib menjalankan ROLLBACK saat gagal')
    assert.equal(releaseCalled, true, 'Skenario F: Koneksi database wajib di-release kembali ke pool')

    // Pastikan taskA3KeepId di MySQL asli tetap aman 100%!
    const afterFailRes = await fetch(`${API_BASE}/api/account-data/${encodeURIComponent(emailA)}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    })
    const afterFailData = await afterFailRes.json()
    assert.equal(afterFailData.data.tasks.length, 1, 'Skenario F: Tugas di MySQL asli tetap konsisten & tidak hilang')
    assert.equal(String(afterFailData.data.tasks[0].id), taskA3KeepId)
    logPass('Skenario F (Penanganan Kegagalan Database & Rollback)', 'ROLLBACK dipanggil, koneksi dilepas, data MySQL tetap konsisten 100%')
  } finally {
    await pool.query('DELETE FROM users WHERE email IN (?, ?)', [emailA, emailB])
  }

  const [[afterRow]] = await pool.query('SELECT COUNT(*) AS cnt FROM users')
  assert.equal(
    Number(afterRow.cnt),
    initialUsersCount,
    'Lima akun asli di MySQL tidak boleh berubah sama sekali'
  )
  logPass('Konfirmasi Keamanan Data MySQL', `Seluruh ${initialUsersCount} akun asli di equest_db tetap utuh 100%`)
}

async function main() {
  try {
    await runLatexAndAiExplanationTests()
    await runTaskDeletionScenarios()
    console.log('\n✅ SELURUH PENGUJIAN BAGIAN C.1 (PENJELASAN AI & LATEX) DAN BAGIAN C.2 (HAPUS TUGAS A-F) LULUS 100%!\n')
  } finally {
    await pool.end()
  }
}

main().catch((err) => {
  console.error('\n❌ PENGUJIAN GAGAL:', err)
  process.exit(1)
})
