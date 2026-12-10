<script setup>
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import Navbar from '../components/Navbar.vue'
import UserAvatar from '../components/UserAvatar.vue'
import { EQUEST_AVATARS, resolveAvatar, resolveAvatarId } from '../utils/avatarCatalog'
import { COLLECTIBLE_FIGURES, FIGURE_IMAGES_MAP } from '../utils/figureCatalog'
import {
  fetchUserProfile,
  getCurrentUser,
  updateProfileShowcase,
  updateUserProfile,
} from '../utils/equestState'

// Gunakan viewer Three.js + GLTFLoader + AnimationMixer yang sama secara lazy-loaded
const FigureGlbViewer = defineAsyncComponent(() => import('../components/FigureGlbViewer.vue'))

const RARITY_RANK_MAP = {
  mythic: 5,
  legendary: 4,
  epic: 3,
  rare: 2,
  common: 1,
}

function getRarityRank(rarity) {
  return RARITY_RANK_MAP[String(rarity || 'Common').toLowerCase()] || 1
}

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

function getShowcaseCardClass(rarity) {
  const key = String(rarity || 'Common').toLowerCase()
  if (key === 'mythic') {
    return 'border-rose-300 ring-1 ring-purple-300/50 bg-gradient-to-b from-[#FFF8FB] via-[#FBF7FF] to-[#F3E8FF]/80 shadow-sm'
  }
  if (key === 'legendary') {
    return 'border-amber-300 ring-1 ring-amber-200/60 bg-gradient-to-b from-[#FFFDF7] to-[#FEF3C7]/60 shadow-2xs'
  }
  if (key === 'epic') {
    return 'border-purple-300 bg-gradient-to-b from-[#FCFAFF] to-[#F3E8FF]/65'
  }
  if (key === 'rare') {
    return 'border-sky-300 bg-gradient-to-b from-[#F8FCFF] to-[#E0F2FE]/70'
  }
  return 'border-[#C5E4FA] bg-gradient-to-b from-[#F8FBFF] to-[#EAF5FD]/70'
}

const route = useRoute()
const router = useRouter()

const isLoading = ref(true)
const errorMessage = ref('')
const profile = ref(null)
const isOwnProfile = ref(false)

// Edit profil state (hanya aktif ketika isOwnProfile === true)
const isEditingProfile = ref(false)
const draftName = ref('')
const draftAvatar = ref('')
const isSavingProfile = ref(false)
const profileFeedback = ref('')
const profileError = ref('')

// State Etalase Figur (tepat 3 slot, tersimpan di MySQL)
const showcaseSectionRef = ref(null)
const isShowcaseVisible = ref(false)
const isShowcasePickerOpen = ref(false)
const activePickerSlot = ref(1)
const isSavingShowcase = ref(false)
const showcaseFeedback = ref('')
const showcaseError = ref('')
const showcaseSearchCategory = ref('Semua')

let showcaseObserver = null

function observeShowcaseViewport() {
  if (showcaseObserver) {
    showcaseObserver.disconnect()
    showcaseObserver = null
  }
  if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
    isShowcaseVisible.value = true
    return
  }
  if (!showcaseSectionRef.value) return
  showcaseObserver = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        isShowcaseVisible.value = true
        if (showcaseObserver) {
          showcaseObserver.disconnect()
          showcaseObserver = null
        }
      }
    },
    { rootMargin: '180px' }
  )
  showcaseObserver.observe(showcaseSectionRef.value)
}

const figureMapById = new Map(COLLECTIBLE_FIGURES.map((f) => [f.id, f]))

// Selalu normalkan menjadi tepat 3 slot (Slot 1, Slot 2, Slot 3)
const showcaseSlots = computed(() => {
  const raw = Array.isArray(profile.value?.showcase) ? profile.value.showcase : []
  return [1, 2, 3].map((slotIndex) => {
    const match = raw.find((item) => Number(item?.slotIndex) === slotIndex)
    const figureId = match?.figureId || null
    const figureObj = figureId ? figureMapById.get(figureId) || null : null
    return {
      slotIndex,
      figureId: figureObj ? figureId : null,
      figure: figureObj,
    }
  })
})

const filledShowcaseCount = computed(() =>
  showcaseSlots.value.filter((s) => Boolean(s.figure)).length
)

// Koleksi figur yang dimiliki pemilik profil (diurutkan Mythic -> Common -> Nama A-Z)
const ownedFiguresForPicker = computed(() => {
  if (!isOwnProfile.value) return []
  const ids = Array.isArray(profile.value?.ownedFigureIds) ? profile.value.ownedFigureIds : []
  const ownedSet = new Set(ids)
  return COLLECTIBLE_FIGURES.filter((f) => ownedSet.has(f.id)).sort((a, b) => {
    const rDiff = getRarityRank(b.rarity) - getRarityRank(a.rarity)
    if (rDiff !== 0) return rDiff
    return String(a.name || '').localeCompare(String(b.name || ''), 'id')
  })
})

const pickerCategories = computed(() => {
  const cats = new Set(ownedFiguresForPicker.value.map((f) => f.category))
  return ['Semua', ...Array.from(cats)]
})

const filteredOwnedFiguresForPicker = computed(() => {
  if (showcaseSearchCategory.value === 'Semua') return ownedFiguresForPicker.value
  return ownedFiguresForPicker.value.filter((f) => f.category === showcaseSearchCategory.value)
})

function findSlotHoldingFigure(figureId) {
  const found = showcaseSlots.value.find((s) => s.figureId === figureId)
  return found ? found.slotIndex : null
}

function openShowcasePicker(slotIndex) {
  if (!isOwnProfile.value || isSavingShowcase.value) return
  activePickerSlot.value = slotIndex
  showcaseSearchCategory.value = 'Semua'
  showcaseError.value = ''
  showcaseFeedback.value = ''
  isShowcasePickerOpen.value = true
}

function closeShowcasePicker() {
  if (isSavingShowcase.value) return
  isShowcasePickerOpen.value = false
}

async function persistShowcaseSlots(nextSlotPairs, successMsg) {
  if (!isOwnProfile.value || isSavingShowcase.value) return
  showcaseError.value = ''
  showcaseFeedback.value = ''
  isSavingShowcase.value = true

  const res = await updateProfileShowcase(nextSlotPairs)
  isSavingShowcase.value = false

  if (!res.ok) {
    showcaseError.value = res.error || 'Gagal menyimpan perubahan Etalase Figur.'
    return
  }

  if (profile.value) {
    profile.value = {
      ...profile.value,
      showcase: res.showcase,
    }
  }
  isShowcasePickerOpen.value = false
  showcaseFeedback.value = successMsg
}

async function handleSelectFigureForSlot(figureId) {
  if (!isOwnProfile.value || isSavingShowcase.value) return
  const targetSlot = activePickerSlot.value
  const nextSlots = showcaseSlots.value.map((s) => {
    if (s.slotIndex === targetSlot) {
      return { slotIndex: s.slotIndex, figureId }
    }
    // Jika figur yang dipilih sebelumnya ada di slot lain, pindahkan ke slot aktif (tanpa duplikasi)
    if (s.figureId === figureId) {
      return { slotIndex: s.slotIndex, figureId: null }
    }
    return { slotIndex: s.slotIndex, figureId: s.figureId }
  })

  const figName = figureMapById.get(figureId)?.name || 'Figur'
  await persistShowcaseSlots(nextSlots, `${figName} berhasil dipajang di Slot #${targetSlot}.`)
}

async function handleClearShowcaseSlot(slotIndex) {
  if (!isOwnProfile.value || isSavingShowcase.value) return
  const nextSlots = showcaseSlots.value.map((s) => ({
    slotIndex: s.slotIndex,
    figureId: s.slotIndex === slotIndex ? null : s.figureId,
  }))
  await persistShowcaseSlots(nextSlots, `Slot Etalase #${slotIndex} berhasil dikosongkan.`)
}

const targetProfileId = computed(() => {
  const paramId = typeof route.params.id === 'string' ? route.params.id.trim() : ''
  if (paramId) return paramId
  return getCurrentUser()?.id || ''
})

async function loadProfile() {
  isLoading.value = true
  errorMessage.value = ''
  isEditingProfile.value = false
  isShowcasePickerOpen.value = false
  profileFeedback.value = ''
  profileError.value = ''
  showcaseFeedback.value = ''
  showcaseError.value = ''

  const id = targetProfileId.value
  if (!id) {
    isLoading.value = false
    errorMessage.value = 'Pengguna tidak ditemukan. Silakan masuk terlebih dahulu.'
    profile.value = null
    return
  }

  const res = await fetchUserProfile(id)
  isLoading.value = false

  if (!res.success || !res.profile) {
    profile.value = null
    isOwnProfile.value = false
    errorMessage.value = res.message || 'Profil pengguna tidak ditemukan.'
    return
  }

  profile.value = res.profile
  isOwnProfile.value = Boolean(res.isOwnProfile)
  draftName.value = res.profile.name || ''
  draftAvatar.value = resolveAvatarId(res.profile.avatar)
  await nextTick()
  observeShowcaseViewport()
}

function startEditingProfile() {
  if (!isOwnProfile.value || !profile.value) return
  draftName.value = profile.value.name || ''
  draftAvatar.value = resolveAvatarId(profile.value.avatar)
  profileError.value = ''
  profileFeedback.value = ''
  isEditingProfile.value = true
}

function cancelEditingProfile() {
  isEditingProfile.value = false
  profileError.value = ''
  draftName.value = profile.value?.name || ''
  draftAvatar.value = resolveAvatarId(profile.value?.avatar)
}

const previewAvatarObj = computed(() => resolveAvatar(draftAvatar.value))

async function handleSaveProfile() {
  if (!isOwnProfile.value || isSavingProfile.value) return
  profileError.value = ''
  profileFeedback.value = ''

  const trimmed = draftName.value.trim().replace(/\s+/g, ' ')
  if (trimmed.length < 2) {
    profileError.value = 'Nama minimal harus terdiri dari 2 karakter.'
    return
  }
  if (trimmed.length > 40) {
    profileError.value = 'Nama maksimal terdiri dari 40 karakter.'
    return
  }
  if (!/^[a-zA-Z0-9 .,_'()-]+$/.test(trimmed)) {
    profileError.value = 'Nama hanya boleh berisi huruf, angka, spasi, dan tanda baca umum (. , _ \' ( ) -).'
    return
  }

  const selectedAvatarId = resolveAvatarId(draftAvatar.value)
  isSavingProfile.value = true
  const result = await updateUserProfile({ name: trimmed, avatar: selectedAvatarId })
  isSavingProfile.value = false

  if (!result.success) {
    profileError.value = result.message || 'Gagal memperbarui profil pengguna.'
    return
  }

  if (profile.value && result.user) {
    profile.value = {
      ...profile.value,
      name: result.user.name,
      avatar: result.user.avatar,
      picture: null,
    }
  }
  isEditingProfile.value = false
  profileFeedback.value = 'Profil dan avatar berhasil diperbarui.'
}

const joinedLabel = computed(() => {
  const raw = profile.value?.createdAt
  if (!raw) return 'Aktif di EQuest'
  const dt = new Date(raw)
  if (Number.isNaN(dt.getTime())) return 'Aktif di EQuest'
  return `Bergabung ${dt.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}`
})

const badges = computed(() => profile.value?.stats?.badges || [])

const tierPillClass = computed(() => {
  const xp = Number(profile.value?.stats?.xp || 0)
  if (xp >= 400) return 'bg-amber-100 text-amber-800 border-amber-200'
  if (xp >= 250) return 'bg-purple-100 text-purple-800 border-purple-200'
  if (xp >= 100) return 'bg-blue-100 text-blue-800 border-blue-200'
  if (xp >= 30) return 'bg-emerald-100 text-emerald-800 border-emerald-200'
  return 'bg-slate-100 text-slate-700 border-slate-200'
})

function goBack() {
  if (window.history.length > 1) {
    router.back()
  } else {
    router.push('/')
  }
}

watch(targetProfileId, () => {
  loadProfile()
})

onMounted(() => {
  loadProfile()
})

onUnmounted(() => {
  if (showcaseObserver) {
    showcaseObserver.disconnect()
    showcaseObserver = null
  }
})
</script>

<template>
  <div class="min-h-screen bg-[#D8EDFB] text-[#0f2852] font-sans antialiased transition-colors duration-300">
    <Navbar />
    <div class="relative z-20 px-4 py-8 sm:px-6 lg:px-8">
      <main class="mx-auto max-w-4xl space-y-6">
      <!-- Top navigation row -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          class="inline-flex items-center gap-2 rounded-xl border border-[#BAE0FC] bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition hover:border-[#2D6BE4] hover:text-[#2D6BE4]"
          @click="goBack"
        >
          ← Kembali
        </button>

        <RouterLink
          to="/"
          class="inline-flex items-center gap-1.5 rounded-xl border border-[#BAE0FC] bg-white px-4 py-2 text-xs font-semibold text-[#2D6BE4] shadow-2xs transition hover:bg-[#EFF6FF]"
        >
          Ke Beranda
        </RouterLink>
      </div>

      <!-- Loading -->
      <div
        v-if="isLoading"
        class="rounded-2xl border border-[#C5E4FA] bg-white p-10 text-center shadow-2xs"
      >
        <div
          class="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-3 border-[#BAE0FC] border-t-[#2D6BE4]"
        ></div>
        <p class="text-sm font-medium text-slate-500">Memuat profil pengguna...</p>
      </div>

      <!-- Error / Not found -->
      <div
        v-else-if="errorMessage || !profile"
        class="rounded-2xl border border-red-200 bg-white p-8 text-center shadow-2xs"
      >
        <p class="text-base font-semibold text-red-700">{{ errorMessage || 'Profil tidak tersedia.' }}</p>
        <RouterLink
          to="/"
          class="mt-4 inline-flex rounded-xl bg-[#2D6BE4] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#2358C4]"
        >
          Kembali ke Beranda
        </RouterLink>
      </div>

      <!-- Profile Content -->
      <template v-else>
        <!-- Hero Profile Card -->
        <section class="overflow-hidden rounded-3xl border border-[#C5E4FA] bg-white shadow-sm">
          <!-- Theme-consistent decorative top banner -->
          <div
            class="relative h-28 w-full overflow-hidden sm:h-36"
            style="background: linear-gradient(135deg, var(--eq-banner-from, #2d6be4), var(--eq-banner-via, #3b82f6), var(--eq-banner-to, #60a5fa));"
          >
            <div class="pointer-events-none absolute -top-8 -right-8 h-36 w-36 rounded-full bg-white/15"></div>
            <div class="pointer-events-none absolute -bottom-10 left-12 h-28 w-28 rounded-full bg-white/10"></div>

            <div class="relative z-10 flex h-full items-start justify-end p-4 sm:p-5">
              <span
                class="rounded-full border border-white/30 bg-white/20 px-3 py-1 text-xs font-semibold text-white backdrop-blur-xs"
              >
                {{ isOwnProfile ? 'Profil Saya' : 'Profil Publik' }}
              </span>
            </div>
          </div>

          <!-- Profile Info Body (relative z-10 so avatar cleanly overlaps banner without clipping) -->
          <div class="relative z-10 px-5 pb-6 sm:px-8 sm:pb-8">
            <div class="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div class="flex min-w-0 flex-1 flex-col items-start gap-4 sm:flex-row sm:items-start sm:gap-5">
                <!-- Avatar Card Overlap Box -->
                <div
                  class="relative z-20 -mt-12 flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-3xl border-4 border-white bg-[#EFF6FF] shadow-md sm:-mt-14 sm:h-28 sm:w-28"
                >
                  <UserAvatar
                    :avatar="isEditingProfile ? draftAvatar : profile.avatar"
                    :alt="profile.name"
                  />
                </div>

                <!-- Name + Badges cleanly below banner -->
                <div class="min-w-0 flex-1 space-y-2 pt-1 sm:pt-3.5">
                  <div class="flex flex-wrap items-center gap-2.5">
                    <h1 class="break-words text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
                      {{ profile.name }}
                    </h1>
                    <button
                      v-if="isOwnProfile && !isEditingProfile"
                      type="button"
                      class="inline-flex items-center gap-1.5 rounded-lg border border-[#BAE0FC] bg-[#EFF6FF] px-3 py-1 text-xs font-semibold text-[#2D6BE4] transition hover:bg-[#DCEFFD] cursor-pointer"
                      @click="startEditingProfile"
                    >
                      <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931z"
                        />
                      </svg>
                      Edit Profil
                    </button>
                  </div>

                  <div class="flex flex-wrap items-center gap-2">
                    <span class="rounded-full border px-2.5 py-0.5 text-xs font-semibold" :class="tierPillClass">
                      {{ profile.tierLabel }}
                    </span>
                    <span
                      class="rounded-full border border-[#BAE0FC] px-2.5 py-0.5 text-xs font-semibold text-[#2D6BE4]"
                      style="background-color: var(--eq-surface-tint, #eff6ff);"
                    >
                      Level {{ profile.level }}
                    </span>
                    <span
                      v-if="profile.rank"
                      class="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800"
                    >
                      Peringkat #{{ profile.rank }}
                    </span>
                  </div>

                  <p class="break-words text-xs text-slate-500">
                    {{ joinedLabel }}
                    <template v-if="isOwnProfile && profile.email">
                      · {{ profile.email }}
                    </template>
                  </p>
                </div>
              </div>

              <!-- Quick links ONLY on own profile -->
              <div v-if="isOwnProfile" class="flex shrink-0 flex-wrap items-center gap-2 pt-1 lg:pt-3.5">
                <RouterLink
                  to="/progress"
                  class="rounded-xl border border-[#BAE0FC] bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-[#2D6BE4] hover:text-[#2D6BE4]"
                >
                  Progres Lengkap
                </RouterLink>
                <RouterLink
                  to="/blind-box"
                  class="rounded-xl bg-[#2D6BE4] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#2358C4]"
                >
                  Koleksi Blind Box
                </RouterLink>
              </div>
            </div>

            <!-- Inline Edit Profile Panel (Own Profile Only: Display Name + Built-in EQuest Avatar Grid) -->
            <form
              v-if="isOwnProfile && isEditingProfile"
              class="mt-6 space-y-5 rounded-2xl border border-[#BAE0FC] p-4 sm:p-5"
              style="background-color: var(--eq-surface-tint, #f8fbff);"
              @submit.prevent="handleSaveProfile"
            >
              <!-- Live Preview Before Saving -->
              <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#C5E4FA] bg-white p-3.5">
                <div class="flex items-center gap-3.5">
                  <div class="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-2 border-[#BAE0FC] shadow-2xs">
                    <UserAvatar :avatar="draftAvatar" :alt="previewAvatarObj.name" />
                  </div>
                  <div>
                    <p class="text-[11px] font-semibold uppercase tracking-wider text-[#2D6BE4]">
                      Preview sebelum disimpan
                    </p>
                    <p class="text-sm font-bold text-slate-900">
                      {{ draftName.trim() || profile.name }}
                    </p>
                    <p class="text-xs text-slate-500">
                      Avatar: {{ previewAvatarObj.name }} · {{ previewAvatarObj.badge }}
                    </p>
                  </div>
                </div>
                <span class="rounded-full border border-[#BAE0FC] bg-[#EFF6FF] px-2.5 py-1 text-[11px] font-semibold text-[#2D6BE4]">
                  Avatar Resmi EQuest
                </span>
              </div>

              <!-- Display Name Input -->
              <div>
                <label for="profile-username-input" class="block text-xs font-semibold text-slate-700">
                  Nama Tampilan (2–40 karakter, harus unik)
                </label>
                <input
                  id="profile-username-input"
                  v-model="draftName"
                  type="text"
                  minlength="2"
                  maxlength="40"
                  required
                  placeholder="Masukkan nama tampilan..."
                  class="mt-1.5 w-full rounded-xl border border-[#BAE0FC] bg-white px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-[#2D6BE4] focus:ring-2 focus:ring-[#2D6BE4]/15"
                />
              </div>

              <!-- Built-in EQuest Avatar Grid (No Upload / External URL / Google Photo) -->
              <div>
                <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <p class="text-xs font-semibold text-slate-700">
                    Pilih Avatar Karakter Bawaan EQuest ({{ EQUEST_AVATARS.length }} Pilihan)
                  </p>
                  <p class="text-[11px] text-slate-500">
                    Klik salah satu karakter untuk mengganti tampilan profil
                  </p>
                </div>

                <div class="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-6">
                  <button
                    v-for="av in EQUEST_AVATARS"
                    :key="av.id"
                    type="button"
                    class="group relative flex flex-col items-center gap-1.5 rounded-2xl border p-2.5 text-center transition cursor-pointer"
                    :class="
                      draftAvatar === av.id
                        ? 'border-[#2D6BE4] bg-[#EFF6FF] ring-2 ring-[#2D6BE4]/25 shadow-xs'
                        : 'border-[#DCEFFD] bg-white hover:border-[#7CBDF8] hover:bg-[#F8FBFF]'
                    "
                    @click="draftAvatar = av.id"
                  >
                    <span
                      v-if="draftAvatar === av.id"
                      class="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#2D6BE4] text-[10px] font-bold text-white shadow-2xs"
                      aria-label="Terpilih"
                    >
                      ✓
                    </span>
                    <div class="h-14 w-14 overflow-hidden rounded-2xl border border-white shadow-2xs transition-transform duration-200 group-hover:scale-105">
                      <UserAvatar :avatar="av.id" :alt="av.name" />
                    </div>
                    <span class="line-clamp-1 w-full text-[11px] font-semibold text-slate-800">
                      {{ av.name }}
                    </span>
                  </button>
                </div>
              </div>

              <p v-if="profileError" class="text-xs font-medium text-red-600">
                {{ profileError }}
              </p>

              <!-- Save / Cancel Actions -->
              <div class="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  :disabled="isSavingProfile"
                  class="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 cursor-pointer"
                  @click="cancelEditingProfile"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  :disabled="isSavingProfile"
                  class="rounded-xl bg-[#2D6BE4] px-5 py-2 text-xs font-semibold text-white transition hover:bg-[#2358C4] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                >
                  {{ isSavingProfile ? 'Menyimpan...' : 'Simpan Profil' }}
                </button>
              </div>
            </form>

            <!-- Save Feedback -->
            <div
              v-if="profileFeedback"
              class="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-700"
            >
              {{ profileFeedback }}
            </div>
          </div>
        </section>

        <!-- Stats Summary Cards -->
        <section class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <div class="rounded-2xl border border-[#C5E4FA] bg-white p-4 shadow-2xs">
            <p class="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Total XP</p>
            <p class="mt-1.5 text-2xl font-bold text-[#2D6BE4]">{{ profile.stats.xp }}</p>
            <p class="mt-0.5 text-[11px] text-slate-500">Poin belajar</p>
          </div>

          <div class="rounded-2xl border border-[#C5E4FA] bg-white p-4 shadow-2xs">
            <p class="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Streak</p>
            <p class="mt-1.5 text-2xl font-bold text-amber-600">{{ profile.stats.streak }}</p>
            <p class="mt-0.5 text-[11px] text-slate-500">Hari beruntun</p>
          </div>

          <div class="rounded-2xl border border-[#C5E4FA] bg-white p-4 shadow-2xs">
            <p class="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Soal Selesai</p>
            <p class="mt-1.5 text-2xl font-bold text-slate-900">{{ profile.stats.soalSelesai }}</p>
            <p class="mt-0.5 text-[11px] text-slate-500">Terverifikasi</p>
          </div>

          <div class="rounded-2xl border border-[#C5E4FA] bg-white p-4 shadow-2xs">
            <p class="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Latihan</p>
            <p class="mt-1.5 text-2xl font-bold text-emerald-600">{{ profile.stats.completedLatihan }}</p>
            <p class="mt-0.5 text-[11px] text-slate-500">Tugas tuntas</p>
          </div>

          <div class="rounded-2xl border border-[#C5E4FA] bg-white p-4 shadow-2xs">
            <p class="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Figure 3D</p>
            <p class="mt-1.5 text-2xl font-bold text-slate-900">{{ profile.stats.unlockedFiguresCount }}</p>
            <p class="mt-0.5 text-[11px] text-slate-500">Koleksi terbuka</p>
          </div>

          <div class="rounded-2xl border border-[#C5E4FA] bg-white p-4 shadow-2xs">
            <p class="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Blind Box</p>
            <p class="mt-1.5 text-2xl font-bold text-[#2D6BE4]">{{ profile.stats.openedBoxes }}</p>
            <p class="mt-0.5 text-[11px] text-slate-500">Kotak dibuka</p>
          </div>
        </section>

        <!-- Etalase Figur (3 Slot Koleksi 3D GLB) -->
        <section
          ref="showcaseSectionRef"
          data-testid="profile-figure-showcase"
          class="rounded-2xl border border-[#C5E4FA] bg-white p-6 shadow-2xs space-y-5"
        >
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-lg font-semibold text-slate-900">Etalase Figur</h2>
              <p class="mt-0.5 text-xs text-slate-500">
                <template v-if="isOwnProfile">
                  Pajang maksimal 3 figur 3D favorit dari koleksimu agar dapat dilihat oleh pemain lain.
                </template>
                <template v-else>
                  Koleksi figur 3D pilihan yang dipajang oleh {{ profile.name }}.
                </template>
              </p>
            </div>

            <span
              class="rounded-full border border-[#BAE0FC] px-3 py-1 text-xs font-semibold text-[#2D6BE4]"
              style="background-color: var(--eq-surface-tint, #eff6ff);"
            >
              {{ filledShowcaseCount }} / 3 Slot Terisi
            </span>
          </div>

          <!-- Feedback Simpan / Error Etalase -->
          <div
            v-if="showcaseFeedback"
            class="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-700"
          >
            {{ showcaseFeedback }}
          </div>
          <div
            v-if="showcaseError && !isShowcasePickerOpen"
            class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
          >
            {{ showcaseError }}
          </div>

          <!-- Grid Tepat 3 Slot Etalase -->
          <div class="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div
              v-for="slot in showcaseSlots"
              :key="slot.slotIndex"
              :data-testid="`showcase-slot-${slot.slotIndex}`"
              :data-figure-id="slot.figureId || ''"
              class="flex flex-col justify-between overflow-hidden rounded-2xl border border-b-6 p-4 transition"
              :class="
                slot.figure
                  ? getShowcaseCardClass(slot.figure.rarity)
                  : 'border-dashed border-[#BAE0FC] border-b-[#DCEFFD] bg-gradient-to-b from-[#F8FBFF] to-[#EFF6FF]/60'
              "
            >
              <!-- Slot Header -->
              <div class="flex items-center justify-between gap-2">
                <span class="rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 shadow-2xs">
                  Slot #{{ slot.slotIndex }}
                </span>

                <span
                  v-if="slot.figure"
                  class="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                  :class="getRarityBadgeClass(slot.figure.rarity)"
                >
                  {{ slot.figure.rarity }}
                </span>
                <span
                  v-else
                  class="rounded-full border border-slate-200 bg-white/80 px-2.5 py-0.5 text-[10px] font-medium text-slate-400"
                >
                  Kosong
                </span>
              </div>

              <!-- Isi Slot: Model 3D GLB (bila terisi) atau Tampilan Kosong Menarik -->
              <template v-if="slot.figure">
                <div class="relative my-3 h-52 w-full overflow-hidden rounded-xl border border-white/80 bg-white/75 shadow-inner">
                  <FigureGlbViewer
                    v-if="isShowcaseVisible"
                    :compact="true"
                    :model-url="slot.figure.modelUrl"
                    :figure-name="slot.figure.name"
                    :rarity="slot.figure.rarity"
                    :preferred-clip="slot.figure.defaultClip"
                    :fallback-image="FIGURE_IMAGES_MAP[slot.figure.id]"
                    :auto-rotate="true"
                  />
                  <div
                    v-else
                    class="flex h-full w-full items-center justify-center p-4"
                  >
                    <img
                      :src="FIGURE_IMAGES_MAP[slot.figure.id]"
                      :alt="slot.figure.name"
                      loading="lazy"
                      class="max-h-36 w-auto object-contain drop-shadow-md"
                    />
                  </div>
                </div>

                <div class="space-y-2.5 border-t border-slate-200/70 pt-3">
                  <div class="text-center">
                    <p class="line-clamp-1 text-sm font-bold text-[#0A2540]">
                      {{ slot.figure.name }}
                    </p>
                    <p class="mt-0.5 truncate text-[11px] text-slate-500">
                      {{ slot.figure.category }} • {{ slot.figure.series }}
                    </p>
                  </div>

                  <!-- Tombol Ganti / Lepas HANYA untuk Pemilik Profil -->
                  <div v-if="isOwnProfile" class="flex items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      :data-testid="`showcase-replace-btn-${slot.slotIndex}`"
                      :disabled="isSavingShowcase"
                      @click="openShowcasePicker(slot.slotIndex)"
                      class="flex-1 rounded-xl border border-[#BAE0FC] bg-white px-3 py-1.5 text-xs font-semibold text-[#2D6BE4] transition hover:bg-[#EFF6FF] disabled:opacity-50 cursor-pointer"
                    >
                      Ganti
                    </button>
                    <button
                      type="button"
                      :data-testid="`showcase-remove-btn-${slot.slotIndex}`"
                      :disabled="isSavingShowcase"
                      @click="handleClearShowcaseSlot(slot.slotIndex)"
                      class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                    >
                      Lepas
                    </button>
                  </div>
                </div>
              </template>

              <!-- Tampilan Slot Kosong -->
              <template v-else>
                <div class="my-3 flex h-52 flex-col items-center justify-center rounded-xl border border-dashed border-[#C5E4FA] bg-white/70 px-4 text-center">
                  <div
                    class="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#BAE0FC] shadow-2xs"
                    style="background-color: var(--eq-surface-tint, #eff6ff); color: var(--eq-primary, #2d6be4);"
                  >
                    <svg class="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M12 3l2.4 5.1 5.6.8-4 3.9.9 5.5L12 15.7 7.1 18.3l.9-5.5-4-3.9 5.6-.8L12 3z" />
                      <path stroke-linecap="round" stroke-linejoin="round" d="M5 21h14" />
                    </svg>
                  </div>
                  <p class="mt-3 text-xs font-semibold text-slate-700">
                    Pedestal Etalase #{{ slot.slotIndex }}
                  </p>
                  <p class="mt-1 text-[11px] text-slate-500">
                    <template v-if="isOwnProfile">
                      Pilih figur dari koleksimu untuk dipamerkan dalam tampilan 3D.
                    </template>
                    <template v-else>
                      Belum ada figur yang dipajang pada slot ini.
                    </template>
                  </p>
                </div>

                <div class="border-t border-slate-200/60 pt-3">
                  <button
                    v-if="isOwnProfile"
                    type="button"
                    :data-testid="`showcase-pick-btn-${slot.slotIndex}`"
                    :disabled="isSavingShowcase"
                    @click="openShowcasePicker(slot.slotIndex)"
                    class="w-full rounded-xl bg-[#2D6BE4] px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#2358C4] disabled:opacity-50 cursor-pointer"
                  >
                    + Pilih Figur Koleksi
                  </button>
                  <p v-else class="py-1 text-center text-[11px] font-medium text-slate-400">
                    Slot Etalase Kosong
                  </p>
                </div>
              </template>
            </div>
          </div>
        </section>

        <!-- Modal Pemilihan Figur Etalase (HANYA Pemilik Profil & HANYA dari Koleksi yang Sudah Dimiliki) -->
        <div
          v-if="isOwnProfile && isShowcasePickerOpen"
          data-testid="showcase-picker-modal"
          class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-4 backdrop-blur-xs"
          @click="closeShowcasePicker"
        >
          <div
            class="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-[#C5E4FA] bg-white p-5 shadow-2xl sm:p-6 space-y-4"
            @click.stop
          >
            <div class="flex items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
              <div>
                <span class="inline-flex rounded-full bg-[#EFF6FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#2D6BE4]">
                  Atur Etalase Figur • Slot #{{ activePickerSlot }}
                </span>
                <h3 class="mt-1 text-base font-bold text-slate-900 sm:text-lg">
                  Pilih Figur dari Koleksimu
                </h3>
                <p class="mt-0.5 text-xs text-slate-500">
                  Hanya figur yang sudah kamu peroleh dari Blind Box yang dapat dipajang di etalase.
                </p>
              </div>
              <button
                type="button"
                @click="closeShowcasePicker"
                class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-xs text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div
              v-if="showcaseError"
              class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
            >
              {{ showcaseError }}
            </div>

            <!-- Jika Belum Memiliki Figur Sama Sekali -->
            <div
              v-if="ownedFiguresForPicker.length === 0"
              class="rounded-2xl border border-dashed border-[#BAE0FC] bg-[#F8FBFF] p-8 text-center space-y-3"
            >
              <p class="text-sm font-semibold text-slate-800">
                Kamu belum memiliki figur di lemari koleksi.
              </p>
              <p class="text-xs text-slate-500">
                Buka Mystery Blind Box terlebih dahulu untuk mendapatkan figur 3D yang bisa dipajang!
              </p>
              <RouterLink
                to="/blind-box"
                class="inline-flex rounded-xl bg-[#2D6BE4] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#2358C4]"
              >
                Buka Mystery Blind Box
              </RouterLink>
            </div>

            <!-- Daftar Figur yang Sudah Dimiliki (Urut Mythic -> Common) -->
            <template v-else>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-1.5">
                  <button
                    v-for="cat in pickerCategories"
                    :key="cat"
                    type="button"
                    @click="showcaseSearchCategory = cat"
                    class="rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer"
                    :class="
                      showcaseSearchCategory === cat
                        ? 'bg-[#2D6BE4] text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                    "
                  >
                    {{ cat }}
                  </button>
                </div>

                <button
                  v-if="showcaseSlots[activePickerSlot - 1]?.figureId"
                  type="button"
                  :disabled="isSavingShowcase"
                  @click="handleClearShowcaseSlot(activePickerSlot)"
                  class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-100 cursor-pointer"
                >
                  Kosongkan Slot #{{ activePickerSlot }}
                </button>
              </div>

              <div class="grid max-h-[50vh] grid-cols-2 gap-3 overflow-y-auto pr-1 sm:grid-cols-3">
                <button
                  v-for="fig in filteredOwnedFiguresForPicker"
                  :key="fig.id"
                  type="button"
                  :data-testid="`picker-figure-${fig.id}`"
                  :disabled="isSavingShowcase"
                  @click="handleSelectFigureForSlot(fig.id)"
                  class="group relative flex flex-col items-center justify-between rounded-2xl border p-3 text-center transition cursor-pointer"
                  :class="
                    findSlotHoldingFigure(fig.id) === activePickerSlot
                      ? 'border-[#2D6BE4] bg-[#EFF6FF] ring-2 ring-[#2D6BE4]/25'
                      : 'border-slate-200 bg-white hover:border-[#7CBDF8] hover:bg-[#F8FBFF]'
                  "
                >
                  <div class="flex w-full items-center justify-between gap-1">
                    <span
                      class="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                      :class="getRarityBadgeClass(fig.rarity)"
                    >
                      {{ fig.rarity }}
                    </span>
                    <span
                      v-if="findSlotHoldingFigure(fig.id)"
                      class="rounded-full bg-[#2D6BE4] px-2 py-0.5 text-[9px] font-bold text-white"
                    >
                      Slot #{{ findSlotHoldingFigure(fig.id) }}
                    </span>
                  </div>

                  <div class="my-2.5 flex h-24 w-full items-center justify-center">
                    <img
                      :src="FIGURE_IMAGES_MAP[fig.id]"
                      :alt="fig.name"
                      loading="lazy"
                      class="max-h-22 w-auto object-contain drop-shadow-sm transition-transform group-hover:scale-105"
                    />
                  </div>

                  <div class="w-full border-t border-slate-100 pt-2">
                    <p class="line-clamp-1 text-xs font-semibold text-slate-900">
                      {{ fig.name }}
                    </p>
                    <p class="mt-0.5 truncate text-[10px] text-slate-500">
                      {{ fig.category }}
                    </p>
                  </div>
                </button>
              </div>
            </template>
          </div>
        </div>

        <!-- Achievements / Badges Section -->
        <section class="rounded-2xl border border-[#C5E4FA] bg-white p-6 shadow-2xs">
          <div class="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-lg font-semibold text-slate-900">Pencapaian &amp; Lencana</h2>
              <p class="mt-0.5 text-xs text-slate-500">
                Koleksi pencapaian belajar berdasarkan XP, streak, dan latihan.
              </p>
            </div>
            <span
              class="rounded-full border border-[#BAE0FC] px-3 py-1 text-xs font-semibold text-[#2D6BE4]"
              style="background-color: var(--eq-surface-tint, #eff6ff);"
            >
              {{ profile.stats.unlockedBadgesCount }} / {{ profile.stats.totalBadgesCount }} Terbuka
            </span>
          </div>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div
              v-for="badge in badges"
              :key="badge.id"
              class="flex items-start gap-3 rounded-xl border p-4 transition"
              :class="
                badge.unlocked
                  ? 'border-[#7CBDF8] bg-[#EFF6FF]/70 shadow-2xs'
                  : 'border-slate-200 bg-slate-50/70 opacity-75'
              "
            >
              <div
                class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                :class="
                  badge.unlocked
                    ? 'bg-[#2D6BE4] text-white'
                    : 'bg-slate-200 text-slate-500'
                "
              >
                <svg
                  v-if="badge.unlocked"
                  class="h-5 w-5"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.2"
                  viewBox="0 0 24 24"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"
                  />
                </svg>
                <svg
                  v-else
                  class="h-5 w-5"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  viewBox="0 0 24 24"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z"
                  />
                </svg>
              </div>
              <div class="min-w-0">
                <p class="text-sm font-semibold text-slate-900">
                  {{ badge.name || badge.title }}
                </p>
                <p class="mt-0.5 text-xs text-slate-500">
                  {{ badge.desc || badge.description }}
                </p>
              </div>
            </div>
          </div>
        </section>
      </template>
      </main>
    </div>
  </div>
</template>
