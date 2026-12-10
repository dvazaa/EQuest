<script setup>
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import Navbar from '../components/Navbar.vue'
import {
  getCurrentUser,
  getUserTasks,
  hydrateAccountFromServer,
  deleteTaskFromBackend,
} from '../utils/equestState'

const router = useRouter()
const currentUser = ref(null)
const tasks = ref([])
const searchQuery = ref('')
const selectedStatus = ref('Semua Status')

const taskPendingDelete = ref(null)
const isDeleting = ref(false)
const notification = ref(null)
let notificationTimer = null

const statusOptions = [
  'Semua Status',
  'Sedang Dikerjakan',
  'Selesai',
]

function showNotification(type, message) {
  if (notificationTimer) {
    clearTimeout(notificationTimer)
    notificationTimer = null
  }
  notification.value = { type, message }
  if (type === 'success') {
    notificationTimer = setTimeout(() => {
      notification.value = null
    }, 4500)
  }
}

function dismissNotification() {
  if (notificationTimer) {
    clearTimeout(notificationTimer)
    notificationTimer = null
  }
  notification.value = null
}

function syncTasksFromLocal() {
  currentUser.value = getCurrentUser()
  if (!currentUser.value?.email) {
    router.push('/login')
    return
  }
  tasks.value = getUserTasks(currentUser.value.email)
}

async function loadTasks() {
  syncTasksFromLocal()
  if (currentUser.value?.email) {
    const hydrated = await hydrateAccountFromServer(currentUser.value.email)
    if (hydrated) {
      tasks.value = getUserTasks(currentUser.value.email)
    }
  }
}

onMounted(() => {
  loadTasks()
  window.addEventListener('equest-tasks-updated', syncTasksFromLocal)
  window.addEventListener('equest-stats-updated', syncTasksFromLocal)
})

onUnmounted(() => {
  if (notificationTimer) clearTimeout(notificationTimer)
  window.removeEventListener('equest-tasks-updated', syncTasksFromLocal)
  window.removeEventListener('equest-stats-updated', syncTasksFromLocal)
})

const filteredTasks = computed(() => {
  return tasks.value.filter((task) => {
    const matchesSearch = (task.name || task.fileName || '')
      .toLowerCase()
      .includes(searchQuery.value.toLowerCase())

    const matchesStatus =
      selectedStatus.value === 'Semua Status' ||
      task.status === selectedStatus.value

    return matchesSearch && matchesStatus
  })
})

function openDeleteConfirmation(task) {
  if (isDeleting.value) return
  taskPendingDelete.value = task
}

function cancelDeleteTask() {
  if (isDeleting.value) return
  taskPendingDelete.value = null
}

async function confirmDeleteTask() {
  if (!taskPendingDelete.value || isDeleting.value) return
  const target = taskPendingDelete.value
  const targetName = target.name || target.fileName || 'Tugas'

  isDeleting.value = true
  try {
    const result = await deleteTaskFromBackend(target.id)
    if (result.success) {
      tasks.value = Array.isArray(result.tasks)
        ? result.tasks
        : getUserTasks(currentUser.value?.email)
      taskPendingDelete.value = null
      showNotification('success', `Tugas "${targetName}" berhasil dihapus.`)
    } else {
      taskPendingDelete.value = null
      showNotification(
        'error',
        result.message || 'Gagal menghapus tugas. Data tugasmu tetap aman.'
      )
    }
  } finally {
    isDeleting.value = false
  }
}

function handleTaskAction(task) {
  if (task.status === 'Selesai') {
    if (task.directStudy && !task.hasSubmittedAnswer) {
      router.push({
        path: '/answer',
        query: { id: task.id, mode: 'study', direct: '1' },
      })
      return
    }
    // Mode Lihat Hasil / Skor Akhir sesuai Desktop - 14
    router.push({
      path: '/answer',
      query: { id: task.id, mode: 'score' },
    })
  } else {
    // Arahkan ke halaman Upload / Ketik Jawaban terlebih dahulu sebelum masuk ke halaman koreksi
    router.push({
      path: '/answer-upload',
      query: { taskId: task.id },
    })
  }
}
</script>

<template>
  <div class="min-h-screen bg-[#D8EDFB] text-[#0f2852] font-sans antialiased">
    <Navbar />

    <main class="mx-auto max-w-[1280px] px-4 pb-12 pt-6 sm:px-8">
      <!-- Header dan Bar Pencarian -->
      <section class="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div class="flex flex-wrap items-center gap-2.5">
            <h1 class="text-xl font-semibold text-[#0A2540] sm:text-2xl">
              Tugas Saya
            </h1>
            <span
              class="rounded-full border border-[#C5E4FA] bg-white px-3 py-0.5 text-xs font-semibold text-[#2D6BE4]"
            >
              {{ tasks.length }} tugas
            </span>
          </div>
          <p class="mt-1 text-xs text-slate-600 sm:text-sm">
            Lihat dan lanjutkan tugas yang sedang atau pernah kamu kerjakan
          </p>
        </div>

        <div class="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
          <!-- Search input -->
          <div class="flex w-full items-center gap-2 rounded-2xl border border-[#C5E4FA] bg-white px-4 py-2.5 shadow-2xs sm:w-80">
            <svg
              class="h-5 w-5 shrink-0 text-slate-400"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              v-model="searchQuery"
              type="text"
              placeholder="Cari tugas..."
              class="w-full text-sm outline-none placeholder:text-slate-400"
            />
          </div>

          <!-- Status Dropdown -->
          <div class="relative w-full sm:w-auto">
            <select
              v-model="selectedStatus"
              class="w-full appearance-none rounded-2xl border border-[#C5E4FA] bg-white px-5 py-2.5 pr-10 text-xs font-medium text-[#0f2852] shadow-2xs outline-none cursor-pointer sm:w-auto sm:text-sm"
            >
              <option v-for="opt in statusOptions" :key="opt" :value="opt">
                {{ opt }}
              </option>
            </select>
            <span class="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-xs text-slate-500">
              ▼
            </span>
          </div>
        </div>
      </section>

      <!-- Notifikasi Status Penghapusan Tugas -->
      <div
        v-if="notification"
        role="status"
        class="mb-4 flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium shadow-2xs sm:text-sm"
        :class="
          notification.type === 'success'
            ? 'border-[#C6F0D6] bg-[#E1F7E9] text-[#0A6C35]'
            : 'border-[#FBD5D5] bg-[#FEE2E2] text-[#B91C1C]'
        "
      >
        <div class="flex items-center gap-2.5">
          <span class="font-bold">{{ notification.type === 'success' ? '✓' : '⚠️' }}</span>
          <span>{{ notification.message }}</span>
        </div>
        <button
          type="button"
          @click="dismissNotification"
          aria-label="Tutup notifikasi"
          class="rounded-lg px-2 py-0.5 text-xs font-semibold opacity-75 transition hover:opacity-100 cursor-pointer"
        >
          ✕
        </button>
      </div>

      <!-- Empty State -->
      <section
        v-if="filteredTasks.length === 0 && tasks.length === 0"
        class="flex min-h-[380px] flex-col items-center justify-center rounded-3xl border border-[#C5E4FA] bg-white p-6 shadow-2xs sm:min-h-[460px] sm:p-10 lg:flex-row lg:justify-around"
      >
        <div class="max-w-md text-center lg:text-left">
          <img
            src="../assets/images/robot_bingung.png"
            alt="Belum ada tugas"
            class="mx-auto max-h-[220px] object-contain sm:max-h-[280px]"
          />
        </div>

        <div class="mt-6 max-w-lg space-y-4 text-center sm:mt-8 lg:mt-0 lg:text-left">
          <h2 class="text-xl font-semibold text-[#0A2540] sm:text-2xl">
            Belum ada tugas
          </h2>
          <p class="text-xs leading-relaxed text-slate-600 sm:text-sm">
            Mulai dengan mengunggah soal atau tugas untuk mendapatkan bantuan AI dan mulai belajar.
          </p>
          <div>
            <RouterLink
              to="/upload"
              class="inline-block rounded-xl bg-[#2D6BE4] px-7 py-3 text-sm font-medium text-white shadow-sm transition hover:bg-blue-700"
            >
              Upload Soal Sekarang
            </RouterLink>
          </div>
        </div>
      </section>

      <!-- Daftar Tugas -->
      <section v-else class="space-y-3.5">
        <div
          v-for="task in filteredTasks"
          :key="task.id"
          class="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#C5E4FA] bg-white px-4 py-4 shadow-2xs transition hover:border-[#2D6BE4] sm:px-6"
        >
          <!-- Info Tugas -->
          <div>
            <h2 class="text-base font-semibold text-[#0A2540]">
              {{ task.name || task.fileName }}
            </h2>
            <p class="mt-0.5 text-xs text-slate-500">
              {{ task.questionCount || 10 }} soal &nbsp;|&nbsp; Diunggah {{ task.uploadDate || '12 Okt 2026' }}
            </p>
          </div>

          <!-- Status & Action Buttons -->
          <div class="flex items-center gap-2.5 sm:gap-3">
            <span
              class="rounded-full px-3.5 py-1 text-xs font-medium"
              :class="
                task.status === 'Selesai'
                  ? 'bg-[#BFF0D2] text-[#0A6C35]'
                  : 'bg-[#DDF0FD] text-[#2D6BE4]'
              "
            >
              {{ task.status }}
            </span>

            <button
              type="button"
              @click="handleTaskAction(task)"
              class="rounded-xl px-6 py-2 text-xs font-medium transition shadow-2xs cursor-pointer sm:text-sm"
              :class="
                task.status === 'Selesai'
                  ? 'bg-[#DDF0FD] text-[#2D6BE4] hover:bg-[#c9e8fb]'
                  : 'bg-[#2D6BE4] text-white hover:bg-blue-700'
              "
            >
              {{ task.status === 'Selesai' ? 'Lihat Hasil' : 'Periksa' }}
            </button>

            <button
              type="button"
              @click.stop="openDeleteConfirmation(task)"
              :aria-label="`Hapus tugas ${task.name || task.fileName}`"
              title="Hapus tugas"
              class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-400 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 cursor-pointer"
            >
              <svg
                class="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="1.9"
                  d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                />
              </svg>
            </button>
          </div>
        </div>

        <p
          v-if="filteredTasks.length === 0"
          class="rounded-2xl border border-[#C5E4FA] bg-white p-8 text-center text-xs font-medium text-slate-500 sm:text-sm"
        >
          Tidak ada tugas dengan filter atau kata kunci tersebut.
        </p>
      </section>

      <!-- Dialog Konfirmasi Hapus Tugas -->
      <div
        v-if="taskPendingDelete"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-task-dialog-title"
        class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 px-4 backdrop-blur-[2px]"
        @click.self="cancelDeleteTask"
      >
        <div class="w-full max-w-md rounded-3xl border border-[#C5E4FA] bg-white p-6 shadow-xl space-y-4">
          <div class="flex items-start gap-3.5">
            <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-red-50 text-red-600">
              <svg
                class="h-5 w-5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                />
              </svg>
            </div>
            <div class="min-w-0 flex-1">
              <h2
                id="delete-task-dialog-title"
                class="text-base font-semibold text-[#0A2540] sm:text-lg"
              >
                Hapus Tugas?
              </h2>
              <p class="mt-1 text-xs leading-relaxed text-slate-600 sm:text-sm">
                Apakah kamu yakin ingin menghapus tugas ini? Soal dan data tugas yang terkait akan dihapus dan tindakan ini tidak dapat dibatalkan.
              </p>
            </div>
          </div>

          <div class="rounded-2xl border border-slate-200 bg-[#F8FBFF] px-4 py-3 text-xs">
            <p class="truncate font-semibold text-[#0A2540]">
              {{ taskPendingDelete.name || taskPendingDelete.fileName }}
            </p>
            <p class="mt-0.5 text-slate-500">
              {{ taskPendingDelete.questionCount || taskPendingDelete.questions?.length || 0 }} soal &nbsp;|&nbsp; {{ taskPendingDelete.status }}
            </p>
          </div>

          <div class="flex items-center justify-end gap-3 pt-1">
            <button
              type="button"
              :disabled="isDeleting"
              @click="cancelDeleteTask"
              class="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 sm:text-sm cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              :disabled="isDeleting"
              @click="confirmDeleteTask"
              class="rounded-xl bg-[#DC2626] px-6 py-2.5 text-xs font-medium text-white shadow-2xs transition hover:bg-red-700 disabled:opacity-60 sm:text-sm cursor-pointer"
            >
              {{ isDeleting ? 'Menghapus...' : 'Hapus' }}
            </button>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>
