<script setup>
import { ref, computed, defineAsyncComponent, onMounted, onUnmounted } from 'vue'
import Navbar from '../components/Navbar.vue'
import BlindBoxRevealModal from '../components/BlindBoxRevealModal.vue'
import {
  getCurrentUser,
  getUserStats,
  hydrateAccountFromServer,
  openBlindBoxOnBackend,
  FIGURE_CATEGORIES,
  COLLECTIBLE_FIGURES,
  SPECIAL_THEMES,
  setActiveThemeForUser,
} from '../utils/equestState'
import { FIGURE_IMAGES_MAP } from '../utils/figureCatalog'

// Lazy-load Three.js + GLTFLoader + AnimationMixer viewer hanya saat modal detail 3D dibuka
const FigureGlbViewer = defineAsyncComponent(() => import('../components/FigureGlbViewer.vue'))

const figureImages = FIGURE_IMAGES_MAP

const RARITY_SORT_RANK = {
  mythic: 5,
  legendary: 4,
  epic: 3,
  rare: 2,
  common: 1,
}

function getRarityRankValue(rarity) {
  return RARITY_SORT_RANK[String(rarity || 'Common').toLowerCase()] || 1
}

const currentUser = ref(null)
const userStats = ref(null)
const isOpening = ref(false)
const showRewardModal = ref(false)
const lastReward = ref(null)
const blindBoxModalError = ref('')
const alertNotice = ref('')
const showThemeDrawer = ref(false)
const showTicketInfoModal = ref(false)
const selectedThemeGroup = ref('Semua')
const selectedFigureCategory = ref('Semua')

// Lemari Koleksi & Modal Detail Figure 3D GLB
const isFigureModalOpen = ref(false)
const activeFigureId = ref('apple')
const viewMode3D = ref('mesh') // 'mesh' | 'photo'
const glbViewerRef = ref(null)
const autoRotate = ref(true)
const zoomLevel = ref(1.08)
const isDraggingPhoto = ref(false)
const photoTiltX = ref(-6)
const photoTiltY = ref(14)

let lastPointerX = 0
let lastPointerY = 0

function getRarityBadgeClass(rarity) {
  const key = String(rarity || 'Common').toLowerCase()
  if (key === 'mythic') {
    return 'bg-gradient-to-r from-rose-500 to-purple-600 text-white border border-rose-300/60 shadow-2xs'
  }
  if (key === 'legendary') {
    return 'bg-amber-100 text-amber-800 border border-amber-300'
  }
  if (key === 'epic') {
    return 'bg-purple-100 text-purple-700 border border-purple-200'
  }
  if (key === 'rare') {
    return 'bg-sky-100 text-sky-700 border border-sky-200'
  }
  return 'bg-slate-100 text-slate-600 border border-slate-200'
}

function getShelfCardRarityClass(fig, unlocked) {
  if (!unlocked) {
    return 'border-slate-200/90 border-b-slate-300/80 bg-gradient-to-b from-slate-50/95 to-slate-100/80 opacity-90 hover:border-[#7CBDF8] hover:opacity-100'
  }
  const key = String(fig?.rarity || 'Common').toLowerCase()
  if (key === 'mythic') {
    return 'border-rose-300 border-b-rose-300/90 ring-1 ring-purple-300/60 bg-gradient-to-b from-[#FFF8FB] via-[#FBF7FF] to-[#F3E8FF]/75 shadow-sm hover:border-rose-500'
  }
  if (key === 'legendary') {
    return 'border-amber-300 border-b-amber-300/90 ring-1 ring-amber-200/70 bg-gradient-to-b from-[#FFFDF7] to-[#FEF3C7]/55 shadow-2xs hover:border-amber-500'
  }
  if (key === 'epic') {
    return 'border-purple-300/90 border-b-purple-200 bg-gradient-to-b from-[#FCFAFF] to-[#F3E8FF]/55 hover:border-purple-500'
  }
  if (key === 'rare') {
    return 'border-sky-300/90 border-b-[#CFE8FC] bg-gradient-to-b from-[#F8FCFF] to-[#E0F2FE]/65 hover:border-[#2D6BE4]'
  }
  return 'border-[#C5E4FA] border-b-[#DCEBFB] bg-gradient-to-b from-[#F8FBFF] to-[#EAF5FD]/60 hover:border-[#2D6BE4]'
}

function getModalViewportRarityClass(rarity) {
  const key = String(rarity || 'Common').toLowerCase()
  if (key === 'mythic') {
    return 'border-rose-300 ring-1 ring-purple-300/50 bg-gradient-to-b from-[#FFF8FB] via-[#F8F5FF] to-[#EDE9FE]/80'
  }
  if (key === 'legendary') {
    return 'border-amber-300 bg-gradient-to-b from-[#FFFDF7] via-[#FEF9E7] to-[#FEF3C7]/65'
  }
  if (key === 'epic') {
    return 'border-purple-300 bg-gradient-to-b from-[#FCFAFF] to-[#EDE9FE]/70'
  }
  return 'border-[#C5E4FA] bg-gradient-to-b from-[#F8FBFF] to-[#EAF5FD]'
}

function syncStatsFromStore() {
  currentUser.value = getCurrentUser()
  if (currentUser.value?.email) {
    userStats.value = getUserStats(currentUser.value.email)
  }
}

function loadData() {
  syncStatsFromStore()
  window.dispatchEvent(new Event('equest-stats-updated'))
}

const ticketCount = computed(() => userStats.value?.tickets ?? 0)
const unlockedFigures = computed(() => userStats.value?.unlockedFigures || [])
const unlockedFiguresSet = computed(() => new Set(unlockedFigures.value))
const unlockedThemes = computed(() => userStats.value?.unlockedThemes || ['blue'])
const activeTheme = computed(() => userStats.value?.activeTheme || 'blue')

const unlockedCatalogCount = computed(() => {
  const validIds = new Set(COLLECTIBLE_FIGURES.map((f) => f.id))
  return unlockedFigures.value.filter((id) => validIds.has(id)).length
})

const activeThemeObj = computed(() => {
  return SPECIAL_THEMES.find((t) => t.id === activeTheme.value) || SPECIAL_THEMES[0]
})

const filteredThemes = computed(() => {
  if (selectedThemeGroup.value === 'Semua') return SPECIAL_THEMES
  return SPECIAL_THEMES.filter((t) => t.group === selectedThemeGroup.value || t.isDefault)
})

// Urutkan otomatis: Figur yang sudah dimiliki di ATAS (Mythic -> Legendary -> Epic -> Rare -> Common -> Nama A-Z),
// diikuti figur yang belum dimiliki di BAWAH (Mythic -> Legendary -> Epic -> Rare -> Common -> Nama A-Z)
const filteredFigures = computed(() => {
  const ownedSet = unlockedFiguresSet.value
  const baseList =
    selectedFigureCategory.value === 'Semua'
      ? COLLECTIBLE_FIGURES
      : COLLECTIBLE_FIGURES.filter((f) => f.category === selectedFigureCategory.value)

  return [...baseList].sort((a, b) => {
    const aOwned = ownedSet.has(a.id) ? 1 : 0
    const bOwned = ownedSet.has(b.id) ? 1 : 0
    if (aOwned !== bOwned) return bOwned - aOwned

    const rarityDiff = getRarityRankValue(b.rarity) - getRarityRankValue(a.rarity)
    if (rarityDiff !== 0) return rarityDiff

    const nameDiff = String(a.name || '').localeCompare(String(b.name || ''), 'id')
    if (nameDiff !== 0) return nameDiff

    return (Number(a.slotNumber) || 0) - (Number(b.slotNumber) || 0)
  })
})

const activeFigureObj = computed(() => {
  return COLLECTIBLE_FIGURES.find((f) => f.id === activeFigureId.value) || COLLECTIBLE_FIGURES[0]
})

function isFigureUnlocked(figId) {
  return unlockedFiguresSet.value.has(figId)
}

function isThemeUnlocked(themeId) {
  return themeId === 'blue' || unlockedThemes.value.includes(themeId)
}

function handleSelectTheme(theme) {
  const email = currentUser.value?.email
  if (!email) return
  if (!isThemeUnlocked(theme.id)) {
    alertNotice.value = `Tema "${theme.name}" masih terkunci. Buka Mystery Blind Box untuk mendapatkan hadiah Tema Spesial!`
    return
  }
  setActiveThemeForUser(email, theme.id)
  loadData()
}

const possibleRewards = [
  { type: 'xp', name: '+ 50 XP', xp: 50, icon: '⭐', desc: 'Bonus pengalaman belajar ekstra' },
  { type: 'xp', name: '+ 100 XP', xp: 100, icon: '🌟', desc: 'Hadiah XP besar untuk akselerasi peringkat' },
  { type: 'ticket', name: '+ 1 Tiket', tickets: 1, icon: '🎟️', desc: 'Tiket gratis untuk membuka Blind Box lagi' },
  { type: 'badge', name: 'Badge', icon: '🎖️', desc: 'Pencapaian pemburu misteri' },
  { type: 'theme', name: 'Tema Spesial', icon: '🎨', desc: 'Membuka tema latar berhias bunga/apel untuk website EQuest' },
  { type: 'figure', name: 'Figure Collection', icon: '🧸', desc: 'Miniatur koleksi figure 3D eksklusif yang tersimpan di Lemari Koleksi' },
]

// Buka Chamber Tahap 1 (Persiapan) tanpa langsung menampilkan hasil atau memotong tiket sebelum dikonfirmasi
function handleOpenBox() {
  alertNotice.value = ''
  blindBoxModalError.value = ''
  const email = currentUser.value?.email
  if (!email) {
    alertNotice.value = 'Silakan login terlebih dahulu untuk membuka Mystery Blind Box.'
    return
  }

  if (ticketCount.value <= 0) {
    alertNotice.value = 'Tiket kamu belum mencukupi. Selesaikan latihan soal untuk mendapatkan tiket!'
    return
  }

  lastReward.value = null
  showRewardModal.value = true
}

// Jalankan undian otoritatif di backend MySQL saat tombol buka di Tahap 1 ditekan
async function executeBackendBlindBoxOpen() {
  if (isOpening.value) return
  blindBoxModalError.value = ''
  lastReward.value = null
  isOpening.value = true

  const res = await openBlindBoxOnBackend()
  isOpening.value = false

  if (!res.ok || !res.reward) {
    blindBoxModalError.value = res.error || 'Gagal membuka Blind Box.'
    syncStatsFromStore()
    return
  }

  lastReward.value = res.reward
  syncStatsFromStore()
}

function closeModal() {
  if (isOpening.value) return
  showRewardModal.value = false
  lastReward.value = null
  blindBoxModalError.value = ''
}

function openFigureDetail(fig) {
  if (!isFigureUnlocked(fig.id)) {
    alertNotice.value = `Figure "${fig.name}" (${fig.rarity}) belum dimiliki. Buka Mystery Blind Box untuk mengoleksinya!`
    return
  }
  alertNotice.value = ''
  activeFigureId.value = fig.id
  viewMode3D.value = 'mesh'
  zoomLevel.value = 1.08
  photoTiltX.value = -6
  photoTiltY.value = 14
  isFigureModalOpen.value = true
}

function inspectWonFigure3D(figIdFromModal) {
  const figId = figIdFromModal || lastReward.value?.figureId || 'apple'
  closeModal()
  activeFigureId.value = figId
  viewMode3D.value = 'mesh'
  zoomLevel.value = 1.08
  isFigureModalOpen.value = true
}

function activateWonTheme(themeIdFromModal) {
  const email = currentUser.value?.email
  const targetTheme = themeIdFromModal || lastReward.value?.themeId
  if (email && targetTheme) {
    setActiveThemeForUser(email, targetTheme)
    loadData()
  }
  closeModal()
}

function closeFigureModal() {
  isFigureModalOpen.value = false
}

function handlePhotoPointerDown(e) {
  if (viewMode3D.value !== 'photo') return
  isDraggingPhoto.value = true
  lastPointerX = e.clientX
  lastPointerY = e.clientY
}

function handlePhotoPointerMove(e) {
  if (!isDraggingPhoto.value || viewMode3D.value !== 'photo') return
  const dx = e.clientX - lastPointerX
  const dy = e.clientY - lastPointerY
  photoTiltY.value = Math.max(-42, Math.min(42, photoTiltY.value + dx * 0.45))
  photoTiltX.value = Math.max(-30, Math.min(30, photoTiltX.value - dy * 0.45))
  lastPointerX = e.clientX
  lastPointerY = e.clientY
}

function handlePhotoPointerUp() {
  isDraggingPhoto.value = false
}

function resetCamera() {
  zoomLevel.value = 1.08
  photoTiltX.value = -6
  photoTiltY.value = 14
  if (glbViewerRef.value && typeof glbViewerRef.value.resetView === 'function') {
    glbViewerRef.value.resetView()
  }
}

onMounted(async () => {
  loadData()
  if (typeof window !== 'undefined') {
    window.addEventListener('equest-stats-updated', syncStatsFromStore)
  }
  if (currentUser.value?.email) {
    await hydrateAccountFromServer(currentUser.value.email)
    syncStatsFromStore()
  }
})

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('equest-stats-updated', syncStatsFromStore)
  }
})
</script>

<template>
  <div class="min-h-screen bg-[#D8EDFB] text-[#0f2852] font-sans antialiased transition-colors duration-300">
    <Navbar />

    <main class="mx-auto max-w-[1280px] px-4 pb-14 pt-6 space-y-6 sm:px-8 sm:space-y-8">
      <!-- Header sesuai permintaan: cukup Mystery Blind Box saja -->
      <section>
        <h1 class="text-xl font-semibold text-[#0A2540] sm:text-2xl">
          Mystery Blind Box
        </h1>
        <p class="mt-1 text-xs text-slate-600 sm:text-sm">
          Gunakan tiket kamu untuk membuka blind box dan dapatkan figure 3D maupun tema hiasan spesial!
        </p>
      </section>

      <!-- Notifikasi -->
      <div
        v-if="alertNotice"
        class="flex items-center justify-between gap-3 rounded-2xl border border-[#B8DCFA] bg-white px-4 py-3 text-xs font-medium text-[#0A2540] shadow-2xs sm:px-5 sm:text-sm"
      >
        <span>{{ alertNotice }}</span>
        <button
          type="button"
          @click="alertNotice = ''"
          class="text-xs text-slate-400 hover:text-slate-700 cursor-pointer"
        >
          ✕
        </button>
      </div>

      <!-- Main Section: Gift Box & Info Hadiah -->
      <div class="grid items-stretch gap-6 lg:grid-cols-[1fr_360px]">
        <!-- Kiri: Kado 3D Transparan & Tombol Buka -->
        <div class="flex flex-col items-center justify-center rounded-3xl border border-[#C5E4FA] bg-white/95 p-6 shadow-2xs sm:p-8">
          <div
            class="relative flex items-center justify-center bg-transparent transition-transform duration-500"
            :class="isOpening ? 'scale-105 animate-bounce' : 'hover:scale-105'"
          >
            <img
              src="../assets/images/gift_box.png"
              alt="Mystery Blind Box"
              class="equest-themed-giftbox h-[210px] w-auto bg-transparent drop-shadow-xl sm:h-[280px] lg:h-[300px]"
            />
          </div>

          <button
            type="button"
            @click="handleOpenBox"
            :disabled="isOpening || ticketCount <= 0"
            class="mt-6 flex w-full max-w-[260px] flex-col items-center justify-center rounded-xl bg-[#2D6BE4] px-8 py-3 text-center text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-50 sm:w-auto sm:px-10 cursor-pointer"
          >
            <span class="text-sm font-medium sm:text-base">
              {{ isOpening ? 'Membuka...' : 'Buka Blind Box' }}
            </span>
            <span class="text-[11px] font-normal text-white/85">
              1 Tiket
            </span>
          </button>
        </div>

        <!-- Kanan: Tiket & Daftar Hadiah yang Bisa Didapatkan -->
        <div class="flex flex-col gap-5">
          <!-- Tiket Kamu -->
          <div class="relative rounded-3xl border border-[#C5E4FA] bg-white/95 p-6 shadow-2xs sm:p-7">
            <button
              type="button"
              @click="showTicketInfoModal = true"
              aria-label="Info cara mendapatkan tiket"
              title="Info cara mendapatkan tiket"
              class="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full border border-[#C5E4FA] bg-[#F8FBFF] text-[#2D6BE4] transition hover:border-[#2D6BE4] hover:bg-[#EAF5FD] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2D6BE4]/40 sm:right-5 sm:top-5 cursor-pointer"
            >
              <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="M12 16v-4" />
                <path d="M12 8h.01" />
              </svg>
            </button>

            <p class="pr-10 text-xs font-medium text-slate-500 sm:text-sm">
              Tiket kamu :
            </p>
            <p class="mt-1.5 text-3xl font-semibold text-[#0A2540]">
              {{ ticketCount }}
            </p>
          </div>

          <!-- Hadiah yang Bisa Kamu Dapatkan -->
          <div class="flex-1 rounded-3xl border border-[#C5E4FA] bg-white/95 p-6 shadow-2xs sm:p-7 space-y-3">
            <h2 class="text-sm font-semibold text-[#0A2540] sm:text-base">
              Hadiah yang Bisa Kamu Dapatkan
            </h2>

            <ul class="space-y-2.5 text-xs text-slate-600 sm:text-sm">
              <li
                v-for="(item, idx) in possibleRewards"
                :key="idx"
                class="flex items-center justify-between gap-2"
              >
                <span>{{ item.name }}</span>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <!-- TEMA SPESIAL LATAR (Drawer Lipat di Bawah Blind Box agar Rapi) -->
      <section class="rounded-3xl border border-[#C5E4FA] bg-white/95 p-5 shadow-2xs sm:p-6">
        <div class="flex flex-wrap items-center justify-between gap-4">
          <div class="flex min-w-0 items-center gap-3.5">
            <span
              class="h-10 w-10 shrink-0 rounded-2xl border border-slate-200 shadow-2xs"
              :style="{ backgroundColor: activeThemeObj.bgHex }"
            ></span>
            <div class="min-w-0">
              <h2 class="truncate text-sm font-semibold text-[#0A2540] sm:text-base">
                Tema Spesial Latar: {{ activeThemeObj.name }}
              </h2>
              <p class="text-xs text-slate-500">
                {{ activeThemeObj.ornamentLabel }} • {{ unlockedThemes.length }} / {{ SPECIAL_THEMES.length }} tema terbuka
              </p>
            </div>
          </div>

          <button
            type="button"
            @click="showThemeDrawer = !showThemeDrawer"
            class="w-full rounded-xl bg-[#2D6BE4] px-4 py-2 text-xs font-medium text-white shadow-2xs transition hover:bg-blue-700 sm:w-auto cursor-pointer"
          >
            {{ showThemeDrawer ? 'Tutup Pilihan Tema ▲' : 'Pilih Tema Latar ▼' }}
          </button>
        </div>

        <div v-if="showThemeDrawer" class="mt-5 border-t border-slate-100 pt-5 space-y-4">
          <!-- Filter Kategori Tema (Semua / Buah & Bunga / Aksi & Otomotif) -->
          <div class="flex flex-wrap items-center gap-2">
            <button
              v-for="grp in ['Semua', 'Buah & Bunga', 'Aksi & Otomotif']"
              :key="grp"
              type="button"
              @click="selectedThemeGroup = grp"
              class="rounded-full px-3.5 py-1.5 text-xs font-medium transition cursor-pointer"
              :class="
                selectedThemeGroup === grp
                  ? 'bg-[#2D6BE4] text-white shadow-2xs'
                  : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
              "
            >
              {{ grp }}
            </button>
          </div>

          <!-- Grid Pilihan Tema Spesial -->
          <div class="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
            <button
              v-for="theme in filteredThemes"
              :key="theme.id"
              type="button"
              @click="handleSelectTheme(theme)"
              class="flex items-center gap-2.5 rounded-2xl border p-3 text-left text-xs transition cursor-pointer"
              :class="
                activeTheme === theme.id
                  ? 'border-[#2D6BE4] bg-[#EAF5FD]/70 font-semibold text-[#0A2540] shadow-2xs'
                  : isThemeUnlocked(theme.id)
                    ? 'border-slate-200 bg-white text-slate-700 hover:border-[#C5E4FA]'
                    : 'border-slate-100 bg-slate-50 text-slate-400'
              "
            >
              <span
                class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200"
                :class="theme.previewClass"
              >
                <svg v-if="theme.id === 'apple'" class="h-4 w-4 text-rose-600" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 6c2-1.2 6-1 6 4 0 5-3 8.5-6 7.5C9 18.5 6 15 6 10c0-5 4-5.2 6-4z" />
                </svg>
                <svg v-else-if="theme.id === 'strawberry'" class="h-4 w-4 text-pink-600" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 5c4 0 6 3 4 9-1.5 4.5-3 6-4 6s-2.5-1.5-4-6c-2-6 0-9 4-9z" />
                </svg>
                <svg v-else-if="theme.id === 'lemon'" class="h-4 w-4 text-amber-500" viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="12" cy="12" r="7" />
                </svg>
                <svg v-else-if="theme.id === 'cherry'" class="h-4 w-4 text-rose-700" viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="8" cy="15" r="3.5" />
                  <circle cx="16" cy="15" r="3.5" />
                  <path d="M8 12c1-4 4-6 6-7 0 3 1 5 2 7" stroke="#16A34A" stroke-width="1.8" fill="none" />
                </svg>
                <svg v-else-if="theme.id === 'watermelon'" class="h-4 w-4 text-emerald-600" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M4 10a8 8 0 0 0 16 0z" />
                </svg>
                <svg v-else-if="theme.id === 'purple'" class="h-4 w-4 text-purple-700" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 3c1.2 1.2 1.2 2.8 0 4-1.2-1.2-1.2-2.8 0-4zm-3 3.5c1.5.5 2.4 1.8 2 3.2-1.5-.5-2.4-1.8-2-3.2zm6 0c-1.5.5-2.4 1.8-2 3.2 1.5-.5 2.4-1.8 2-3.2z" />
                </svg>
                <svg v-else-if="theme.id === 'pink'" class="h-4 w-4 text-pink-500" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 2c1.6 0 2.8 2 1.8 4.2 2-1.5 4-.5 3.4 1.5-.5 1.5-2.6 1.8-3.8.5 1.5 2 .7 4.2-1.4 3.8-1.5-.4-1.6-2.4-.2-3.6-1.9 1.4-4 .7-4-1.2 0-1.8 2.2-2 3.8-.6-1.2-2.2-.8-4.6.4-4.6z" />
                </svg>
                <svg v-else-if="theme.id === 'mint'" class="h-4 w-4 text-emerald-600" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M17 4C11 4 6 8.5 6 15c0 1.4.4 2.7 1 3.8L16 9.8l-7.2 9.8c1 .4 2.1.4 3.2.4 5 0 9-4 9-9V4h-4z" />
                </svg>
                <svg v-else-if="theme.id === 'daisy'" class="h-4 w-4 text-amber-500" viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="5.5" r="2.6" fill="#FFFFFF" stroke="#EAB308" stroke-width="1" />
                  <circle cx="18.5" cy="12" r="2.6" fill="#FFFFFF" stroke="#EAB308" stroke-width="1" />
                  <circle cx="12" cy="18.5" r="2.6" fill="#FFFFFF" stroke="#EAB308" stroke-width="1" />
                  <circle cx="5.5" cy="12" r="2.6" fill="#FFFFFF" stroke="#EAB308" stroke-width="1" />
                  <circle cx="12" cy="12" r="3.4" fill="#FACC15" />
                </svg>
                <svg v-else-if="theme.id === 'cyber_navy' || theme.id === 'emerald_matrix'" class="h-4 w-4 text-blue-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <polygon points="12 3 20 8 20 16 12 21 4 16 4 8" />
                </svg>
                <svg v-else-if="theme.id === 'crimson_shonen'" class="h-4 w-4 text-red-700" viewBox="0 0 24 24" fill="currentColor">
                  <polygon points="12 2 20 12 12 22 4 12" />
                </svg>
                <svg v-else-if="theme.id === 'royal_galactic'" class="h-4 w-4 text-indigo-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <circle cx="12" cy="12" r="5" />
                  <ellipse cx="12" cy="12" rx="10" ry="3.5" transform="rotate(-20 12 12)" />
                </svg>
                <svg v-else-if="theme.id === 'racing_car' || theme.id === 'stealth_drift'" class="h-4 w-4 text-orange-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path d="M3 13l2-5h10l3 4 3 1v3H3z" />
                  <circle cx="7" cy="17" r="2" />
                  <circle cx="17" cy="17" r="2" />
                </svg>
                <svg v-else-if="theme.id === 'mecha_robot'" class="h-4 w-4 text-sky-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <rect x="5" y="7" width="14" height="12" rx="3" />
                  <path d="M12 3v4M9 12h2M13 12h2" />
                </svg>
                <svg v-else class="h-3.5 w-3.5 text-[#2D6BE4]" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 3l2.4 5.2 5.6.8-4 3.9.9 5.6L12 15.8 7.1 18.5l.9-5.6-4-3.9 5.6-.8L12 3z" />
                </svg>
              </span>
              <div class="min-w-0 flex-1">
                <p class="truncate text-[11px] font-medium">{{ theme.name }}</p>
                <p class="truncate text-[9px] font-normal text-slate-400">
                  <template v-if="activeTheme === theme.id">Dipakai</template>
                  <template v-else-if="isThemeUnlocked(theme.id)">Terbuka</template>
                  <template v-else>Terkunci</template>
                </p>
              </div>
            </button>
          </div>
        </div>
      </section>

      <!-- LEMARI KOLEKSI FIGURE (ETALASE PAJANGAN SESUAI KATEGORI & RARITY) -->
      <section class="rounded-3xl border border-[#C5E4FA] bg-white/95 p-5 shadow-2xs sm:p-8">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h2 class="text-base font-semibold text-[#0A2540] sm:text-lg">
              Lemari Koleksi Figure
            </h2>
            <p class="mt-0.5 text-xs text-slate-500">
              Etalase pajangan hadiah figure 3D GLB disusun berdasarkan kategori dan tingkat kelangkaan. Klik figure yang sudah terbuka untuk memutar model 3D &amp; melihat animasinya.
            </p>
          </div>
          <span class="rounded-full bg-[#EAF5FD] px-3.5 py-1 text-xs font-medium text-[#2D6BE4]">
            {{ unlockedCatalogCount }} / {{ COLLECTIBLE_FIGURES.length }} Figure Terkumpul
          </span>
        </div>

        <!-- Tab Kategori Figure -->
        <div class="mt-4 flex flex-wrap items-center gap-2">
          <button
            v-for="cat in ['Semua', ...FIGURE_CATEGORIES]"
            :key="cat"
            type="button"
            @click="selectedFigureCategory = cat"
            class="rounded-full px-3 py-1.5 text-xs font-medium transition sm:px-3.5 cursor-pointer"
            :class="
              selectedFigureCategory === cat
                ? 'bg-[#2D6BE4] text-white shadow-2xs'
                : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
            "
          >
            {{ cat }}
          </button>
        </div>

        <!-- Rak Etalase Pajangan (Figur Dimiliki di Atas: Mythic -> Common, Belum Dimiliki di Bawah) -->
        <div
          data-testid="collection-shelf-grid"
          class="mt-5 grid grid-cols-2 gap-3 sm:mt-6 sm:gap-4 md:grid-cols-3 lg:grid-cols-5"
        >
          <button
            v-for="fig in filteredFigures"
            :key="fig.id"
            type="button"
            :data-figure-id="fig.id"
            :data-owned="isFigureUnlocked(fig.id) ? 'true' : 'false'"
            :data-rarity="fig.rarity"
            @click="openFigureDetail(fig)"
            class="equest-shelf-card group relative flex flex-col items-center justify-between overflow-hidden rounded-2xl border border-b-8 p-3.5 text-center transition sm:p-5 cursor-pointer"
            :class="getShelfCardRarityClass(fig, isFigureUnlocked(fig.id))"
          >
            <!-- Top Badge Status & Rarity (Rarity tetap terlihat pada figur yang belum dimiliki) -->
            <div class="flex w-full flex-wrap items-center justify-between gap-1.5">
              <span
                class="rounded-full px-2 py-0.5 text-[10px] font-medium sm:px-2.5"
                :class="
                  isFigureUnlocked(fig.id)
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-slate-200/90 text-slate-600'
                "
              >
                {{ isFigureUnlocked(fig.id) ? 'Terkumpul' : 'Terkunci' }}
              </span>

              <span
                class="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                :class="[
                  getRarityBadgeClass(fig.rarity),
                  !isFigureUnlocked(fig.id) ? 'opacity-80' : '',
                ]"
              >
                {{ fig.rarity }}
              </span>
            </div>

            <!-- Gambar Figure 2D hasil render langsung dari Model GLB -->
            <div class="relative my-3 flex h-32 w-full items-center justify-center sm:my-5 sm:h-44">
              <div
                class="absolute bottom-1 h-3.5 w-20 rounded-full blur-[2px] sm:h-4 sm:w-28"
                :class="
                  isFigureUnlocked(fig.id) && (fig.rarity === 'Mythic' || fig.rarity === 'Legendary')
                    ? 'bg-amber-300/55'
                    : isFigureUnlocked(fig.id) && fig.rarity === 'Epic'
                      ? 'bg-purple-300/50'
                      : 'bg-slate-300/60'
                "
              ></div>
              <img
                :src="figureImages[fig.id]"
                :alt="isFigureUnlocked(fig.id) ? fig.name : `Siluet ${fig.name}`"
                loading="lazy"
                class="relative z-10 max-h-28 w-auto rounded-xl object-contain transition-transform duration-300 group-hover:scale-105 sm:max-h-40"
                :class="
                  isFigureUnlocked(fig.id)
                    ? 'drop-shadow-md'
                    : 'grayscale contrast-125 brightness-75 opacity-60 select-none'
                "
              />
              <!-- Indikator kecil apabila model GLB memiliki Animation Clips bawaan -->
              <span
                v-if="isFigureUnlocked(fig.id) && fig.hasAnimations"
                class="absolute bottom-0 right-0 z-20 inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-white/95 px-2 py-0.5 text-[9px] font-semibold text-emerald-700 shadow-2xs"
              >
                <span class="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
                Animasi
              </span>
            </div>

            <!-- Nama & Petunjuk di Bawah Etalase -->
            <div class="w-full border-t border-slate-200/70 pt-2.5 sm:pt-3">
              <p
                class="line-clamp-1 text-xs font-semibold sm:text-sm"
                :class="isFigureUnlocked(fig.id) ? 'text-[#0A2540]' : 'text-slate-500'"
              >
                {{ isFigureUnlocked(fig.id) ? fig.name : '??? (Figure Misteri)' }}
              </p>
              <p class="mt-0.5 truncate text-[11px] text-slate-500 sm:text-xs">
                <template v-if="isFigureUnlocked(fig.id)">
                  {{ fig.category }} • Lihat 3D GLB
                </template>
                <template v-else>
                  {{ fig.category }} • Belum Dimiliki
                </template>
              </p>
            </div>
          </button>
        </div>
      </section>
    </main>

    <!-- MODAL INFO CARA MENDAPATKAN TIKET -->
    <div
      v-if="showTicketInfoModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      @click="showTicketInfoModal = false"
    >
      <div
        class="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl border border-[#C5E4FA] bg-white p-6 shadow-2xl sm:p-7 space-y-4"
        @click.stop
      >
        <div class="flex items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div>
            <span class="inline-flex rounded-full bg-[#EAF5FD] px-2.5 py-0.5 text-[11px] font-medium text-[#2D6BE4]">
              Panduan Tiket EQuest
            </span>
            <h3 class="mt-1.5 text-lg font-semibold text-[#0A2540]">
              Cara Mendapatkan Tiket Blind Box
            </h3>
          </div>
          <button
            type="button"
            @click="showTicketInfoModal = false"
            aria-label="Tutup informasi tiket"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-xs text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            ✕
          </button>
        </div>

        <p class="text-xs leading-relaxed text-slate-600 sm:text-sm">
          Setiap <span class="font-semibold text-[#0A2540]">1 Tiket</span> digunakan untuk membuka 1 Mystery Blind Box. Berikut cara memperoleh tiket di EQuest:
        </p>

        <ul class="space-y-3 text-xs text-slate-600 sm:text-sm">
          <li class="rounded-2xl border border-[#C5E4FA] bg-[#F8FBFF] p-3.5">
            <p class="font-semibold text-[#0A2540]">
              1. Selesaikan Latihan Mandiri (Skor ≥ 80)
            </p>
            <p class="mt-0.5 text-xs text-slate-500">
              Kerjakan latihan soal (bukan mode lihat jawaban langsung) dan capai skor minimal 80 untuk memperoleh +1 Tiket per latihan selesai.
            </p>
          </li>
          <li class="rounded-2xl border border-[#C5E4FA] bg-[#F8FBFF] p-3.5">
            <p class="font-semibold text-[#0A2540]">
              2. Langganan EQuest Premium
            </p>
            <p class="mt-0.5 text-xs text-slate-500">
              Paket Premium Pelajar memberi +3 Tiket instan dan Premium Semesteran memberi +10 Tiket instan, ditambah bonus +1 Tiket ekstra setiap latihan selesai selama Premium aktif.
            </p>
          </li>
          <li class="rounded-2xl border border-[#C5E4FA] bg-[#F8FBFF] p-3.5">
            <p class="font-semibold text-[#0A2540]">
              3. Hadiah dari Mystery Blind Box
            </p>
            <p class="mt-0.5 text-xs text-slate-500">
              Kamu juga berkesempatan mendapatkan hadiah +1 Tiket gratis secara acak saat membuka Blind Box.
            </p>
          </li>
          <li class="rounded-2xl border border-[#C5E4FA] bg-[#F8FBFF] p-3.5">
            <p class="font-semibold text-[#0A2540]">
              4. Beli Paket Tiket di Halaman Premium
            </p>
            <p class="mt-0.5 text-xs text-slate-500">
              Tersedia Paket 3 Tiket, Paket 8 Tiket, atau Paket 20 Tiket melalui menu Premium.
            </p>
          </li>
        </ul>

        <div class="pt-1">
          <button
            type="button"
            @click="showTicketInfoModal = false"
            class="w-full rounded-xl bg-[#2D6BE4] py-2.5 text-xs font-medium text-white shadow-sm transition hover:bg-blue-700 sm:text-sm cursor-pointer"
          >
            Mengerti
          </button>
        </div>
      </div>
    </div>

    <!-- MODAL ANIMASI 4 TAHAP PEMBUKAAN BLIND BOX & REVEAL 3D GLB -->
    <BlindBoxRevealModal
      :visible="showRewardModal"
      :ticket-count="ticketCount"
      :is-requesting="isOpening"
      :reward="lastReward"
      :error-message="blindBoxModalError"
      @start-open="executeBackendBlindBoxOpen"
      @close="closeModal"
      @inspect-3d="inspectWonFigure3D"
      @activate-theme="activateWonTheme"
    />

    <!-- MODAL DETAIL FIGURE 3D GLB INTERAKTIF -->
    <div
      v-if="isFigureModalOpen"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4 backdrop-blur-xs"
      @click="closeFigureModal"
    >
      <div
        class="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white p-4 shadow-2xl sm:p-7 space-y-4"
        @click.stop
      >
        <!-- Header Modal -->
        <div class="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span
                class="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                :class="getRarityBadgeClass(activeFigureObj.rarity)"
              >
                {{ activeFigureObj.rarity }}
              </span>
              <span class="text-xs text-slate-400">
                {{ activeFigureObj.category }} • {{ activeFigureObj.series }}
              </span>
            </div>
            <h3 class="mt-1 text-base font-semibold text-[#0A2540] sm:text-lg">
              {{ activeFigureObj.name }}
            </h3>
            <p class="mt-0.5 text-xs text-slate-500">
              {{ activeFigureObj.desc }}
            </p>
          </div>

          <button
            type="button"
            @click="closeFigureModal"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-xs text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            ✕
          </button>
        </div>

        <!-- Tab Mode Tampilan 3D & Kontrol Interaksi -->
        <div class="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div class="inline-flex rounded-xl bg-slate-100 p-1 text-[11px] font-medium sm:text-xs">
            <button
              type="button"
              @click="viewMode3D = 'mesh'"
              class="rounded-lg px-2.5 py-1.5 transition sm:px-3.5 cursor-pointer"
              :class="viewMode3D === 'mesh' ? 'bg-white text-[#2D6BE4] shadow-2xs' : 'text-slate-600'"
            >
              Model 3D HD (Putar 360°)
            </button>
            <button
              type="button"
              @click="viewMode3D = 'photo'"
              class="rounded-lg px-2.5 py-1.5 transition sm:px-3.5 cursor-pointer"
              :class="viewMode3D === 'photo' ? 'bg-white text-[#2D6BE4] shadow-2xs' : 'text-slate-600'"
            >
              Preview 2D (Tilt 3D)
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              @click="zoomLevel = Math.max(0.75, Number((zoomLevel - 0.15).toFixed(2)))"
              class="rounded-lg border border-slate-200 px-2.5 py-1 text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              −
            </button>
            <button
              type="button"
              @click="zoomLevel = Math.min(1.6, Number((zoomLevel + 0.15).toFixed(2)))"
              class="rounded-lg border border-slate-200 px-2.5 py-1 text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              +
            </button>
            <button
              v-if="viewMode3D === 'mesh'"
              type="button"
              @click="autoRotate = !autoRotate"
              class="rounded-lg px-2.5 py-1 font-medium transition sm:px-3 cursor-pointer"
              :class="autoRotate ? 'bg-[#2D6BE4] text-white' : 'border border-slate-200 text-slate-700'"
            >
              {{ autoRotate ? 'Auto-Putar: Aktif' : 'Auto-Putar: Mati' }}
            </button>
            <button
              type="button"
              @click="resetCamera"
              class="rounded-lg border border-slate-200 px-2.5 py-1 text-slate-700 hover:bg-slate-50 sm:px-3 cursor-pointer"
            >
              Reset
            </button>
          </div>
        </div>

        <!-- Area Viewport 3D GLB (Three.js + GLTFLoader + AnimationMixer) -->
        <div
          class="equest-shelf-card relative flex h-[280px] w-full items-center justify-center overflow-hidden rounded-2xl border sm:h-[360px]"
          :class="getModalViewportRarityClass(activeFigureObj.rarity)"
          @pointerdown="handlePhotoPointerDown"
          @pointermove="handlePhotoPointerMove"
          @pointerup="handlePhotoPointerUp"
          @pointerleave="handlePhotoPointerUp"
        >
          <FigureGlbViewer
            v-if="viewMode3D === 'mesh'"
            ref="glbViewerRef"
            v-model:zoom-level="zoomLevel"
            :model-url="activeFigureObj.modelUrl"
            :figure-name="activeFigureObj.name"
            :rarity="activeFigureObj.rarity"
            :preferred-clip="activeFigureObj.defaultClip"
            :fallback-image="figureImages[activeFigureId]"
            :auto-rotate="autoRotate"
          />

          <div
            v-else
            class="flex h-full w-full items-center justify-center p-4 sm:p-6 cursor-grab active:cursor-grabbing touch-none"
          >
            <img
              :src="figureImages[activeFigureId]"
              :alt="activeFigureObj.name"
              class="max-h-56 w-auto rounded-2xl object-contain drop-shadow-xl transition-transform duration-100 select-none pointer-events-none sm:max-h-68"
              :style="{
                transform: `perspective(900px) rotateX(${photoTiltX}deg) rotateY(${photoTiltY}deg) scale(${zoomLevel})`,
              }"
            />
          </div>

          <span class="pointer-events-none absolute bottom-3 left-3 z-10 rounded-lg bg-white/88 px-3 py-1 text-[11px] text-slate-600 shadow-2xs backdrop-blur-xs">
            Klik &amp; geser untuk memutar 3D • Scroll untuk zoom
          </span>
        </div>

        <!-- Atribusi Kreator Sketchfab & Status Lisensi CC BY 4.0 -->
        <div class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-100 bg-slate-50/90 px-3.5 py-2.5 text-[11px] text-slate-600">
          <div class="min-w-0 flex-1">
            <span>Atribusi 3D: </span>
            <a
              v-if="activeFigureObj.sourceUrl"
              :href="activeFigureObj.sourceUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="font-semibold text-[#2D6BE4] hover:underline"
            >
              {{ activeFigureObj.sketchfabTitle }}
            </a>
            <span v-else class="font-semibold text-slate-700">{{ activeFigureObj.sketchfabTitle }}</span>
            <span> oleh </span>
            <a
              v-if="activeFigureObj.creatorUrl"
              :href="activeFigureObj.creatorUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="font-medium text-slate-700 hover:underline"
            >
              {{ activeFigureObj.creator }}
            </a>
            <span v-else class="font-medium text-slate-700">{{ activeFigureObj.creator }}</span>
            <span> • Lisensi </span>
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank"
              rel="noopener noreferrer"
              class="font-medium text-slate-700 hover:underline"
            >
              CC BY 4.0
            </a>
          </div>

          <span
            class="shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold"
            :class="
              activeFigureObj.ipStatus === 'original_cc_by'
                ? 'bg-emerald-100 text-emerald-700'
                : 'bg-amber-100 text-amber-800'
            "
            :title="activeFigureObj.ipNote"
          >
            {{
              activeFigureObj.ipStatus === 'original_cc_by'
                ? 'Karya Original CC BY 4.0'
                : 'Demo Akademik (IP Pihak Ketiga)'
            }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>
