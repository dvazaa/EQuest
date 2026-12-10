<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Navbar from '../components/Navbar.vue'
import MathRichText from '../components/MathRichText.vue'
import {
  API_BASE_URL,
  getAuthHeaders,
  getCurrentUser,
  getUserTasks,
  updateTask,
  applyUserAnswersToQuestions,
} from '../utils/equestState'

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
const ALLOWED_EXTENSIONS = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'txt'])

const router = useRouter()
const route = useRoute()
const taskId = route.query.taskId || route.query.id || '1'

const fileInput = ref(null)
const selectedFile = ref(null)
const answerText = ref('')
const perQuestionInputs = ref({})
const showPerQuestionBubble = ref(false)
const isCheckingAi = ref(false)
const errorMessage = ref('')

const currentUser = ref(null)
const currentTask = ref(null)
const evaluationState = ref({
  evaluated: false,
  finalized: false,
  keyRevealed: false,
  remainingAttempts: 2,
  earnedXp: 0,
  earnedTickets: 0,
  userScore: 0,
  answerFileName: null,
})

function stripLeadingQuestionNumber(text = '') {
  return String(text || '')
    .replace(/^\s*(?:(?:soal|nomor|no\.?)\s*)?\d{1,3}\s*[\.\)\-:]\s+/i, '')
    .trim()
}

const isRetryMode = computed(() => {
  if (evaluationState.value.finalized || evaluationState.value.keyRevealed) return false
  return Boolean(
    route.query.mode === 'retry' ||
      (evaluationState.value.evaluated && evaluationState.value.remainingAttempts > 0)
  )
})

const taskQuestions = computed(() => {
  return Array.isArray(currentTask.value?.questions) ? currentTask.value.questions : []
})

const editableQuestions = computed(() => {
  if (isRetryMode.value) {
    return taskQuestions.value.filter((q) => !q.isCorrect)
  }
  return taskQuestions.value
})

const previousCorrectCount = computed(() => {
  return taskQuestions.value.filter((q) => q.isCorrect).length
})

const previousWrongCount = computed(() => {
  return taskQuestions.value.filter((q) => !q.isCorrect).length
})

onMounted(async () => {
  currentUser.value = getCurrentUser()
  if (currentUser.value?.email) {
    const userTasks = getUserTasks(currentUser.value.email)
    currentTask.value =
      userTasks.find((t) => String(t.id) === String(taskId)) || userTasks[0] || null

    if (currentTask.value?.evaluationState && typeof currentTask.value.evaluationState === 'object') {
      evaluationState.value = {
        ...evaluationState.value,
        ...currentTask.value.evaluationState,
      }
    }

    // Ambil status evaluasi otoritatif dari backend bila tersedia (untuk mode retry & konsistensi reload)
    const resolvedId = currentTask.value?.id ?? taskId
    try {
      const res = await fetch(
        `${API_BASE_URL}/api/tasks/${encodeURIComponent(String(resolvedId))}/evaluation`,
        {
          method: 'GET',
          headers: { ...getAuthHeaders() },
        }
      )
      if (res.ok) {
        const payload = await res.json().catch(() => null)
        if (payload?.success && payload?.task) {
          const srvTask = payload.task
          const srvEval = payload.evaluationState || srvTask.evaluationState || {}
          evaluationState.value = {
            ...evaluationState.value,
            ...srvEval,
          }
          currentTask.value = {
            ...(currentTask.value || {}),
            ...srvTask,
            questions: Array.isArray(srvTask.questions) && srvTask.questions.length > 0
              ? srvTask.questions
              : currentTask.value?.questions || [],
          }

          // Jika evaluasi sudah final, kunci sudah dibuka, atau kesempatan habis -> kembali ke halaman hasil
          if (
            evaluationState.value.finalized ||
            evaluationState.value.keyRevealed ||
            (evaluationState.value.evaluated && evaluationState.value.remainingAttempts <= 0)
          ) {
            await router.replace({
              path: '/answer',
              query: { id: resolvedId, mode: 'eval' },
            })
            return
          }
        }
      }
    } catch (_) {
      // Tetap lanjutkan menggunakan state lokal bila offline
    }
  }
})

function formatFileSize(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function triggerFileInput() {
  if (isCheckingAi.value) return
  fileInput.value?.click()
}

function acceptIncomingFile(file) {
  if (!file) return
  errorMessage.value = ''

  const ext = (file.name.split('.').pop() || '').trim().toLowerCase()
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    errorMessage.value = 'Format file jawaban belum didukung. Gunakan file PDF, JPG, atau PNG.'
    if (fileInput.value) fileInput.value.value = ''
    return
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    errorMessage.value = 'Ukuran file jawaban melebihi batas maksimal 10 MB. Pilih file yang lebih kecil.'
    if (fileInput.value) fileInput.value.value = ''
    return
  }

  if (file.size === 0) {
    errorMessage.value = 'File jawaban yang dipilih kosong (0 KB). Periksa kembali file jawaban kamu.'
    if (fileInput.value) fileInput.value.value = ''
    return
  }

  selectedFile.value = {
    name: file.name,
    size: formatFileSize(file.size),
    type: ext.toUpperCase() || 'PDF',
    raw: file,
  }
}

function handleFileChange(event) {
  const file = event.target.files?.[0]
  acceptIncomingFile(file)
}

function handleDrop(event) {
  event.preventDefault()
  if (isCheckingAi.value) return
  const file = event.dataTransfer?.files?.[0]
  acceptIncomingFile(file)
}

function clearSelectedFile() {
  if (isCheckingAi.value) return
  selectedFile.value = null
  errorMessage.value = ''
  if (fileInput.value) {
    fileInput.value.value = ''
  }
}

function hasAnyTypedAnswer() {
  if (answerText.value.trim().length > 0) return true
  return Object.values(perQuestionInputs.value).some(
    (v) => v && String(v).trim().length > 0
  )
}

function handleStudyMode() {
  if (isCheckingAi.value) return
  // Mode langsung melihat jawaban: tandai bahwa pengguna langsung lihat jawaban (tanpa poin XP!)
  const email = currentUser.value?.email
  const resolvedTaskId = currentTask.value?.id ?? taskId
  if (email && currentTask.value) {
    updateTask(email, resolvedTaskId, {
      directStudy: true,
      hasSubmittedAnswer: false,
    })
  }
  router.push({
    path: '/answer',
    query: { id: resolvedTaskId, mode: 'study', direct: '1' },
  })
}

async function handleContinue() {
  if (isCheckingAi.value) return

  const email = currentUser.value?.email
  if (!email) {
    router.push('/login')
    return
  }

  if (!currentTask.value || taskQuestions.value.length === 0) {
    errorMessage.value =
      'Data soal tugas tidak ditemukan. Silakan kembali ke halaman Tugas Saya atau unggah soal terlebih dahulu.'
    return
  }

  const typed = hasAnyTypedAnswer()
  if (!selectedFile.value?.raw && !typed) {
    errorMessage.value =
      'Silakan unggah file jawaban atau ketik jawabanmu pada kolom di bawah terlebih dahulu.'
    return
  }

  errorMessage.value = ''
  isCheckingAi.value = true

  try {
    const resolvedTaskId = currentTask.value.id ?? taskId

    // =========================================================================
    // ALUR REVISI (RETRY): Kirim file jawaban revisi / perbaikan ke POST /api/tasks/:taskId/retry
    // Mempertahankan sesi evaluasi, melindungi jawaban yang sudah benar, & mengurangi remainingAttempts
    // =========================================================================
    if (isRetryMode.value) {
      const correctionsMap = {}
      editableQuestions.value.forEach((q) => {
        const val = perQuestionInputs.value[q.id]
        if (val !== undefined && val !== null && String(val).trim()) {
          correctionsMap[q.id] = String(val).trim()
        }
      })

      const formData = new FormData()
      if (selectedFile.value?.raw) {
        formData.append('file', selectedFile.value.raw)
      }
      if (answerText.value.trim()) {
        formData.append('typedAnswerText', answerText.value.trim())
      }
      if (Object.keys(correctionsMap).length > 0) {
        formData.append('corrections', JSON.stringify(correctionsMap))
      }

      const controller = new AbortController()
      const timeoutMs = selectedFile.value?.raw ? 90000 : 45000
      const timer = setTimeout(() => controller.abort(), timeoutMs)

      let payload = null
      let retryErrorMsg = ''

      try {
        const res = await fetch(
          `${API_BASE_URL}/api/tasks/${encodeURIComponent(String(resolvedTaskId))}/retry`,
          {
            method: 'POST',
            headers: { ...getAuthHeaders() },
            body: formData,
            signal: controller.signal,
          }
        )
        payload = await res.json().catch(() => ({}))
        if (!res.ok || payload?.success === false) {
          retryErrorMsg =
            payload?.message ||
            `Server gagal memeriksa ulang jawaban revisi (HTTP ${res.status}). Silakan coba lagi.`
        }
      } catch (err) {
        if (err?.name === 'AbortError') {
          retryErrorMsg =
            'Waktu pemeriksaan AI habis saat membaca file revisi. Kesempatan perbaikan tidak berkurang; silakan coba lagi.'
        } else {
          retryErrorMsg =
            'Tidak dapat terhubung ke server pemeriksaan AI EQuest. Pastikan koneksi internet dan server backend aktif.'
        }
      } finally {
        clearTimeout(timer)
      }

      if (retryErrorMsg || !Array.isArray(payload?.questions) || payload.questions.length === 0) {
        errorMessage.value =
          retryErrorMsg ||
          'AI tidak dapat memastikan hasil pemeriksaan file revisi. Pastikan file terbaca jelas dan sesuai soal.'
        return
      }

      const nextRemaining = Number(
        payload.remainingAttempts ?? payload.evaluationState?.remainingAttempts ?? 0
      )
      const nextScore = Number(payload.userScore ?? payload.evaluationState?.userScore ?? 0)

      updateTask(email, resolvedTaskId, {
        questions: payload.questions,
        remainingAttempts: nextRemaining,
        userScore: nextScore,
        directStudy: false,
        hasSubmittedAnswer: true,
        keyUnlocked: false,
        evaluationState: payload.evaluationState || {
          ...evaluationState.value,
          evaluated: true,
          remainingAttempts: nextRemaining,
          userScore: nextScore,
        },
        answerFileName: selectedFile.value?.name || evaluationState.value.answerFileName || null,
      })

      await router.push({
        path: '/answer',
        query: { id: resolvedTaskId, mode: 'eval' },
      })
      return
    }

    const baseQuestions = taskQuestions.value.map((q, idx) => ({
      ...q,
      id: Number(q.id) || idx + 1,
    }))

    let preparedQuestions = baseQuestions
    const combinedTypedParts = []

    if (typed) {
      preparedQuestions = applyUserAnswersToQuestions(
        baseQuestions,
        answerText.value.trim(),
        perQuestionInputs.value
      )
      if (answerText.value.trim()) {
        combinedTypedParts.push(answerText.value.trim())
      }
      const perQEntries = Object.entries(perQuestionInputs.value)
        .filter(([, val]) => val && String(val).trim())
        .map(([qId, val]) => `${qId}. ${String(val).trim()}`)
      if (perQEntries.length > 0) {
        combinedTypedParts.push(perQEntries.join('\n'))
      }
    } else {
      // Kosongkan userAnswer lama agar AI benar-benar membaca isi file jawaban yang baru diunggah
      preparedQuestions = baseQuestions.map((q) => ({
        ...q,
        userAnswer: '',
      }))
    }

    const questionsPayload = preparedQuestions.map((q) => ({
      id: q.id,
      question: q.question,
      correctAnswer: q.correctAnswer,
      userAnswer: typed ? q.userAnswer || '' : '',
    }))

    const formData = new FormData()
    formData.append('taskId', String(resolvedTaskId))
    formData.append('taskName', String(currentTask.value?.name || currentTask.value?.fileName || 'soal_latihan.pdf'))
    formData.append('taskFileName', String(currentTask.value?.fileName || currentTask.value?.name || 'soal_latihan.pdf'))
    formData.append('questions', JSON.stringify(questionsPayload))
    if (combinedTypedParts.length > 0) {
      formData.append('typedAnswerText', combinedTypedParts.join('\n'))
    }
    if (selectedFile.value?.raw) {
      formData.append('file', selectedFile.value.raw)
    }

    const controller = new AbortController()
    const timeoutMs = selectedFile.value?.raw ? 90000 : 45000
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    let payload = null
    let evalErrorMsg = ''

    try {
      const res = await fetch(`${API_BASE_URL}/api/evaluate-answers`, {
        method: 'POST',
        headers: {
          ...getAuthHeaders(),
        },
        body: formData,
        signal: controller.signal,
      })

      payload = await res.json().catch(() => ({}))
      if (!res.ok || payload?.success === false) {
        evalErrorMsg =
          payload?.message ||
          `Server gagal memeriksa jawaban dengan AI (HTTP ${res.status}). Silakan coba lagi.`
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        evalErrorMsg =
          'Waktu pemeriksaan AI habis karena file jawaban cukup besar atau layanan AI sedang padat. Silakan klik Periksa Jawaban sekali lagi.'
      } else {
        evalErrorMsg =
          'Tidak dapat terhubung ke server pemeriksaan AI EQuest. Pastikan koneksi internet dan server backend aktif.'
      }
    } finally {
      clearTimeout(timer)
    }

    if (
      evalErrorMsg ||
      !Array.isArray(payload?.evaluations) ||
      payload.evaluations.length === 0
    ) {
      errorMessage.value =
        evalErrorMsg ||
        'AI tidak dapat memastikan hasil pemeriksaan dari file jawaban yang diunggah. Pastikan file terbaca jelas dan sesuai dengan soal.'
      return
    }

    const serverRemainingAttempts = Number(payload?.evaluationState?.remainingAttempts ?? 2)
    const wrongNotice =
      serverRemainingAttempts > 0
        ? 'Jawaban belum tepat. Kamu masih memiliki kesempatan untuk memperbaikinya.'
        : 'Jawaban belum tepat.'

    // Simpan HANYA data evaluasi tersensor di state lokal (kunci jawaban & penjelasan AI
    // tetap disimpan aman di backend sampai finalisasi atau konfirmasi Lihat Kunci Jawaban).
    const redactedQuestions = baseQuestions.map((q) => {
      const found = payload.evaluations.find((ev) => Number(ev.id) === Number(q.id))
      if (!found || typeof found.isCorrect !== 'boolean') {
        return null
      }
      return {
        id: q.id,
        question: q.question,
        userAnswer:
          String(found.extractedUserAnswer || found.userAnswer || '').trim() ||
          '(Tidak dijawab pada file)',
        isCorrect: Boolean(found.isCorrect),
        points: Number(q.points) || 10,
        hint: found.isCorrect ? 'Jawabanmu sudah tepat!' : wrongNotice,
      }
    })

    if (redactedQuestions.some((item) => item === null)) {
      errorMessage.value =
        'Hasil pemeriksaan AI tidak lengkap untuk seluruh nomor soal. Silakan klik Periksa Jawaban sekali lagi.'
      return
    }

    const totalQ = redactedQuestions.length || 1
    const correctQ = redactedQuestions.filter((q) => q.isCorrect).length
    const calculatedScore = Math.round((correctQ / totalQ) * 100)

    updateTask(email, resolvedTaskId, {
      questions: redactedQuestions,
      remainingAttempts: serverRemainingAttempts,
      userScore: calculatedScore,
      directStudy: false,
      hasSubmittedAnswer: true,
      keyUnlocked: false,
      evaluationState: payload.evaluationState || {
        evaluated: true,
        finalized: false,
        keyRevealed: false,
        remainingAttempts: serverRemainingAttempts,
        earnedXp: 0,
        earnedTickets: 0,
        userScore: calculatedScore,
      },
      answerFileName: selectedFile.value?.name || null,
    })

    // Mode periksa / halaman koreksi jawaban sesuai Desktop - 13
    await router.push({
      path: '/answer',
      query: { id: resolvedTaskId, mode: 'eval' },
    })
  } finally {
    isCheckingAi.value = false
  }
}
</script>

<template>
  <div class="min-h-screen bg-[#D8EDFB] text-[#0f2852] font-sans antialiased">
    <Navbar />

    <main class="mx-auto max-w-[1280px] px-4 pb-12 pt-6 sm:px-8">
      <!-- Back Arrow + Header -->
      <section class="mb-6 flex items-start gap-3 sm:gap-4">
        <button
          type="button"
          @click="router.back()"
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#C5E4FA] bg-white shadow-2xs transition hover:bg-slate-50 cursor-pointer"
        >
          <svg class="h-5 w-5 text-slate-800" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
          </svg>
        </button>

        <div>
          <h1 class="text-xl font-semibold text-[#0A2540] sm:text-2xl">
            {{ isRetryMode ? 'Perbaiki Jawaban' : 'Upload Jawaban' }}
          </h1>
          <p class="mt-1 text-xs text-slate-600 sm:text-sm">
            {{
              isRetryMode
                ? 'Unggah file jawaban revisi kamu agar AI memeriksa ulang soal yang masih salah'
                : 'Unggah atau ketik jawabanmu jika kamu ingin mendapatkan poin'
            }}
          </p>
        </div>
      </section>

      <!-- Main Box Card -->
      <div class="rounded-3xl border border-[#C5E4FA] bg-white p-5 shadow-2xs sm:p-10">
        <div class="grid items-center gap-6 lg:grid-cols-[360px_1fr] lg:gap-10">
          <!-- Robot Mascot -->
          <div class="flex items-center justify-center">
            <img
              src="../assets/images/robot_nunjuk.png"
              alt="Mascot EQuest"
              class="max-h-[220px] w-auto object-contain sm:max-h-[340px]"
            />
          </div>

          <!-- Kanan: Upload & Bubble Ketik Jawaban Area -->
          <div class="min-w-0 space-y-6">
            <div>
              <h2 class="text-lg font-semibold text-[#0A2540] sm:text-xl">
                {{
                  isRetryMode
                    ? 'Unggah File Jawaban Revisi Kamu'
                    : 'Unggah atau Ketik Jawaban Kamu'
                }}
              </h2>
              <p class="mt-1 text-xs text-slate-500 sm:text-sm">
                {{
                  isRetryMode
                    ? 'Jawaban yang sudah benar tetap dipertahankan. AI hanya menilai ulang soal yang sebelumnya salah.'
                    : 'Pilih file jawaban dari perangkatmu atau ketik langsung pada kolom di bawah'
                }}
              </p>
            </div>

            <!-- Banner Konteks Mode Perbaikan (Retry) -->
            <div
              v-if="isRetryMode"
              data-testid="retry-context-banner"
              class="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 space-y-1.5"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="font-semibold text-amber-900">
                  Mode Perbaikan Tugas • {{ currentTask?.fileName || currentTask?.name || 'Latihan' }}
                </span>
                <span class="rounded-full bg-white px-3 py-0.5 text-[11px] font-semibold text-[#2D6BE4] border border-amber-200">
                  Sisa kesempatan: {{ evaluationState.remainingAttempts }}x
                </span>
              </div>
              <p class="text-amber-800 leading-relaxed">
                Hasil sebelumnya: <strong>{{ previousCorrectCount }} Benar</strong> (tetap dipertahankan) &bull;
                <strong>{{ previousWrongCount }} Salah</strong> (perlu diperbaiki).
                <span v-if="evaluationState.answerFileName">
                  File sebelumnya: <strong>{{ evaluationState.answerFileName }}</strong>.
                </span>
              </p>
            </div>

            <!-- Preview Soal yang Sedang Dikerjakan agar tidak tertukar -->
            <div
              v-if="taskQuestions.length > 0"
              class="rounded-2xl border border-[#C5E4FA] bg-[#EAF5FD] p-4 space-y-2"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="text-xs font-semibold uppercase tracking-wider text-[#2D6BE4]">
                  {{
                    isRetryMode
                      ? `Daftar Soal Tugas (${previousWrongCount} Perlu Diperbaiki)`
                      : `Soal yang Sedang Kamu Kerjakan (${taskQuestions.length} Soal)`
                  }}
                </p>
                <span class="max-w-full truncate text-[11px] font-medium text-slate-500">
                  {{ currentTask?.fileName || 'Latihan' }}
                </span>
              </div>
              <ul class="max-h-40 overflow-y-auto space-y-2 text-xs font-medium text-[#0A2540] pr-2">
                <li v-for="(q, idx) in taskQuestions" :key="q.id || idx" class="flex flex-wrap items-start justify-between gap-2 leading-relaxed">
                  <div class="min-w-0 flex-1">
                    <span class="font-semibold text-[#2D6BE4]">{{ q.id || idx + 1 }}.</span>
                    <MathRichText :content="stripLeadingQuestionNumber(q.question)" inline class="ml-1" />
                  </div>
                  <span
                    v-if="isRetryMode"
                    class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                    :class="
                      q.isCorrect
                        ? 'bg-[#E1F7E9] text-[#16A34A]'
                        : 'bg-[#FEE2E2] text-[#DC2626]'
                    "
                  >
                    {{ q.isCorrect ? '✓ Benar (dipertahankan)' : '✕ Perlu diperbaiki' }}
                  </span>
                </li>
              </ul>
            </div>

            <!-- Hidden File Input -->
            <input
              ref="fileInput"
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.txt"
              class="hidden"
              @change="handleFileChange"
            />

            <!-- Kondisi 1: Ringkasan File Jawaban Terpilih (menggantikan area upload awal) -->
            <div
              v-if="selectedFile"
              data-testid="answer-file-summary"
              class="space-y-4 rounded-2xl border border-[#B8DCFA] bg-[#EAF5FD] p-5"
            >
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="flex items-center gap-4 min-w-0 flex-1">
                  <div class="flex h-14 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white shadow-2xs">
                    <svg
                      class="h-7 w-7 text-[#2D6BE4]"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                    >
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                  </div>

                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#2D6BE4] border border-[#C5E4FA]">
                        {{ isCheckingAi ? 'Sedang Diperiksa AI' : 'File Siap Diperiksa AI' }}
                      </span>
                      <span class="text-[11px] font-medium text-slate-500">
                        {{ selectedFile.type }} &bull; {{ selectedFile.size }}
                      </span>
                    </div>
                    <p class="mt-1 break-all text-sm font-semibold text-[#0A2540] sm:text-base">
                      {{ selectedFile.name }}
                    </p>
                    <p class="mt-0.5 text-xs text-slate-500">
                      {{
                        isCheckingAi
                          ? 'AI EQuest sedang membaca isi file jawaban dan membandingkannya dengan soal...'
                          : 'Klik "Periksa Jawaban (AI)" agar AI membaca isi file ini dan menilai jawabanmu.'
                      }}
                    </p>
                  </div>
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  data-testid="answer-change-file-btn"
                  :disabled="isCheckingAi"
                  @click="triggerFileInput"
                  class="rounded-xl border border-[#2D6BE4] bg-white px-4 py-2 text-xs font-medium text-[#2D6BE4] transition hover:bg-sky-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                >
                  Ganti File
                </button>
                <button
                  type="button"
                  data-testid="answer-remove-file-btn"
                  :disabled="isCheckingAi"
                  @click="clearSelectedFile"
                  class="rounded-xl border border-red-200 bg-white px-4 py-2 text-xs font-medium text-red-600 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                >
                  Hapus File
                </button>
              </div>
            </div>

            <!-- Kondisi 2: Dashed Drop Area (hanya tampil sebelum file dipilih) -->
            <div
              v-else
              @dragover.prevent
              @drop="handleDrop"
              class="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#88B8EF] bg-transparent p-5 text-center transition hover:bg-sky-50/50 sm:p-7"
            >
              <!-- Cloud Upload Icon -->
              <svg
                class="h-12 w-12 text-[#2D6BE4]"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
              </svg>

              <p class="mt-2.5 text-sm font-semibold text-[#2D6BE4] sm:text-base">
                Tarik dan letakkan file jawaban di sini
              </p>
              <p class="mt-0.5 text-xs text-slate-500">
                atau pilih file dari perangkat
              </p>

              <button
                type="button"
                :disabled="isCheckingAi"
                @click="triggerFileInput"
                class="mt-3.5 rounded-xl bg-[#2D6BE4] px-6 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
              >
                Pilih File
              </button>

              <p class="mt-3 text-xs font-medium text-slate-400">
                JPG, PNG, PDF &nbsp;|&nbsp; Maks 10 MB
              </p>
            </div>

            <!-- BUBBLE KETIK JAWABAN LANGSUNG -->
            <div class="space-y-3 rounded-2xl border border-[#C5E4FA] bg-[#F4FAFF] p-5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <label class="flex items-center gap-2 text-xs font-semibold text-[#0A2540] sm:text-sm">
                  <span class="flex h-6 w-6 items-center justify-center rounded-full bg-[#2D6BE4] text-xs text-white">💬</span>
                  Atau ketik jawaban kamu di sini
                </label>

                <button
                  v-if="taskQuestions.length > 1"
                  type="button"
                  :disabled="isCheckingAi"
                  @click="showPerQuestionBubble = !showPerQuestionBubble"
                  class="text-xs font-medium text-[#2D6BE4] underline hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                >
                  {{ showPerQuestionBubble ? 'Gunakan 1 kolom teks gabungan' : 'Ketik per nomor soal (' + taskQuestions.length + ' soal)' }}
                </button>
              </div>

              <!-- Mode 1: Ketik per nomor soal (full-width textarea agar jawaban panjang nyaman dibaca & diedit) -->
              <div v-if="showPerQuestionBubble && editableQuestions.length > 0" class="max-h-72 overflow-y-auto space-y-3 pr-1">
                <div
                  v-for="(q, idx) in editableQuestions"
                  :key="q.id || idx"
                  class="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2"
                >
                  <p class="text-xs font-semibold text-[#0A2540] whitespace-pre-line leading-relaxed">
                    {{ q.id || idx + 1 }}. {{ stripLeadingQuestionNumber(q.question) }}
                  </p>
                  <textarea
                    v-model="perQuestionInputs[q.id]"
                    rows="2"
                    :disabled="isCheckingAi"
                    :placeholder="`Ketik jawaban ${isRetryMode ? 'revisi ' : ''}untuk soal nomor ${q.id || idx + 1}...`"
                    class="w-full rounded-xl border border-slate-300 bg-[#F8FBFF] px-3.5 py-2.5 text-sm text-[#0f2852] outline-none transition focus:border-[#2D6BE4] focus:bg-white disabled:opacity-60"
                  ></textarea>
                </div>
              </div>

              <!-- Mode 2: Bubble Textarea Utama -->
              <div v-else>
                <textarea
                  v-model="answerText"
                  rows="4"
                  :disabled="isCheckingAi"
                  :placeholder="
                    isRetryMode
                      ? 'Opsional: ketik jawaban revisi untuk soal yang masih salah di sini (pisahkan dengan nomor soal), atau cukup unggah file revisi di atas...'
                      : taskQuestions.length === 1
                        ? `Ketik jawabanmu untuk soal: &quot;${stripLeadingQuestionNumber(taskQuestions[0]?.question || '').replace(/\s+/g, ' ').slice(0, 80)}${stripLeadingQuestionNumber(taskQuestions[0]?.question || '').length > 80 ? '...' : ''}&quot;...`
                        : 'Ketik atau tempel jawabanmu di sini (jika lebih dari 1 soal, pisahkan dengan baris baru atau nomor 1. 2. dst)...'
                  "
                  class="w-full rounded-2xl border border-slate-300 bg-white p-4 text-sm text-[#0f2852] shadow-2xs outline-none transition focus:border-[#2D6BE4] placeholder:text-slate-400 disabled:opacity-60"
                ></textarea>
              </div>
            </div>

            <!-- Indikator Proses Pemeriksaan AI -->
            <div
              v-if="isCheckingAi"
              data-testid="answer-checking-banner"
              class="flex items-center gap-3 rounded-2xl border border-[#B8DCFA] bg-[#F4FAFF] px-4 py-3 text-xs font-medium text-[#0A2540] sm:text-sm"
            >
              <span
                class="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-[#93C5FD] border-t-[#2D6BE4]"
              ></span>
              <span>
                AI sedang membaca jawabanmu dan membandingkannya dengan setiap soal... Mohon tunggu beberapa detik.
              </span>
            </div>

            <p
              v-if="errorMessage"
              data-testid="answer-error-banner"
              class="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-600 sm:text-sm"
            >
              ⚠️ {{ errorMessage }}
            </p>

            <!-- Bagian Bawah: Opsi Langsung Lihat Jawaban & Tombol Lanjutkan -->
            <div class="flex flex-wrap items-center justify-between gap-4 pt-2">
              <div>
                <p class="text-xs font-medium text-[#0A2540]">
                  Atau mau langsung melihat jawaban
                </p>
                <button
                  type="button"
                  :disabled="isCheckingAi"
                  @click="handleStudyMode"
                  class="mt-2 rounded-xl border border-[#2D6BE4] bg-white px-5 py-2 text-xs font-medium text-[#2D6BE4] transition hover:bg-sky-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                >
                  Lihat jawaban
                </button>
              </div>

              <div>
                <button
                  type="button"
                  data-testid="answer-evaluate-btn"
                  :disabled="isCheckingAi"
                  @click="handleContinue"
                  class="inline-flex items-center justify-center gap-2 rounded-xl bg-[#2D6BE4] px-7 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-65 cursor-pointer"
                >
                  <span
                    v-if="isCheckingAi"
                    class="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/40 border-t-white"
                  ></span>
                  <span v-if="isCheckingAi" class="inline-flex items-center">
                    <span>AI Sedang Memeriksa</span>
                    <span class="ai-loading-dots" aria-hidden="true">
                      <span class="ai-dot">.</span><span class="ai-dot">.</span><span class="ai-dot">.</span>
                    </span>
                  </span>
                  <span v-else>{{ isRetryMode ? 'Periksa Ulang Jawaban (AI)' : 'Periksa Jawaban (AI)' }}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>

<style scoped>
.ai-loading-dots {
  display: inline-flex;
  align-items: center;
  margin-left: 1px;
}

.ai-dot {
  display: inline-block;
  opacity: 0.2;
  animation: equestCheckingDots 1.2s infinite ease-in-out;
}

.ai-dot:nth-child(1) {
  animation-delay: 0s;
}

.ai-dot:nth-child(2) {
  animation-delay: 0.2s;
}

.ai-dot:nth-child(3) {
  animation-delay: 0.4s;
}

@keyframes equestCheckingDots {
  0%,
  20% {
    opacity: 0.2;
    transform: translateY(0);
  }
  50% {
    opacity: 1;
    transform: translateY(-2px);
  }
  80%,
  100% {
    opacity: 0.2;
    transform: translateY(0);
  }
}
</style>
