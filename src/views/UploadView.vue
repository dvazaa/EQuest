<script setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import Navbar from '../components/Navbar.vue'
import {
  API_BASE_URL,
  getCurrentUser,
  getUserTasks,
  saveUserTasks,
  getUserStats,
  saveUserStats,
} from '../utils/equestState'

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
const ALLOWED_EXTENSIONS = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'txt'])

const router = useRouter()
const fileInput = ref(null)
const selectedFile = ref(null)
const questionText = ref('')
const isUploaded = ref(false)
const isAnalyzing = ref(false)
const errorMessage = ref('')

function triggerFileInput() {
  if (isAnalyzing.value) return
  fileInput.value?.click()
}

function acceptIncomingFile(file) {
  if (!file) return
  errorMessage.value = ''

  const ext = (file.name.split('.').pop() || '').trim().toLowerCase()
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    errorMessage.value = 'Format file belum didukung. Gunakan file PDF, JPG, atau PNG.'
    if (fileInput.value) fileInput.value.value = ''
    return
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    errorMessage.value = 'Ukuran file melebihi batas maksimal 10 MB. Pilih file yang lebih kecil.'
    if (fileInput.value) fileInput.value.value = ''
    return
  }

  if (file.size === 0) {
    errorMessage.value = 'File yang dipilih kosong (0 KB). Periksa kembali file soal kamu.'
    if (fileInput.value) fileInput.value.value = ''
    return
  }

  selectedFile.value = {
    name: file.name,
    size: Math.max(1, Math.round(file.size / 1024)) + ' KB',
    type: ext.toUpperCase() || 'PDF',
    raw: file,
  }
  isUploaded.value = true
}

function handleFileChange(event) {
  const file = event.target.files?.[0]
  acceptIncomingFile(file)
}

function handleDrop(event) {
  event.preventDefault()
  if (isAnalyzing.value) return
  const file = event.dataTransfer?.files?.[0]
  acceptIncomingFile(file)
}

function handleReset() {
  if (isAnalyzing.value) return
  selectedFile.value = null
  isUploaded.value = false
  questionText.value = ''
  errorMessage.value = ''
  if (fileInput.value) {
    fileInput.value.value = ''
  }
}

async function handleContinue() {
  if (isAnalyzing.value) return

  const user = getCurrentUser()
  if (!user?.email) {
    router.push('/login')
    return
  }

  const trimmedText = questionText.value.trim()
  if (!selectedFile.value?.raw && !trimmedText) {
    errorMessage.value = 'Silakan unggah file soal atau ketik teks soal terlebih dahulu.'
    return
  }

  errorMessage.value = ''
  isAnalyzing.value = true

  try {
    let extractedText = trimmedText
    // Jika pengguna mengunggah file .txt, baca isi teksnya untuk dikirim ke analisis Gemini AI
    if (
      !extractedText &&
      selectedFile.value?.raw &&
      selectedFile.value.name.toLowerCase().endsWith('.txt')
    ) {
      try {
        extractedText = (await selectedFile.value.raw.text()).trim()
      } catch (_) {
        // Lanjutkan pengiriman file ke server bila pembacaan lokal gagal
      }
    }

    let taskQuestions = []
    let analyzeErrorMsg = ''

    // Hubungi backend AI (/api/analyze) untuk ekstraksi dokumen PDF/gambar & analisis soal oleh Gemini AI sungguhan
    const controller = new AbortController()
    const timeoutMs = selectedFile.value?.raw ? 90000 : 45000
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    try {
      const formData = new FormData()
      if (extractedText) formData.append('questionText', extractedText)
      if (selectedFile.value?.raw) formData.append('file', selectedFile.value.raw)

      const res = await fetch(`${API_BASE_URL}/api/analyze`, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      })

      const payload = await res.json().catch(() => ({}))
      if (res.ok && payload?.success !== false && Array.isArray(payload.questions) && payload.questions.length > 0) {
        taskQuestions = payload.questions
      } else {
        analyzeErrorMsg =
          payload?.message ||
          `Server gagal memproses soal dengan AI (HTTP ${res.status}). Silakan coba lagi.`
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        analyzeErrorMsg =
          'Waktu analisis AI habis karena dokumen cukup besar atau layanan AI sedang padat. Silakan klik Lanjutkan sekali lagi atau unggah potongan halaman soal.'
      } else {
        analyzeErrorMsg =
          'Tidak dapat terhubung ke server analisis AI EQuest. Pastikan koneksi internet dan server backend aktif.'
      }
    } finally {
      clearTimeout(timer)
    }

    // Jangan pernah menggunakan mode simulasi atau soal dummy — tampilkan pesan error yang jelas
    if (taskQuestions.length === 0) {
      errorMessage.value =
        analyzeErrorMsg ||
        'Gagal menganalisis soal dari file yang diunggah. Pastikan isi PDF/gambar terbaca jelas dan layanan Gemini AI aktif.'
      return
    }

    const email = user.email
    const existingTasks = getUserTasks(email)

    const newTaskId = Date.now()
    const singleLinePreview = (taskQuestions[0]?.question || '')
      .replace(/\s+/g, ' ')
      .trim()
    const shortTitle =
      extractedText || singleLinePreview
        ? `Soal: ${singleLinePreview.slice(0, 38) || 'Latihan'}${singleLinePreview.length > 38 ? '...' : ''}`
        : null
    const fileName = selectedFile.value?.name || shortTitle || 'soal_latihan.pdf'
    const fileType = selectedFile.value?.type || (extractedText ? 'TEKS' : 'PDF')
    const fileSize =
      selectedFile.value?.size ||
      `${Math.max(1, Math.ceil((extractedText.length || 500) / 1024))} KB`

    const newTask = {
      id: newTaskId,
      name: fileName,
      fileName: fileName,
      fileSize: fileSize,
      fileType: fileType,
      rawQuestionText:
        extractedText || taskQuestions.map((q, i) => `${i + 1}. ${q.question}`).join('\n\n'),
      questionCount: taskQuestions.length,
      uploadDate: new Date().toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
      status: 'Sedang Dikerjakan',
      remainingAttempts: 2,
      questions: taskQuestions,
      userScore: 0,
    }

    existingTasks.unshift(newTask)
    saveUserTasks(email, existingTasks)

    // Update statistik unggahan berkas & streak aktif pengguna ini
    const stats = getUserStats(email)
    stats.filesUploaded = (stats.filesUploaded || 0) + 1
    stats.activityMonth = (stats.activityMonth || 0) + 1
    if ((stats.streak || 0) === 0) {
      stats.streak = 1
    }
    saveUserStats(email, stats)

    // Arahkan ke halaman pengerjaan & pemeriksaan jawaban hasil analisis AI
    await router.push({
      path: '/answer-upload',
      query: { taskId: newTaskId },
    })
  } finally {
    isAnalyzing.value = false
  }
}
</script>

<template>
  <div class="min-h-screen bg-[#D8EDFB] text-[#0f2852] font-sans antialiased">
    <Navbar />

    <main class="mx-auto max-w-[1280px] px-4 pb-12 pt-6 sm:px-8">
      <!-- Judul Halaman -->
      <section class="mb-6">
        <h1 class="text-xl font-semibold text-[#0A2540] sm:text-2xl">
          Upload Soal
        </h1>
        <p class="mt-1 text-xs text-slate-600 sm:text-sm">
          Unggah soal yang ingin kamu kerjakan dan pahami bersama AI
        </p>
      </section>

      <!-- Main Box Container Card -->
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

          <!-- Kanan: Form Upload / Status Uploaded -->
          <div class="min-w-0">
            <!-- Hidden File Input -->
            <input
              ref="fileInput"
              type="file"
              accept=".pdf,.png,.jpg,.jpeg"
              class="hidden"
              @change="handleFileChange"
            />

            <!-- Kondisi 1: Tampilan File Berhasil Diunggah -->
            <div v-if="isUploaded" class="space-y-6">
              <div>
                <h2 class="text-lg font-semibold text-[#0A2540] sm:text-xl">
                  Soal Berhasil Diunggah
                </h2>
                <p class="mt-1 text-xs text-slate-500 sm:text-sm">
                  {{
                    isAnalyzing
                      ? 'AI EQuest sedang membaca dokumen dan menganalisis soal kamu...'
                      : 'File kamu siap diperiksa'
                  }}
                </p>
              </div>

              <!-- File Info Card -->
              <div class="flex items-center gap-4 rounded-2xl bg-[#EAF5FD] p-4 sm:gap-5 sm:p-6">
                <div class="flex h-14 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white shadow-2xs">
                  <svg
                    class="h-7 w-7 text-slate-700"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                </div>

                <div class="min-w-0 flex-1">
                  <p class="break-all text-sm font-semibold text-[#0A2540] sm:text-base">
                    {{ selectedFile?.name }} &bull; {{ selectedFile?.type }} &bull; {{ selectedFile?.size }}
                  </p>
                </div>
              </div>

              <!-- Indikator Proses Analisis AI -->
              <div
                v-if="isAnalyzing"
                data-testid="upload-analyzing-banner"
                class="flex items-center gap-3 rounded-2xl border border-[#B8DCFA] bg-[#F4FAFF] px-4 py-3 text-xs font-medium text-[#0A2540] sm:text-sm"
              >
                <span
                  class="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-[#93C5FD] border-t-[#2D6BE4]"
                ></span>
                <span>
                  Mengekstrak isi soal &amp; menyusun pembahasan AI... Mohon tunggu beberapa detik.
                </span>
              </div>

              <!-- Pesan Error yang Jelas bila Ekstraksi / Koneksi Gagal -->
              <p
                v-if="errorMessage"
                data-testid="upload-error-banner"
                class="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-600 sm:text-sm"
              >
                ⚠️ {{ errorMessage }}
              </p>

              <!-- Tombol Aksi -->
              <div class="flex flex-wrap justify-end gap-3 pt-4 sm:gap-4">
                <button
                  type="button"
                  :disabled="isAnalyzing"
                  @click="handleReset"
                  class="rounded-xl border border-[#2D6BE4] bg-white px-6 py-2.5 text-sm font-medium text-[#2D6BE4] transition hover:bg-sky-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                >
                  Kembali
                </button>
                <button
                  type="button"
                  data-testid="upload-continue-btn"
                  :disabled="isAnalyzing"
                  @click="handleContinue"
                  class="inline-flex items-center justify-center gap-2 rounded-xl bg-[#2D6BE4] px-7 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-65 cursor-pointer"
                >
                  <span
                    v-if="isAnalyzing"
                    class="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/40 border-t-white"
                  ></span>
                  <span v-if="isAnalyzing" class="inline-flex items-center">
                    <span>AI Sedang Menganalisis</span>
                    <span class="ai-loading-dots" aria-hidden="true">
                      <span class="ai-dot">.</span><span class="ai-dot">.</span><span class="ai-dot">.</span>
                    </span>
                  </span>
                  <span v-else>Lanjutkan</span>
                </button>
              </div>
            </div>

            <!-- Kondisi 2: Form Upload Awal -->
            <div v-else class="space-y-6">
              <div>
                <h2 class="text-lg font-semibold text-[#0A2540] sm:text-xl">
                  Unggah Soal Kamu
                </h2>
                <p class="mt-1 text-xs text-slate-500 sm:text-sm">
                  Pilih foto atau file tugas dari perangkatmu
                </p>
              </div>

              <!-- Dashed Drop Area -->
              <div
                @dragover.prevent
                @drop="handleDrop"
                class="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#88B8EF] bg-transparent p-8 text-center transition hover:bg-sky-50/50"
              >
                <!-- Upload Cloud Icon -->
                <svg
                  class="h-12 w-12 text-[#2D6BE4]"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                </svg>

                <p class="mt-3 text-sm font-semibold text-[#2D6BE4] sm:text-base">
                  Tarik dan letakkan file di sini
                </p>
                <p class="mt-0.5 text-xs text-slate-500">
                  atau pilih file dari perangkat
                </p>

                <button
                  type="button"
                  @click="triggerFileInput"
                  class="mt-4 rounded-xl bg-[#2D6BE4] px-6 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-blue-700 cursor-pointer"
                >
                  Pilih File
                </button>

                <p class="mt-4 text-xs font-medium text-slate-400">
                  JPG, PNG, PDF &nbsp;|&nbsp; Maks 10 MB
                </p>
              </div>

              <!-- Input Alternatif Teks Soal -->
              <div class="space-y-2">
                <label class="text-xs font-medium text-[#0A2540]">
                  Atau tempel teks soal
                </label>
                <textarea
                  v-model="questionText"
                  rows="3"
                  placeholder="Ketik atau tempel soal disini (bisa 1 soal atau beberapa soal bernomor 1. 2. dst)..."
                  class="w-full rounded-2xl border border-slate-300 bg-[#F8FBFF] p-4 text-sm text-[#0f2852] outline-none transition focus:border-[#2D6BE4] focus:bg-white placeholder:text-slate-400"
                ></textarea>
              </div>

              <p
                v-if="errorMessage"
                class="rounded-xl bg-red-50 px-4 py-2.5 text-xs font-medium text-red-600"
              >
                ⚠️ {{ errorMessage }}
              </p>

              <!-- Tombol Lanjutkan -->
              <div class="flex justify-end pt-2">
                <button
                  type="button"
                  :disabled="isAnalyzing"
                  @click="handleContinue"
                  class="inline-flex items-center justify-center gap-2 rounded-xl px-7 py-2.5 text-sm font-medium text-white transition shadow-sm disabled:cursor-not-allowed disabled:opacity-65"
                  :class="
                    selectedFile || questionText.trim()
                      ? 'bg-[#2D6BE4] hover:bg-blue-700 cursor-pointer'
                      : 'bg-[#A3C4F3] cursor-pointer hover:bg-[#2D6BE4]'
                  "
                >
                  <span
                    v-if="isAnalyzing"
                    class="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/40 border-t-white"
                  ></span>
                  <span v-if="isAnalyzing" class="inline-flex items-center">
                    <span>AI Sedang Menganalisis</span>
                    <span class="ai-loading-dots" aria-hidden="true">
                      <span class="ai-dot">.</span><span class="ai-dot">.</span><span class="ai-dot">.</span>
                    </span>
                  </span>
                  <span v-else>Lanjutkan</span>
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
  animation: equestAnalyzingDots 1.2s infinite ease-in-out;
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

@keyframes equestAnalyzingDots {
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
