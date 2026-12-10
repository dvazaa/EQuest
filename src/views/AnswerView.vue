<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Navbar from '../components/Navbar.vue'
import MathRichText from '../components/MathRichText.vue'
import {
  API_BASE_URL,
  getAuthHeaders,
  getCurrentUser,
  getUserStats,
  getUserTasks,
  saveUserStats,
  updateTask,
  DEFAULT_DATABASE_QUESTIONS,
} from '../utils/equestState'

const route = useRoute()
const router = useRouter()

const taskId = route.query.id || route.query.taskId || '1'
const viewMode = ref(route.query.mode || 'eval') // 'study' | 'eval' | 'score'
const activeTab = ref('all') // 'all' | 'correct' | 'wrong'

const currentUser = ref(null)
const tasks = ref([])
const questions = ref([])
const remainingAttempts = ref(2)
const isEditing = ref(false)
const correctionInputs = ref({})

const isLoadingEvaluation = ref(false)
const isRetryingAi = ref(false)
const isRevealingKey = ref(false)
const isFinalizing = ref(false)
const showRevealConfirmModal = ref(false)
const actionError = ref('')
const finalizedNotice = ref('')

const evaluationState = ref({
  evaluated: false,
  finalized: false,
  keyRevealed: false,
  remainingAttempts: 2,
  earnedXp: 0,
  earnedTickets: 0,
  userScore: 0,
})

function syncCorrectionInputsFromQuestions(list = []) {
  const next = {}
  list.forEach((q) => {
    if (!q.isCorrect) {
      next[q.id] = q.userAnswer && !String(q.userAnswer).startsWith('(Tidak dijawab') ? q.userAnswer : ''
    }
  })
  correctionInputs.value = next
}

async function fetchAuthoritativeEvaluation() {
  const email = currentUser.value?.email
  if (!email || !taskId) return

  isLoadingEvaluation.value = true
  try {
    const res = await fetch(
      `${API_BASE_URL}/api/tasks/${encodeURIComponent(String(taskId))}/evaluation`,
      {
        method: 'GET',
        headers: {
          ...getAuthHeaders(),
        },
      }
    )
    if (!res.ok) return
    const payload = await res.json().catch(() => null)
    if (!payload?.success || !payload?.task) return

    const srvTask = payload.task
    if (Array.isArray(srvTask.questions) && srvTask.questions.length > 0) {
      questions.value = JSON.parse(JSON.stringify(srvTask.questions))
    }
    const srvEval = payload.evaluationState || srvTask.evaluationState || {}
    evaluationState.value = {
      evaluated: Boolean(srvEval.evaluated),
      finalized: Boolean(srvEval.finalized),
      keyRevealed: Boolean(srvEval.keyRevealed),
      remainingAttempts: Number.isFinite(Number(srvEval.remainingAttempts))
        ? Math.max(0, Math.floor(Number(srvEval.remainingAttempts)))
        : Number(srvTask.remainingAttempts ?? 0),
      earnedXp: Math.max(0, Math.floor(Number(srvEval.earnedXp) || 0)),
      earnedTickets: Math.max(0, Math.floor(Number(srvEval.earnedTickets) || 0)),
      userScore: Math.max(0, Math.floor(Number(srvEval.userScore ?? srvTask.userScore) || 0)),
    }
    remainingAttempts.value = evaluationState.value.remainingAttempts

    // Cegah akses mode study/score lewat manipulasi URL sebelum finalisasi atau buka kunci
    if (!payload.keyUnlocked && viewMode.value !== 'eval') {
      viewMode.value = 'eval'
    }

    syncCorrectionInputsFromQuestions(questions.value)

    // Sinkronkan cache lokal tugas agar konsisten (tetap tersensor bila belum unlocked)
    updateTask(email, taskId, {
      questions: questions.value,
      remainingAttempts: remainingAttempts.value,
      userScore: evaluationState.value.userScore,
      status: srvTask.status,
      directStudy: Boolean(srvTask.directStudy || evaluationState.value.keyRevealed),
      hasSubmittedAnswer: Boolean(srvTask.hasSubmittedAnswer),
      keyUnlocked: Boolean(payload.keyUnlocked),
      evaluationState: evaluationState.value,
    })
    tasks.value = getUserTasks(email)
  } catch (_) {
    // Tetap tampilkan data lokal jika koneksi sementara terputus
  } finally {
    isLoadingEvaluation.value = false
  }
}

function loadData() {
  currentUser.value = getCurrentUser()
  if (currentUser.value?.email) {
    tasks.value = getUserTasks(currentUser.value.email)
  }

  const existingTask = tasks.value.find((t) => String(t.id) === String(taskId))
  if (existingTask) {
    if (existingTask.questions && existingTask.questions.length) {
      questions.value = JSON.parse(JSON.stringify(existingTask.questions))
    }
    if (existingTask.remainingAttempts !== undefined) {
      remainingAttempts.value = Number(existingTask.remainingAttempts)
    }
    if (existingTask.evaluationState && typeof existingTask.evaluationState === 'object') {
      evaluationState.value = {
        ...evaluationState.value,
        ...existingTask.evaluationState,
      }
    } else if (existingTask.status === 'Selesai') {
      evaluationState.value = {
        ...evaluationState.value,
        evaluated: true,
        finalized: !existingTask.directStudy,
        keyRevealed: Boolean(existingTask.directStudy),
        remainingAttempts: 0,
      }
    }
  } else {
    questions.value = [...DEFAULT_DATABASE_QUESTIONS]
  }

  syncCorrectionInputsFromQuestions(questions.value)
}

onMounted(async () => {
  loadData()
  await fetchAuthoritativeEvaluation()
})

const task = computed(() => {
  return tasks.value.find((t) => String(t.id) === String(taskId)) || {
    fileName: 'soal_latihan.pdf',
    name: 'soal_latihan.pdf',
    questionCount: questions.value.length || 1,
  }
})

const totalQuestions = computed(() => {
  return questions.value.length || 1
})

const correctCount = computed(() => {
  return questions.value.filter((q) => q.isCorrect).length
})

const wrongCount = computed(() => {
  return questions.value.filter((q) => !q.isCorrect).length
})

const totalScore = computed(() => {
  return Math.round((correctCount.value / totalQuestions.value) * 100)
})

const isKeyRevealed = computed(() => {
  return Boolean(evaluationState.value.keyRevealed)
})

const isFinalized = computed(() => {
  return Boolean(evaluationState.value.finalized)
})

// Cek apakah pengguna memilih "Lihat jawaban" langsung tanpa mengirimkan jawaban sendiri
const isDirectStudy = computed(() => {
  if (isKeyRevealed.value) return true
  if (route.query.direct === '1') return true
  if (task.value?.directStudy === true && !task.value?.hasSubmittedAnswer) return true
  return false
})

// Kunci jawaban & penjelasan AI HANYA boleh terbuka setelah finalisasi berhasil atau konfirmasi Lihat Kunci Jawaban
const isKeyUnlocked = computed(() => {
  return Boolean(isFinalized.value || isKeyRevealed.value || isDirectStudy.value)
})

const earnedXp = computed(() => {
  if (isKeyRevealed.value || isDirectStudy.value) return 0
  if (isFinalized.value) return Number(evaluationState.value.earnedXp || 0)
  return correctCount.value * 10
})

const earnedTickets = computed(() => {
  if (isKeyRevealed.value || isDirectStudy.value) return 0
  if (isFinalized.value) return Number(evaluationState.value.earnedTickets || 0)
  return totalScore.value >= 80 ? 1 : 0
})

const filteredQuestions = computed(() => {
  if (activeTab.value === 'correct') {
    return questions.value.filter((q) => q.isCorrect)
  }
  if (activeTab.value === 'wrong') {
    return questions.value.filter((q) => !q.isCorrect)
  }
  return questions.value
})

function goToExplanation(index) {
  if (!isKeyUnlocked.value) return
  router.push({
    path: '/explanation',
    query: {
      taskId,
      questionIndex: index,
      fromMode: viewMode.value,
      direct: isDirectStudy.value ? '1' : '0',
    },
  })
}

async function handleFinishStudy() {
  const email = currentUser.value?.email
  if (isDirectStudy.value || isKeyRevealed.value) {
    if (email) {
      updateTask(email, taskId, {
        status: 'Selesai',
        userScore: 0,
        directStudy: true,
      })
    }
    router.push('/tasks')
    return
  }

  if (isFinalized.value) {
    viewMode.value = 'score'
    return
  }

  await handleFinishCorrection()
}

function requestRevealAnswerKey() {
  if (isFinalizing.value || isRetryingAi.value || isRevealingKey.value) return
  actionError.value = ''
  if (isKeyUnlocked.value) {
    viewMode.value = 'study'
    return
  }
  showRevealConfirmModal.value = true
}

async function confirmRevealAnswerKey() {
  if (isRevealingKey.value) return
  showRevealConfirmModal.value = false
  actionError.value = ''
  isRevealingKey.value = true

  try {
    const res = await fetch(
      `${API_BASE_URL}/api/tasks/${encodeURIComponent(String(taskId))}/reveal-key`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
      }
    )
    const payload = await res.json().catch(() => ({}))
    if (!res.ok || !payload?.success) {
      actionError.value =
        payload?.message || 'Gagal membuka kunci jawaban di server. Silakan coba kembali.'
      return
    }

    if (Array.isArray(payload.questions) && payload.questions.length > 0) {
      questions.value = JSON.parse(JSON.stringify(payload.questions))
    }
    evaluationState.value = {
      ...evaluationState.value,
      ...(payload.evaluationState || {}),
      keyRevealed: true,
      remainingAttempts: 0,
      earnedXp: Number(payload.earnedXp || 0),
      earnedTickets: Number(payload.earnedTickets || 0),
    }
    remainingAttempts.value = 0
    isEditing.value = false

    const email = currentUser.value?.email
    if (email) {
      updateTask(email, taskId, {
        questions: questions.value,
        status: 'Selesai',
        remainingAttempts: 0,
        directStudy: true,
        keyUnlocked: true,
        evaluationState: evaluationState.value,
      })
      tasks.value = getUserTasks(email)
    }

    finalizedNotice.value =
      'Kunci jawaban dan penjelasan AI telah dibuka. Total XP dari evaluasi ini adalah 0 XP.'
  } catch (_) {
    actionError.value =
      'Tidak dapat terhubung ke server untuk membuka kunci jawaban. Periksa koneksi dan coba lagi.'
  } finally {
    isRevealingKey.value = false
  }
}

async function handleFinishCorrection() {
  if (isFinalizing.value || isRetryingAi.value || isRevealingKey.value) return
  actionError.value = ''

  // Jika sudah difinalisasi sebelumnya, langsung tampilkan Skor Akhir tanpa panggilan ganda
  if (isFinalized.value) {
    viewMode.value = 'score'
    return
  }

  isFinalizing.value = true
  try {
    const res = await fetch(
      `${API_BASE_URL}/api/tasks/${encodeURIComponent(String(taskId))}/finalize`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
      }
    )
    const payload = await res.json().catch(() => ({}))
    if (!res.ok || !payload?.success) {
      // GAGAL FINALISASI: JANGAN tampilkan kunci jawaban dan JANGAN nyatakan XP sudah diperoleh!
      actionError.value =
        payload?.message ||
        'Gagal memfinalisasi hasil evaluasi dan XP di server. Kunci jawaban belum dibuka; silakan coba lagi tanpa khawatir poin ganda.'
      return
    }

    // Finalisasi SUKSES di backend: perbarui state, XP, dan BUKA kunci jawaban + penjelasan AI
    if (Array.isArray(payload.questions) && payload.questions.length > 0) {
      questions.value = JSON.parse(JSON.stringify(payload.questions))
    }

    evaluationState.value = {
      ...evaluationState.value,
      ...(payload.evaluationState || {}),
      finalized: true,
      remainingAttempts: 0,
      earnedXp: Number(payload.earnedXp || 0),
      earnedTickets: Number(payload.earnedTickets || 0),
      userScore: Number(payload.userScore ?? totalScore.value),
    }
    remainingAttempts.value = 0
    isEditing.value = false

    const email = currentUser.value?.email
    if (email) {
      if (payload.stats && typeof payload.stats === 'object') {
        const currentStats = getUserStats(email)
        currentStats.xp = Number(payload.stats.xp ?? currentStats.xp)
        currentStats.xpMonth = Number(payload.stats.xpMonth ?? currentStats.xpMonth)
        currentStats.tickets = Number(payload.stats.tickets ?? currentStats.tickets)
        currentStats.soalSelesai = Number(payload.stats.soalSelesai ?? currentStats.soalSelesai)
        currentStats.completedLatihan = Number(
          payload.stats.completedLatihan ?? currentStats.completedLatihan
        )
        saveUserStats(email, currentStats, { skipServerSync: true })
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('equest-stats-updated'))
        }
      }

      updateTask(email, taskId, {
        questions: questions.value,
        status: 'Selesai',
        remainingAttempts: 0,
        userScore: evaluationState.value.userScore,
        keyUnlocked: true,
        evaluationState: evaluationState.value,
      })
      tasks.value = getUserTasks(email)
    }

    const ticketText =
      evaluationState.value.earnedTickets > 0
        ? ` dan +${evaluationState.value.earnedTickets} Tiket Blind Box`
        : ''
    finalizedNotice.value = `Evaluasi selesai difinalisasi! Kamu memperoleh +${evaluationState.value.earnedXp} XP${ticketText}. Kunci jawaban dan penjelasan AI kini terbuka di bawah.`
  } catch (_) {
    actionError.value =
      'Tidak dapat terhubung ke server untuk memfinalisasi evaluasi. Kunci jawaban belum dibuka; silakan coba lagi.'
  } finally {
    isFinalizing.value = false
  }
}

async function handlePerbaikiJawaban() {
  if (isFinalized.value || isKeyRevealed.value || remainingAttempts.value <= 0) return
  if (isRetryingAi.value || isFinalizing.value || isRevealingKey.value) return
  actionError.value = ''

  if (!isEditing.value) {
    syncCorrectionInputsFromQuestions(questions.value)
    isEditing.value = true
    return
  }

  // Kumpulkan HANYA jawaban perbaikan untuk soal yang masih salah
  const correctionsPayload = {}
  questions.value.forEach((q) => {
    if (!q.isCorrect && correctionInputs.value[q.id] !== undefined) {
      const trimmed = String(correctionInputs.value[q.id]).trim()
      if (trimmed) {
        correctionsPayload[q.id] = trimmed
      }
    }
  })

  if (Object.keys(correctionsPayload).length === 0) {
    actionError.value = 'Tuliskan jawaban perbaikan minimal pada satu soal yang masih salah.'
    return
  }

  isRetryingAi.value = true
  try {
    const res = await fetch(
      `${API_BASE_URL}/api/tasks/${encodeURIComponent(String(taskId))}/retry`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({ corrections: correctionsPayload }),
      }
    )
    const payload = await res.json().catch(() => ({}))
    if (!res.ok || !payload?.success) {
      actionError.value =
        payload?.message || 'Gagal memeriksa ulang jawaban perbaikan dengan AI. Silakan coba lagi.'
      return
    }

    if (Array.isArray(payload.questions) && payload.questions.length > 0) {
      questions.value = JSON.parse(JSON.stringify(payload.questions))
    }
    remainingAttempts.value = Number(payload.remainingAttempts ?? Math.max(0, remainingAttempts.value - 1))
    evaluationState.value = {
      ...evaluationState.value,
      ...(payload.evaluationState || {}),
      remainingAttempts: remainingAttempts.value,
      userScore: Number(payload.userScore ?? totalScore.value),
    }

    const email = currentUser.value?.email
    if (email) {
      updateTask(email, taskId, {
        questions: questions.value,
        remainingAttempts: remainingAttempts.value,
        userScore: evaluationState.value.userScore,
        keyUnlocked: false,
        evaluationState: evaluationState.value,
      })
      tasks.value = getUserTasks(email)
    }

    syncCorrectionInputsFromQuestions(questions.value)
    isEditing.value = false
  } catch (_) {
    actionError.value =
      'Tidak dapat terhubung ke server untuk memeriksa ulang jawaban. Silakan coba lagi.'
  } finally {
    isRetryingAi.value = false
  }
}

function handleClaimReward() {
  // XP & tiket sudah difinalisasi secara atomik dan idempotent oleh POST /api/tasks/:taskId/finalize
  if (earnedTickets.value > 0) {
    router.push('/blind-box')
  } else {
    router.push('/tasks')
  }
}
</script>

<template>
  <div class="min-h-screen bg-[#D8EDFB] text-[#0f2852] font-sans antialiased">
    <Navbar />

    <!-- ========================================== -->
    <!-- KONDISI 1: SKOR AKHIR (Desktop - 14)       -->
    <!-- ========================================== -->
    <main v-if="viewMode === 'score'" class="mx-auto max-w-[1280px] px-4 pb-12 pt-6 sm:px-8">
      <!-- Header Skor Akhir -->
      <section class="mb-6">
        <h1 class="text-xl font-semibold text-[#0A2540] sm:text-2xl">
          Skor Akhir
        </h1>
        <p class="mt-1 text-xs text-slate-600 sm:text-sm">
          {{ task.fileName || 'jawaban_latihan.pdf' }} &nbsp;|&nbsp; {{ questions.length }} soal selesai dikerjakan
        </p>
      </section>

      <!-- Layout Skor Akhir: Robot | Donut Card | Rincian Perhitungan -->
      <div class="grid items-center gap-6 lg:grid-cols-[280px_320px_1fr] lg:gap-8">
        <!-- Robot Mascot -->
        <div class="flex items-center justify-center">
          <img
            src="../assets/images/robot_nunjuk.png"
            alt="Mascot EQuest"
            class="max-h-[220px] w-auto object-contain sm:max-h-[320px]"
          />
        </div>

        <!-- Donut Card (Tengah) -->
        <div class="flex flex-col items-center justify-between rounded-3xl border border-[#C5E4FA] bg-white p-5 text-center shadow-2xs sm:min-h-[410px] sm:p-6">
          <!-- Donut Progress -->
          <div class="relative flex h-40 w-40 items-center justify-center pt-2">
            <svg class="h-40 w-40 -rotate-90 transform" viewBox="0 0 120 120">
              <circle
                cx="60"
                cy="60"
                r="48"
                stroke="#E2E8F0"
                stroke-width="12"
                fill="transparent"
              />
              <circle
                cx="60"
                cy="60"
                r="48"
                stroke="#2D6BE4"
                style="stroke: var(--eq-primary, #2D6BE4);"
                stroke-width="12"
                fill="transparent"
                stroke-dasharray="301.59"
                :stroke-dashoffset="301.59 - (301.59 * totalScore) / 100"
                stroke-linecap="round"
                class="transition-all duration-1000"
              />
            </svg>
            <div class="absolute inset-0 flex flex-col items-center justify-center">
              <span class="text-3xl font-semibold text-[#0A2540]">{{ totalScore }}</span>
              <span class="text-xs font-medium text-slate-400">dari 100</span>
            </div>
          </div>

          <!-- Pesan Hebat -->
          <div class="space-y-1">
            <h2 class="text-base font-semibold text-[#0A2540]">
              Hebat, {{ correctCount }} dari {{ questions.length }} benar!
            </h2>
            <p class="text-xs text-slate-500 leading-relaxed">
              {{
                wrongCount === 0
                  ? 'Luar biasa! Semua jawabanmu benar sempurna.'
                  : `Kamu sudah benar ${correctCount} jawaban. ${wrongCount} soal lagi bisa dipelajari ulang.`
              }}
            </p>
          </div>

          <!-- Bottom 2 Pills -->
          <div class="grid grid-cols-2 gap-3 w-full pt-3">
            <div class="rounded-2xl bg-[#EAF5FD] p-3 text-center">
              <p class="text-[11px] font-medium text-slate-500">XP didapat</p>
              <p class="text-base font-semibold text-[#2D6BE4]">+{{ earnedXp }}</p>
            </div>
            <div class="rounded-2xl bg-[#EAF5FD] p-3 text-center">
              <p class="text-[11px] font-medium text-slate-500">Bonus tiket</p>
              <p class="text-base font-semibold text-[#2D6BE4]">+{{ earnedTickets }}</p>
            </div>
          </div>
        </div>

        <!-- Rincian Perhitungan Card (Kanan) -->
        <div class="rounded-3xl border border-[#C5E4FA] bg-white p-6 shadow-2xs space-y-5">
          <h2 class="text-base font-semibold text-[#0A2540]">
            Rincian Perhitungan
          </h2>

          <!-- Table -->
          <div class="text-xs">
            <div class="flex items-center justify-between border-b border-slate-100 pb-2 font-medium text-slate-400">
              <span>Kategori</span>
              <div class="flex gap-6 sm:gap-8">
                <span>Hitungan</span>
                <span>Poin</span>
              </div>
            </div>

            <div class="divide-y divide-slate-100 font-medium text-slate-700">
              <div class="flex items-center justify-between gap-3 py-2.5">
                <div>
                  <p class="font-semibold text-[#0A2540]">Jawaban benar</p>
                  <p class="text-[10px] text-slate-400">10 XP per soal</p>
                </div>
                <div class="flex shrink-0 gap-6 sm:gap-10">
                  <span>{{ correctCount }} &times; 10</span>
                  <span class="font-semibold text-[#16A34A]">+{{ correctCount * 10 }} XP</span>
                </div>
              </div>

              <div class="flex items-center justify-between gap-3 py-2.5">
                <div>
                  <p class="font-semibold text-[#0A2540]">Perlu dipelajari ulang</p>
                  <p class="text-[10px] text-slate-400">Tanpa XP</p>
                </div>
                <div class="flex shrink-0 gap-6 sm:gap-10">
                  <span>{{ wrongCount }} &times; 0</span>
                  <span class="font-semibold text-slate-500">0 XP</span>
                </div>
              </div>
            </div>
          </div>

          <!-- Total XP Banner -->
          <div class="flex items-center justify-between rounded-xl bg-[#EAF5FD] px-4 py-2.5 text-xs">
            <span class="font-semibold text-[#0A2540]">Total XP</span>
            <span class="font-semibold text-[#2D6BE4] text-sm">+{{ earnedXp }} XP</span>
          </div>

          <div class="flex items-center justify-between text-xs font-medium text-slate-600 px-1">
            <span>Bonus skor minimal 80</span>
            <span class="font-semibold text-[#0A2540]">+{{ earnedTickets }} Tiket Blind Box</span>
          </div>

          <!-- Poin per soal indicators -->
          <div>
            <p class="text-xs font-semibold text-[#0A2540] mb-2">Poin per soal</p>
            <div class="grid grid-cols-5 gap-1.5 text-center text-xs sm:grid-cols-10">
              <div
                v-for="q in questions"
                :key="q.id"
                class="rounded-lg p-1.5"
                :class="q.isCorrect ? 'bg-[#E1F7E9] text-[#16A34A]' : 'bg-slate-100 text-slate-400'"
              >
                <div class="font-semibold">{{ q.id }}</div>
                <div class="text-[10px] font-medium">{{ q.isCorrect ? '+10' : '0' }}</div>
              </div>
            </div>
            <!-- Legend -->
            <div class="mt-2.5 flex items-center gap-4 text-[11px] text-slate-500">
              <span class="flex items-center gap-1.5">
                <span class="h-2 w-2 rounded-full bg-[#16A34A]"></span> Benar langsung
              </span>
              <span class="flex items-center gap-1.5">
                <span class="h-2 w-2 rounded-full bg-[#2D6BE4]"></span> Diperbaiki
              </span>
              <span class="flex items-center gap-1.5">
                <span class="h-2 w-2 rounded-full bg-slate-300"></span> Lihat jawaban
              </span>
            </div>
          </div>

          <!-- Bottom Actions -->
          <div class="flex items-center justify-between pt-3">
            <button
              type="button"
              @click="viewMode = 'study'"
              class="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer"
            >
              Lihat Jawaban
            </button>
            <button
              type="button"
              @click="handleClaimReward"
              class="rounded-xl bg-[#2D6BE4] px-6 py-2.5 text-xs font-medium text-white shadow-sm transition hover:bg-blue-700 cursor-pointer"
            >
              Ambil Hadiah
            </button>
          </div>
        </div>
      </div>
    </main>

    <!-- ========================================== -->
    <!-- KONDISI 2: EVALUATION MODE (Desktop - 13)   -->
    <!-- ========================================== -->
    <main v-else-if="viewMode === 'eval'" class="mx-auto max-w-[1280px] px-6 pb-12 pt-6 sm:px-8">
      <!-- Header & File Pill -->
      <section class="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 class="text-2xl font-semibold text-[#0A2540]">
            Daftar Jawaban
          </h1>
          <p class="mt-1 text-xs text-slate-600 sm:text-sm">
            Jawaban dari soal yang kamu unggah
          </p>
        </div>

        <div class="text-right">
          <div class="inline-flex items-center gap-2 rounded-2xl border border-[#C5E4FA] bg-white px-4 py-2.5 shadow-2xs">
            <span class="text-lg">📄</span>
            <div class="text-left">
              <p class="text-xs font-semibold text-[#0A2540]">{{ task.fileName || task.name || 'soal_latihan.pdf' }}</p>
              <p class="text-[11px] text-slate-400">{{ task.questionCount || 10 }} soal</p>
            </div>
          </div>
          <p class="mt-1 text-xs font-medium text-slate-500">
            Sisa percobaan: {{ remainingAttempts }}
          </p>
        </div>
      </section>

      <!-- Main Box Container -->
      <div class="rounded-3xl border border-[#C5E4FA] bg-white p-6 shadow-2xs space-y-6 sm:p-7">
        <!-- Banner Status Finalisasi / Buka Kunci -->
        <div
          v-if="finalizedNotice"
          class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium sm:text-sm"
          :class="
            isKeyRevealed
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-[#C6F0D6] bg-[#E1F7E9] text-[#15803D]'
          "
        >
          <span>{{ finalizedNotice }}</span>
          <button
            v-if="isFinalized"
            type="button"
            @click="viewMode = 'score'"
            class="shrink-0 rounded-xl bg-[#2D6BE4] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-700 cursor-pointer"
          >
            Lihat Ringkasan Skor
          </button>
        </div>

        <!-- Banner Error Aksi (Finalisasi / Perbaikan / Buka Kunci) -->
        <p
          v-if="actionError"
          class="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-600 sm:text-sm"
        >
          ⚠️ {{ actionError }}
        </p>

        <!-- Tabs Pill -->
        <div class="grid grid-cols-3 gap-3">
          <button
            type="button"
            @click="activeTab = 'all'"
            class="rounded-xl py-2.5 text-xs font-medium transition cursor-pointer"
            :class="
              activeTab === 'all'
                ? 'bg-[#2D6BE4] text-white shadow-xs'
                : 'border border-slate-200 text-slate-600 hover:bg-slate-50'
            "
          >
            Semua ({{ questions.length }})
          </button>
          <button
            type="button"
            @click="activeTab = 'correct'"
            class="rounded-xl py-2.5 text-xs font-medium transition cursor-pointer"
            :class="
              activeTab === 'correct'
                ? 'bg-[#16A34A] text-white shadow-xs'
                : 'border border-[#C6F0D6] text-[#16A34A] hover:bg-emerald-50'
            "
          >
            Benar ({{ correctCount }})
          </button>
          <button
            type="button"
            @click="activeTab = 'wrong'"
            class="rounded-xl py-2.5 text-xs font-medium transition cursor-pointer"
            :class="
              activeTab === 'wrong'
                ? 'bg-[#DC2626] text-white shadow-xs'
                : 'border border-[#FBD5D5] text-[#DC2626] hover:bg-red-50'
            "
          >
            Salah ({{ wrongCount }})
          </button>
        </div>

        <!-- List Soal Evaluated -->
        <div class="space-y-3.5">
          <div
            v-for="item in filteredQuestions"
            :key="item.id"
            class="rounded-2xl border p-4 transition"
            :class="
              item.isCorrect
                ? 'border-[#C6F0D6] bg-white'
                : 'border-[#FBD5D5] bg-[#FFFBFB]'
            "
          >
            <div class="flex items-start justify-between gap-4">
              <!-- Ikon + Pertanyaan -->
              <div class="flex items-start gap-3">
                <span
                  class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                  :class="item.isCorrect ? 'bg-[#16A34A]' : 'bg-[#DC2626]'"
                >
                  {{ item.isCorrect ? '✓' : '✕' }}
                </span>
                <div>
                  <div class="text-sm font-semibold text-[#0A2540] leading-relaxed">
                    <span>{{ item.id }}. </span>
                    <MathRichText :content="item.question" inline />
                  </div>

                  <!-- Status & Jawaban Pill Siswa -->
                  <div class="mt-2.5 flex flex-wrap items-center gap-2">
                    <span
                      class="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                      :class="
                        item.isCorrect
                          ? 'bg-[#E1F7E9] text-[#16A34A]'
                          : 'bg-[#FEE2E2] text-[#DC2626]'
                      "
                    >
                      {{ item.isCorrect ? 'Benar' : 'Salah' }}
                    </span>
                    <span
                      class="inline-flex flex-wrap items-center gap-2 rounded-xl px-3.5 py-1 text-xs"
                      :class="
                        item.isCorrect
                          ? 'bg-[#E1F7E9] text-[#16A34A]'
                          : 'bg-[#FEE2E2] text-[#DC2626]'
                      "
                    >
                      <span class="font-semibold">Jawabanmu:</span>
                      <MathRichText :content="item.userAnswer || '(Tidak dijawab)'" inline class="font-medium" />
                    </span>
                  </div>

                  <!-- Ringkasan Evaluasi AI untuk Jawaban Benar (HANYA setelah kunci terbuka) -->
                  <div
                    v-if="isKeyUnlocked && item.isCorrect && (item.aiFeedback || item.explanation)"
                    class="mt-2 rounded-xl border border-[#C6F0D6] bg-[#F4FDF7] px-3.5 py-2 text-xs text-slate-700 leading-relaxed"
                  >
                    <span class="font-semibold text-[#15803D]">Penjelasan AI: </span>
                    <MathRichText :content="item.aiFeedback || item.explanation" inline />
                  </div>

                  <!-- Pemberitahuan Sederhana & Input Perbaikan SEBELUM Kunci Terbuka -->
                  <div v-if="!item.isCorrect && !isKeyUnlocked" class="mt-2.5 space-y-2">
                    <p class="text-xs font-medium text-[#DC2626]">
                      {{
                        remainingAttempts > 0
                          ? 'Jawaban belum tepat. Kamu masih memiliki kesempatan untuk memperbaikinya.'
                          : 'Jawaban belum tepat.'
                      }}
                    </p>

                    <div v-if="isEditing" class="flex items-center gap-2 pt-1">
                      <input
                        v-model="correctionInputs[item.id]"
                        type="text"
                        :disabled="isRetryingAi"
                        placeholder="Tuliskan jawaban perbaikan..."
                        class="w-80 max-w-full rounded-xl border border-red-300 bg-white px-3 py-1.5 text-xs text-[#0A2540] outline-none focus:border-[#2D6BE4] disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <!-- Jawaban Benar & Penjelasan AI HANYA SETELAH Finalisasi atau Buka Kunci -->
                  <div v-if="!item.isCorrect && isKeyUnlocked" class="mt-2.5 space-y-2">
                    <div
                      v-if="item.correctAnswer"
                      class="inline-flex flex-wrap items-center gap-2 rounded-xl border border-[#C6F0D6] bg-[#E1F7E9] px-3.5 py-1.5 text-xs text-[#15803D]"
                    >
                      <span class="font-semibold">Jawaban yang benar:</span>
                      <MathRichText :content="item.correctAnswer" inline class="font-semibold text-[#0F6F32]" />
                    </div>

                    <div class="rounded-xl border border-[#E2E8F0] bg-[#F8FBFF] px-3.5 py-2.5 text-xs text-slate-700 leading-relaxed">
                      <p class="font-semibold text-[#0A2540] mb-1">Penjelasan AI:</p>
                      <MathRichText
                        :content="item.aiFeedback || item.explanation || 'Periksa langkah penyelesaian pada tombol Penjelasan AI.'"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <!-- XP Badge & Tombol Penjelasan (HANYA muncul setelah kunci terbuka) di kanan -->
              <div class="flex flex-col items-end gap-2 shrink-0">
                <span
                  class="rounded-full px-3 py-1 text-xs font-medium"
                  :class="
                    isKeyRevealed
                      ? 'bg-slate-100 text-slate-500'
                      : item.isCorrect
                        ? 'bg-[#E1F7E9] text-[#16A34A]'
                        : 'bg-[#DDF0FD] text-[#2D6BE4]'
                  "
                >
                  {{
                    isKeyRevealed
                      ? '0 XP'
                      : item.isCorrect
                        ? '+10 XP'
                        : isFinalized
                          ? '0 XP'
                          : '+10 XP jika benar'
                  }}
                </span>
                <button
                  v-if="isKeyUnlocked"
                  type="button"
                  @click="goToExplanation(questions.findIndex((q) => q.id === item.id))"
                  class="rounded-lg border border-[#C5E4FA] bg-white px-3 py-1 text-[11px] font-medium text-[#2D6BE4] transition hover:bg-sky-50 cursor-pointer"
                >
                  Penjelasan AI
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Tombol Aksi Bawah Halaman Koreksi -->
        <div class="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-slate-100">
          <button
            type="button"
            :disabled="isFinalizing || isRetryingAi || isRevealingKey"
            @click="requestRevealAnswerKey"
            class="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
          >
            {{
              isRevealingKey
                ? 'Membuka Kunci...'
                : isKeyUnlocked
                  ? 'Lihat Mode Kunci Jawaban'
                  : 'Lihat Kunci Jawaban'
            }}
          </button>

          <div class="flex flex-wrap items-center gap-3">
            <button
              v-if="!isKeyUnlocked && wrongCount > 0 && remainingAttempts > 0"
              type="button"
              :disabled="isRetryingAi || isFinalizing || isRevealingKey"
              @click="handlePerbaikiJawaban"
              class="rounded-xl border border-[#2D6BE4] bg-[#EAF5FD] px-5 py-2.5 text-xs font-medium text-[#2D6BE4] transition hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
            >
              {{
                isRetryingAi
                  ? 'AI Memeriksa Perbaikan...'
                  : isEditing
                    ? '✓ Simpan & Periksa Ulang (AI)'
                    : `Perbaiki Jawaban (${remainingAttempts}x sisa)`
              }}
            </button>

            <button
              v-if="!isKeyUnlocked"
              type="button"
              :disabled="isFinalizing || isRetryingAi || isRevealingKey"
              @click="handleFinishCorrection"
              class="rounded-xl bg-[#2D6BE4] px-7 py-2.5 text-xs font-medium text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
            >
              {{
                isFinalizing
                  ? 'Memfinalisasi & Menyimpan XP...'
                  : `Selesai & Ambil Poin (+${earnedXp} XP)`
              }}
            </button>

            <button
              v-else-if="isFinalized"
              type="button"
              @click="viewMode = 'score'"
              class="rounded-xl bg-[#2D6BE4] px-7 py-2.5 text-xs font-medium text-white shadow-sm transition hover:bg-blue-700 cursor-pointer"
            >
              Lihat Skor Akhir (+{{ earnedXp }} XP)
            </button>

            <button
              v-else
              type="button"
              @click="router.push('/tasks')"
              class="rounded-xl bg-[#2D6BE4] px-7 py-2.5 text-xs font-medium text-white shadow-sm transition hover:bg-blue-700 cursor-pointer"
            >
              Selesai (0 XP)
            </button>
          </div>
        </div>
      </div>

      <!-- Modal Konfirmasi Lihat Kunci Jawaban -->
      <div
        v-if="showRevealConfirmModal"
        class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      >
        <div class="w-full max-w-md rounded-3xl border border-[#C5E4FA] bg-white p-6 shadow-xl space-y-4">
          <div class="space-y-1.5">
            <h3 class="text-base font-semibold text-[#0A2540]">
              Buka Kunci Jawaban Sekarang?
            </h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              Jika kamu membuka kunci jawaban sebelum finalisasi, seluruh jawaban benar dan penjelasan AI akan langsung ditampilkan, tetapi <strong>total XP dari evaluasi ini menjadi 0 XP</strong> dan kamu <strong>tidak dapat memperbaiki jawaban lagi</strong>.
            </p>
          </div>
          <div class="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              @click="showRevealConfirmModal = false"
              class="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              @click="confirmRevealAnswerKey"
              class="rounded-xl bg-[#DC2626] px-5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-red-700 cursor-pointer"
            >
              Ya, Buka Kunci (0 XP)
            </button>
          </div>
        </div>
      </div>
    </main>

    <!-- ========================================== -->
    <!-- KONDISI 3: STUDY MODE (Desktop - 10)       -->
    <!-- ========================================== -->
    <main v-else class="mx-auto max-w-[1280px] px-6 pb-12 pt-6 sm:px-8">
      <!-- Header Daftar Jawaban -->
      <section class="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 class="text-2xl font-semibold text-[#0A2540]">
            Daftar Jawaban
          </h1>
          <p class="mt-1 text-xs text-slate-600 sm:text-sm">
            Jawaban dari soal yang kamu unggah
          </p>
        </div>

        <div class="inline-flex items-center gap-2 rounded-2xl border border-[#C5E4FA] bg-white px-4 py-2.5 shadow-2xs">
          <span class="text-lg">📄</span>
          <div class="text-left">
            <p class="text-xs font-semibold text-[#0A2540]">{{ task.fileName || task.name || 'soal_latihan.pdf' }}</p>
            <p class="text-[11px] text-slate-400">{{ task.questionCount || 10 }} soal</p>
          </div>
        </div>
      </section>

      <!-- Info Banner jika Mode Lihat Jawaban Langsung (Tanpa Poin) -->
      <div
        v-if="isDirectStudy"
        class="mb-5 flex items-center justify-between gap-4 rounded-2xl border border-[#B8DCFA] bg-[#EAF5FD] px-5 py-3 text-xs font-medium text-[#0A2540]"
      >
        <span>
          <strong>Mode Lihat Jawaban Langsung:</strong> Kamu bisa mempelajari seluruh jawaban dan penjelasan AI di bawah ini. Karena tidak mengirimkan jawaban sendiri, tugas ini selesai tanpa tambahan poin XP (0 XP).
        </span>
      </div>

      <!-- Main Box Container -->
      <div class="rounded-3xl border border-[#C5E4FA] bg-white p-6 shadow-2xs space-y-4 sm:p-7">
        <p class="text-xs font-semibold text-[#0A2540] uppercase tracking-wider">
          {{ questions.length }} Jawaban
        </p>

        <!-- List Soal Mode Belajar -->
        <div class="space-y-3">
          <div
            v-for="(item, idx) in questions"
            :key="item.id"
            class="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 p-4 transition hover:border-[#2D6BE4]"
          >
            <div class="flex items-center gap-4">
              <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#EAF5FD] text-xs font-semibold text-[#2D6BE4]">
                {{ idx + 1 }}
              </span>

              <div>
                <div class="text-sm font-semibold text-[#0A2540] leading-relaxed">
                  <MathRichText :content="item.question" />
                </div>

                <div class="mt-1.5 inline-flex flex-wrap items-center gap-2 rounded-xl bg-[#E1F7E9] px-3 py-1 text-xs font-medium text-[#16A34A]">
                  <span>Jawaban</span>
                  <MathRichText
                    :content="item.correctAnswer"
                    inline
                    class="font-semibold text-[#0F6F32]"
                  />
                </div>
              </div>
            </div>

            <!-- Tombol Penjelasan -->
            <button
              type="button"
              @click="goToExplanation(idx)"
              class="rounded-xl border border-[#C5E4FA] bg-white px-5 py-2 text-xs font-medium text-[#2D6BE4] transition hover:bg-sky-50 cursor-pointer"
            >
              Penjelasan
            </button>
          </div>
        </div>
      </div>

      <!-- Tombol Selesai -->
      <div class="mt-6 flex items-center justify-between gap-4">
        <button
          v-if="!isDirectStudy"
          type="button"
          @click="viewMode = 'eval'"
          class="rounded-2xl border border-slate-300 bg-white px-6 py-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer"
        >
          ← Kembali ke Halaman Koreksi
        </button>
        <div v-else></div>

        <button
          type="button"
          @click="handleFinishStudy"
          class="rounded-2xl bg-[#2D6BE4] px-8 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-blue-700 cursor-pointer"
        >
          {{ isDirectStudy ? 'Selesai (Tanpa Poin)' : `Selesai & Ambil Poin (+${earnedXp} XP)` }}
        </button>
      </div>
    </main>
  </div>
</template>
