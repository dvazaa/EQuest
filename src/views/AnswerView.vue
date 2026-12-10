<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Navbar from '../components/Navbar.vue'
import MathRichText from '../components/MathRichText.vue'
import {
  getCurrentUser,
  getUserTasks,
  updateTask,
  recordTaskCompletion,
  evaluateSingleAnswer,
  DEFAULT_DATABASE_QUESTIONS,
} from '../utils/equestState'

const route = useRoute()
const router = useRouter()

const taskId = route.query.id || route.query.taskId || '1'
const viewMode = ref(route.query.mode || 'eval') // 'study' | 'eval' | 'score'
const activeTab = ref('all') // 'all' | 'correct' | 'wrong'

const currentUser = ref(null)
const tasks = ref([])
const questions = ref([...DEFAULT_DATABASE_QUESTIONS])
const remainingAttempts = ref(2)
const isEditing = ref(false)
const correctionInputs = ref({})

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
      remainingAttempts.value = existingTask.remainingAttempts
    }
  }

  // Initialize correction inputs for incorrect questions
  questions.value.forEach((q) => {
    if (!q.isCorrect) {
      correctionInputs.value[q.id] = q.userAnswer
    }
  })
}

onMounted(() => {
  loadData()
})

const task = computed(() => {
  return tasks.value.find((t) => String(t.id) === String(taskId)) || {
    fileName: 'soal_latihan.pdf',
    name: 'soal_latihan.pdf',
    questionCount: 10,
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

const earnedXp = computed(() => {
  return correctCount.value * 10
})

const earnedTickets = computed(() => {
  return totalScore.value >= 80 ? 1 : 0
})

// Cek apakah pengguna memilih "Lihat jawaban" langsung tanpa mengirimkan jawaban sendiri
const isDirectStudy = computed(() => {
  if (route.query.direct === '1') return true
  if (task.value?.directStudy === true && !task.value?.hasSubmittedAnswer) return true
  return false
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

function handleFinishStudy() {
  const email = currentUser.value?.email
  // Jika pengguna memilih "Lihat jawaban" langsung tanpa mengerjakan sendiri -> LANGSUNG SELESAI TANPA POIN!
  if (isDirectStudy.value) {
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

  // Jika pengguna sebelumnya sudah mengerjakan/mengunggah jawaban sendiri, berikan poin reward dan tampilkan Skor Akhir
  handleFinishCorrection()
}

function handleFinishCorrection() {
  const email = currentUser.value?.email
  if (email) {
    recordTaskCompletion(email, task.value, earnedXp.value, earnedTickets.value)
    updateTask(email, taskId, {
      questions: questions.value,
      status: 'Selesai',
      userScore: totalScore.value,
    })
    tasks.value = getUserTasks(email)
  }
  isEditing.value = false
  viewMode.value = 'score'
}

function handlePerbaikiJawaban() {
  if (!isEditing.value) {
    isEditing.value = true
    return
  }

  // Submit corrections
  if (remainingAttempts.value > 0) {
    remainingAttempts.value -= 1
  }

  // Check user answers against correct ones
  questions.value.forEach((q) => {
    if (!q.isCorrect && correctionInputs.value[q.id] !== undefined) {
      const rawInput = String(correctionInputs.value[q.id]).trim()
      if (rawInput) {
        q.userAnswer = rawInput
        q.isCorrect = evaluateSingleAnswer(rawInput, q.correctAnswer, q.question)
      }
    }
  })

  const email = currentUser.value?.email
  if (email) {
    updateTask(email, taskId, {
      questions: questions.value,
      remainingAttempts: remainingAttempts.value,
      userScore: totalScore.value,
    })
  }

  isEditing.value = false
}

function handleClaimReward() {
  const email = currentUser.value?.email
  if (email) {
    recordTaskCompletion(email, task.value, earnedXp.value, earnedTickets.value)
    updateTask(email, taskId, {
      status: 'Selesai',
      userScore: totalScore.value,
    })
  }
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

                  <!-- Ringkasan Evaluasi AI untuk Jawaban Benar -->
                  <div
                    v-if="item.isCorrect && (item.aiFeedback || item.hint)"
                    class="mt-2 rounded-xl border border-[#C6F0D6] bg-[#F4FDF7] px-3.5 py-2 text-xs text-slate-700 leading-relaxed"
                  >
                    <span class="font-semibold text-[#15803D]">Catatan AI: </span>
                    <MathRichText :content="item.aiFeedback || item.hint" inline />
                  </div>

                  <!-- Jawaban Benar, Penjelasan AI & Retry Input jika salah -->
                  <div v-if="!item.isCorrect" class="mt-2.5 space-y-2">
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
                        :content="item.aiFeedback || item.explanation || item.hint || 'Jawaban belum tepat. Periksa kembali langkah perhitungan atau konsep utama soal.'"
                      />
                    </div>

                    <div v-if="isEditing" class="flex items-center gap-2 pt-1">
                      <input
                        v-model="correctionInputs[item.id]"
                        type="text"
                        placeholder="Tuliskan jawaban perbaikan..."
                        class="w-80 max-w-full rounded-xl border border-red-300 bg-white px-3 py-1.5 text-xs text-[#0A2540] outline-none focus:border-[#2D6BE4]"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <!-- XP Badge & Tombol Penjelasan di kanan -->
              <div class="flex flex-col items-end gap-2 shrink-0">
                <span
                  class="rounded-full px-3 py-1 text-xs font-medium"
                  :class="
                    item.isCorrect
                      ? 'bg-[#E1F7E9] text-[#16A34A]'
                      : 'bg-[#DDF0FD] text-[#2D6BE4]'
                  "
                >
                  {{ item.isCorrect ? '+10 XP' : '+10 XP jika benar' }}
                </span>
                <button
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
            @click="viewMode = 'study'"
            class="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer"
          >
            Lihat Kunci Jawaban
          </button>

          <div class="flex flex-wrap items-center gap-3">
            <button
              v-if="wrongCount > 0 && remainingAttempts > 0"
              type="button"
              @click="handlePerbaikiJawaban"
              class="rounded-xl border border-[#2D6BE4] bg-[#EAF5FD] px-5 py-2.5 text-xs font-medium text-[#2D6BE4] transition hover:bg-sky-100 cursor-pointer"
            >
              {{ isEditing ? '✓ Simpan & Periksa Ulang' : `Perbaiki Jawaban (${remainingAttempts}x sisa)` }}
            </button>

            <button
              type="button"
              @click="handleFinishCorrection"
              class="rounded-xl bg-[#2D6BE4] px-7 py-2.5 text-xs font-medium text-white shadow-sm transition hover:bg-blue-700 cursor-pointer"
            >
              Selesai &amp; Ambil Poin (+{{ earnedXp }} XP)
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
