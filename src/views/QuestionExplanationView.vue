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
  DEFAULT_DATABASE_QUESTIONS,
} from '../utils/equestState'

const route = useRoute()
const router = useRouter()

const taskId = route.query.taskId || '1'
const currentIndex = ref(Number(route.query.questionIndex || 0))

const currentUser = ref(null)
const tasks = ref([])
const serverTask = ref(null)
const isKeyLocked = ref(false)
const userPrompt = ref('')
const isAskingAi = ref(false)
const aiChatReplies = ref([])

onMounted(async () => {
  currentUser.value = getCurrentUser()
  if (currentUser.value?.email) {
    tasks.value = getUserTasks(currentUser.value.email)
    try {
      const res = await fetch(
        `${API_BASE_URL}/api/tasks/${encodeURIComponent(String(taskId))}/evaluation`,
        {
          method: 'GET',
          headers: { ...getAuthHeaders() },
        }
      )
      if (res.ok) {
        const payload = await res.json().catch(() => null)
        if (payload?.success && payload?.task) {
          serverTask.value = payload.task
          isKeyLocked.value = !payload.keyUnlocked
        }
      }
    } catch (_) {
      // ignore offline
    }
  }
})

const task = computed(() => {
  if (serverTask.value) return serverTask.value
  return tasks.value.find((t) => String(t.id) === String(taskId)) || tasks.value[0] || {
    fileName: 'soal_latihan.pdf',
    questions: DEFAULT_DATABASE_QUESTIONS,
  }
})

const questions = computed(() => {
  return task.value?.questions || DEFAULT_DATABASE_QUESTIONS
})

const currentQuestion = computed(() => {
  return questions.value[currentIndex.value] || questions.value[0]
})

const isCodeExample = computed(() => {
  const code = (currentQuestion.value?.exampleCode || '').toLowerCase()
  const q = (currentQuestion.value?.question || '').toLowerCase()
  return (
    q.includes('sql') ||
    q.includes('kode') ||
    q.includes('pemrograman') ||
    q.includes('html') ||
    q.includes('css') ||
    code.includes('select ') ||
    code.includes('create table') ||
    code.includes('insert into') ||
    code.includes('console.log') ||
    code.includes('class ')
  )
})

function goToNextQuestion() {
  if (currentIndex.value < questions.value.length - 1) {
    currentIndex.value++
    userPrompt.value = ''
    aiChatReplies.value = []
  } else {
    goBackToAnswer()
  }
}

function goBackToAnswer() {
  router.push({
    path: '/answer',
    query: {
      id: taskId,
      mode: route.query.fromMode || 'study',
      ...(route.query.direct ? { direct: route.query.direct } : {}),
    },
  })
}

async function handleAskAi() {
  if (!userPrompt.value.trim() || isAskingAi.value) return

  const promptText = userPrompt.value.trim()
  userPrompt.value = ''
  isAskingAi.value = true

  try {
    const res = await fetch(`${API_BASE_URL}/api/ask-question-ai`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: currentQuestion.value.question,
        currentAnswer: currentQuestion.value.correctAnswer,
        userPrompt: promptText,
      }),
    })

    const data = await res.json()
    aiChatReplies.value.push({
      user: promptText,
      ai:
        data.reply ||
        `Untuk soal "${currentQuestion.value.question}", kunci utamanya adalah "${currentQuestion.value.correctAnswer}". ${currentQuestion.value.explanation || ''}`,
    })
  } catch (err) {
    // Instant fallback kontekstual sesuai soal yang sedang dibuka
    aiChatReplies.value.push({
      user: promptText,
      ai: `Tentu! Terkait pertanyaanmu "${promptText}" pada soal "${currentQuestion.value.question}":\nInti jawabannya adalah "${currentQuestion.value.correctAnswer}". ${currentQuestion.value.explanation || ''} Tips mengingatnya: ${currentQuestion.value.memoryTip || 'Pahami konsep intinya secara bertahap.'}`,
    })
  } finally {
    isAskingAi.value = false
  }
}
</script>

<template>
  <div class="min-h-screen bg-[#D8EDFB] text-[#0f2852] font-sans antialiased">
    <Navbar />

    <main class="mx-auto max-w-[1280px] px-4 pb-12 pt-6 sm:px-8">
      <!-- Header -->
      <section class="mb-6">
        <h1 class="text-xl font-semibold text-[#0A2540] sm:text-2xl">
          Penjelasan Soal
        </h1>
        <p class="mt-1 text-xs text-slate-600 sm:text-sm">
          {{ task.fileName || 'jawaban_latihan.pdf' }} &nbsp;|&nbsp; Soal {{ currentIndex + 1 }} dari {{ questions.length }}
        </p>
      </section>

      <!-- Kunci Jawaban Terkunci Sebelum Finalisasi / Konfirmasi Lihat Kunci -->
      <div
        v-if="isKeyLocked"
        class="mx-auto max-w-xl rounded-3xl border border-[#C5E4FA] bg-white p-6 text-center shadow-2xs space-y-4 sm:p-8"
      >
        <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EAF5FD] text-xl">
          🔒
        </div>
        <h2 class="text-lg font-semibold text-[#0A2540]">
          Kunci Jawaban &amp; Penjelasan AI Masih Terkunci
        </h2>
        <p class="text-xs text-slate-600 leading-relaxed sm:text-sm">
          Demi keadilan penilaian, kunci jawaban dan penjelasan AI baru dapat dilihat setelah kamu menyelesaikan evaluasi (<strong>Selesai &amp; Ambil Poin</strong>) atau mengonfirmasi <strong>Lihat Kunci Jawaban</strong> di halaman hasil evaluasi.
        </p>
        <div class="pt-2">
          <button
            type="button"
            @click="router.push({ path: '/answer', query: { id: taskId, mode: 'eval' } })"
            class="rounded-xl bg-[#2D6BE4] px-6 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700 cursor-pointer"
          >
            Kembali ke Halaman Evaluasi
          </button>
        </div>
      </div>

      <!-- Layout 3 Kolom: Robot | Main Card | Sidebar Info -->
      <div v-else class="grid items-start gap-6 lg:grid-cols-[260px_1fr_300px] lg:gap-7">
        <!-- 1. Robot Mascot (Kiri) -->
        <div class="hidden lg:flex items-center justify-center pt-8">
          <img
            src="../assets/images/robot_nunjuk.png"
            alt="Mascot EQuest"
            class="max-h-[340px] w-auto object-contain"
          />
        </div>

        <!-- 2. Kartu Utama Penjelasan Soal (Tengah) -->
        <div class="min-w-0 rounded-3xl border border-[#C5E4FA] bg-white p-5 shadow-2xs space-y-6 sm:p-7">
          <!-- Soal & Jawaban Singkat -->
          <div>
            <div class="flex items-start gap-3">
              <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#EAF5FD] text-xs font-semibold text-[#2D6BE4]">
                {{ currentIndex + 1 }}
              </span>
              <div class="min-w-0 flex-1 text-base font-semibold text-[#0A2540] leading-relaxed">
                <MathRichText :content="currentQuestion.question" />
              </div>
            </div>

            <div class="mt-3 ml-0 inline-flex flex-wrap items-center gap-2 rounded-xl bg-[#E1F7E9] px-3.5 py-1.5 text-xs font-medium text-[#16A34A] sm:ml-10">
              <span>Jawaban</span>
              <MathRichText
                :content="currentQuestion.correctAnswer"
                inline
                class="font-semibold text-[#0F6F32] break-words"
              />
            </div>
          </div>

          <!-- AI Explanation Block -->
          <div class="rounded-2xl bg-[#EAF5FD] p-5">
            <div class="flex items-start gap-3">
              <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#2D6BE4] text-xs font-semibold text-white">
                AI
              </span>
              <div class="min-w-0 flex-1">
                <h3 class="text-sm font-semibold text-[#0A2540]">
                  Kenapa jawabannya begitu?
                </h3>
                <div class="mt-2 text-xs sm:text-sm leading-relaxed text-slate-700">
                  <MathRichText :content="currentQuestion.explanation" />
                </div>
              </div>
            </div>
          </div>

          <!-- Contoh Penggunaan / Contoh Sederhana -->
          <div v-if="currentQuestion.exampleCode" class="space-y-2">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-slate-700">
              {{ isCodeExample ? 'Contoh penggunaan' : 'Contoh sederhana' }}
            </h3>

            <div
              v-if="isCodeExample"
              class="rounded-2xl bg-[#1A2234] p-5 font-mono text-xs sm:text-sm text-sky-200"
            >
              <pre class="overflow-x-auto whitespace-pre">{{ currentQuestion.exampleCode }}</pre>
            </div>
            <div
              v-else
              class="rounded-2xl border border-[#C5E4FA] bg-[#F8FBFF] p-5 text-xs sm:text-sm font-medium text-[#0A2540]"
            >
              <MathRichText :content="currentQuestion.exampleCode" />
            </div>

            <p class="text-xs text-slate-500">
              <MathRichText :content="currentQuestion.exampleCaption" inline />
            </p>
          </div>

          <!-- Riwayat Tanya AI (Jika ada interaksi) -->
          <div v-if="aiChatReplies.length > 0" class="space-y-3 pt-2">
            <div
              v-for="(chat, cIdx) in aiChatReplies"
              :key="cIdx"
              class="space-y-2 rounded-2xl bg-slate-50 border border-slate-200 p-4 text-xs"
            >
              <p class="font-semibold text-[#2D6BE4]">
                💬 Pertanyaanmu: {{ chat.user }}
              </p>
              <div class="leading-relaxed text-slate-700 space-y-1">
                <p class="font-semibold text-[#0A2540]">🤖 AI EQuest:</p>
                <MathRichText :content="chat.ai" />
              </div>
            </div>
          </div>

          <!-- Input "Masih bingung? Tanya AI tentang soal ini..." -->
          <div class="flex flex-wrap items-center gap-2 pt-2">
            <input
              v-model="userPrompt"
              type="text"
              placeholder="Masih bingung? Tanya AI tentang soal ini..."
              @keyup.enter="handleAskAi"
              class="min-w-0 flex-1 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-[#0A2540] outline-none transition focus:border-[#2D6BE4] placeholder:text-slate-400"
            />
            <button
              type="button"
              @click="handleAskAi"
              :disabled="isAskingAi || !userPrompt.trim()"
              class="shrink-0 rounded-xl bg-[#2D6BE4] px-5 py-2.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:opacity-50 sm:px-6 cursor-pointer"
            >
              {{ isAskingAi ? '...' : 'Tanya' }}
            </button>
          </div>

          <!-- Tombol Navigasi Bawah -->
          <div class="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              @click="goBackToAnswer"
              class="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 sm:px-5 cursor-pointer"
            >
              Kembali ke Daftar
            </button>

            <button
              type="button"
              @click="goToNextQuestion"
              class="rounded-xl bg-[#2D6BE4] px-5 py-2.5 text-xs font-medium text-white transition hover:bg-blue-700 sm:px-6 cursor-pointer"
            >
              {{ currentIndex < questions.length - 1 ? `Soal ${currentIndex + 2} →` : 'Selesai Pembahasan ✓' }}
            </button>
          </div>
        </div>

        <!-- 3. Sidebar Kanan (Istilah Penting & Cara Mudah Mengingat) -->
        <div class="space-y-5">
          <!-- Card: Istilah Penting -->
          <div class="rounded-3xl border border-[#C5E4FA] bg-white p-6 shadow-2xs space-y-4">
            <h3 class="text-sm font-semibold text-[#0A2540]">
              Istilah Penting
            </h3>

            <div class="space-y-3.5 text-xs divide-y divide-slate-100">
              <div
                v-for="(term, tIdx) in currentQuestion.terms"
                :key="tIdx"
                class="pt-2.5 first:pt-0"
              >
                <p class="font-semibold text-[#0A2540]">
                  <MathRichText :content="term.name" inline />
                </p>
                <p class="mt-0.5 text-slate-500 leading-relaxed">
                  <MathRichText :content="term.desc" inline />
                </p>
              </div>
            </div>
          </div>

          <!-- Card: Cara Mudah Mengingat -->
          <div class="rounded-3xl border border-[#C5E4FA] bg-white p-6 shadow-2xs space-y-3">
            <h3 class="text-sm font-semibold text-[#0A2540]">
              Cara Mudah Mengingat
            </h3>
            <div class="text-xs leading-relaxed text-slate-600">
              <MathRichText :content="currentQuestion.memoryTip" />
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>
