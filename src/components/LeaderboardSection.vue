<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import UserAvatar from './UserAvatar.vue'
import { fetchLeaderboardFromServer, getLeaderboard } from '../utils/equestState'

const props = defineProps({
  currentUserEmail: {
    type: String,
    default: '',
  },
  title: {
    type: String,
    default: 'Papan Peringkat',
  },
  subtitle: {
    type: String,
    default: 'Lihat juara belajar dan klik nama untuk membuka profil publik.',
  },
  compact: {
    type: Boolean,
    default: false,
  },
})

const entries = ref(getLeaderboard(props.currentUserEmail))
const isLoading = ref(false)
const brokenPictures = ref({})

function syncLocalLeaderboard() {
  entries.value = getLeaderboard(props.currentUserEmail)
}

async function refreshFromServer() {
  isLoading.value = true
  try {
    const serverEntries = await fetchLeaderboardFromServer()
    if (Array.isArray(serverEntries)) {
      entries.value = getLeaderboard(props.currentUserEmail)
    } else {
      syncLocalLeaderboard()
    }
  } finally {
    isLoading.value = false
  }
}

function handlePictureError(id) {
  brokenPictures.value = {
    ...brokenPictures.value,
    [id]: true,
  }
}

function showPicture(item) {
  return Boolean(item?.picture && !brokenPictures.value[item.id])
}

const topThree = computed(() => entries.value.slice(0, 3))
const podiumOrdered = computed(() => {
  const first = topThree.value[0] || null
  const second = topThree.value[1] || null
  const third = topThree.value[2] || null
  // Order for desktop podium: #2 left, #1 center, #3 right
  const ordered = []
  if (second) ordered.push({ entry: second, spot: 2 })
  if (first) ordered.push({ entry: first, spot: 1 })
  if (third) ordered.push({ entry: third, spot: 3 })
  return ordered
})

const remainingEntries = computed(() => entries.value.slice(3))

const myEntry = computed(() => entries.value.find((item) => item.isCurrentUser) || null)

function getPodiumCardClass(spot, isCurrentUser) {
  if (spot === 1) {
    return [
      'order-1 sm:order-2 sm:-mt-3 border-2 border-amber-300 bg-gradient-to-b from-amber-50/95 via-white to-amber-50/40 shadow-md',
      isCurrentUser ? 'ring-2 ring-amber-400/70 ring-offset-2' : '',
    ]
  }
  if (spot === 2) {
    return [
      'order-2 sm:order-1 border border-slate-300 bg-gradient-to-b from-slate-100/80 via-white to-slate-50/40 shadow-xs',
      isCurrentUser ? 'ring-2 ring-[#2D6BE4]/50 ring-offset-1' : '',
    ]
  }
  return [
    'order-3 sm:order-3 border border-orange-200 bg-gradient-to-b from-orange-50/80 via-white to-amber-50/30 shadow-xs',
    isCurrentUser ? 'ring-2 ring-[#2D6BE4]/50 ring-offset-1' : '',
  ]
}

onMounted(() => {
  syncLocalLeaderboard()
  refreshFromServer()
  window.addEventListener('equest-leaderboard-updated', syncLocalLeaderboard)
  window.addEventListener('equest-stats-updated', syncLocalLeaderboard)
})

onUnmounted(() => {
  window.removeEventListener('equest-leaderboard-updated', syncLocalLeaderboard)
  window.removeEventListener('equest-stats-updated', syncLocalLeaderboard)
})
</script>

<template>
  <section
    id="peringkat"
    class="rounded-2xl border border-[#C5E4FA] bg-white shadow-2xs"
    :class="compact ? 'p-5 sm:p-6' : 'p-6 sm:p-7'"
  >
    <div class="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div class="flex items-start gap-3">
        <div
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-xs"
          style="background: linear-gradient(135deg, var(--eq-banner-from, #2d6be4), var(--eq-banner-to, #60a5fa));"
        >
          <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M8 21h8m-4-4v4m-5-9a5 5 0 0 0 10 0V4H7v8ZM5 5H3v2a3 3 0 0 0 3 3h1M19 5h2v2a3 3 0 0 1-3 3h-1"
            />
          </svg>
        </div>
        <div>
          <h2 class="text-lg font-semibold text-slate-900 sm:text-xl">
            {{ title }}
          </h2>
          <p class="mt-0.5 text-sm text-slate-500">
            {{ subtitle }}
          </p>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <span
          v-if="myEntry"
          class="inline-flex items-center gap-1.5 rounded-full border border-[#BAE0FC] px-3 py-1 text-xs font-semibold text-[#2D6BE4]"
          style="background-color: var(--eq-surface-tint, #eff6ff);"
        >
          Peringkat Kamu: #{{ myEntry.rank }}
        </span>
        <span
          v-if="isLoading"
          class="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-500"
        >
          Sinkronisasi...
        </span>
      </div>
    </div>

    <div
      v-if="entries.length === 0"
      class="rounded-xl border border-dashed border-[#BAE0FC] px-4 py-10 text-center text-sm text-slate-500"
      style="background-color: var(--eq-surface-tint, #f8fbff);"
    >
      Belum ada data peringkat pengguna. Kerjakan latihan atau kuis untuk meraih XP pertamamu!
    </div>

    <div v-else class="space-y-6">
      <!-- Top 3 Podium Showcase -->
      <div
        class="grid grid-cols-1 gap-4"
        :class="
          podiumOrdered.length === 1
            ? 'sm:mx-auto sm:max-w-sm'
            : podiumOrdered.length === 2
              ? 'sm:grid-cols-2'
              : 'sm:grid-cols-3 sm:items-end'
        "
      >
        <div
          v-for="slot in podiumOrdered"
          :key="slot.entry.id"
          class="relative flex flex-col items-center rounded-2xl p-5 text-center transition hover:-translate-y-0.5 hover:shadow-md"
          :class="getPodiumCardClass(slot.spot, slot.entry.isCurrentUser)"
        >
          <!-- Crown / Medal Top Pill -->
          <div
            v-if="slot.spot === 1"
            class="mb-3 inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-100 px-3 py-1 text-[11px] font-bold tracking-wide text-amber-800 uppercase shadow-2xs"
          >
            <svg class="h-3.5 w-3.5 text-amber-600" fill="currentColor" viewBox="0 0 24 24">
              <path d="M5 16L3 6l5.5 4L12 4l3.5 6L21 6l-2 10H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z" />
            </svg>
            Juara 1
          </div>
          <div
            v-else-if="slot.spot === 2"
            class="mb-3 inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700"
          >
            <span class="inline-block h-2 w-2 rounded-full bg-slate-400"></span>
            Peringkat #2
          </div>
          <div
            v-else
            class="mb-3 inline-flex items-center gap-1 rounded-full border border-orange-200 bg-orange-100/90 px-2.5 py-0.5 text-[11px] font-bold text-orange-800"
          >
            <span class="inline-block h-2 w-2 rounded-full bg-orange-400"></span>
            Peringkat #3
          </div>

          <!-- Clickable Avatar -->
          <RouterLink
            :to="`/profile/${slot.entry.id}`"
            class="group relative mb-3 block focus:outline-none"
            :title="`Lihat profil ${slot.entry.name}`"
          >
            <div
              class="flex items-center justify-center overflow-hidden rounded-full font-bold transition group-hover:scale-105"
              :class="[
                slot.spot === 1
                  ? 'h-16 w-16 border-2 border-amber-400 bg-amber-100 text-lg text-amber-800 shadow-sm'
                  : slot.spot === 2
                    ? 'h-13 w-13 border-2 border-slate-300 bg-slate-100 text-sm text-slate-700'
                    : 'h-13 w-13 border-2 border-orange-300 bg-orange-100 text-sm text-orange-800',
              ]"
            >
              <UserAvatar :avatar="slot.entry.avatar" :alt="slot.entry.name" />
            </div>
            <span
              class="absolute -right-1 -bottom-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white text-[11px] font-extrabold text-white shadow-xs"
              :class="
                slot.spot === 1
                  ? 'bg-amber-500'
                  : slot.spot === 2
                    ? 'bg-slate-500'
                    : 'bg-orange-500'
              "
            >
              {{ slot.spot }}
            </span>
          </RouterLink>

          <!-- Clickable Name + Kamu Pill -->
          <div class="flex max-w-full flex-wrap items-center justify-center gap-1.5">
            <RouterLink
              :to="`/profile/${slot.entry.id}`"
              class="max-w-full truncate text-sm font-bold text-slate-900 transition hover:text-[#2D6BE4] hover:underline"
              :class="slot.spot === 1 ? 'text-base' : ''"
            >
              {{ slot.entry.name }}
            </RouterLink>
            <span
              v-if="slot.entry.isCurrentUser"
              class="rounded-full bg-[#2D6BE4] px-2 py-0.5 text-[10px] font-semibold text-white"
            >
              Kamu
            </span>
          </div>

          <span class="mt-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold" :class="slot.entry.tierClass">
            {{ slot.entry.tierLabel }}
          </span>

          <!-- Prominent XP -->
          <div class="mt-3 flex items-baseline justify-center gap-1">
            <span
              class="font-extrabold tracking-tight"
              :class="slot.spot === 1 ? 'text-2xl text-amber-600' : 'text-lg text-[#2D6BE4]'"
            >
              {{ slot.entry.xp }}
            </span>
            <span class="text-xs font-semibold text-slate-500">XP</span>
          </div>

          <p class="mt-1 text-[11px] text-slate-500">
            {{ slot.entry.streak }} hari streak · {{ slot.entry.soalSelesai }} soal
          </p>

          <RouterLink
            :to="`/profile/${slot.entry.id}`"
            class="mt-3 inline-flex items-center gap-1 rounded-lg border border-[#DCEFFD] bg-white/90 px-3 py-1 text-[11px] font-semibold text-[#2D6BE4] transition hover:bg-[#EFF6FF]"
          >
            Lihat Profil →
          </RouterLink>
        </div>
      </div>

      <!-- Remaining Ranked Rows (#4+) -->
      <div v-if="remainingEntries.length > 0" class="space-y-2.5">
        <div class="flex items-center justify-between px-1">
          <h3 class="text-xs font-semibold tracking-wider text-slate-500 uppercase">
            Peringkat Lainnya
          </h3>
          <span class="text-xs text-slate-400">Klik nama untuk melihat profil</span>
        </div>

        <div class="space-y-2">
          <RouterLink
            v-for="item in remainingEntries"
            :key="item.id"
            :to="`/profile/${item.id}`"
            class="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-3 transition hover:border-[#2D6BE4]"
            :class="
              item.isCurrentUser
                ? 'border-[#7CBDF8] bg-[#EFF6FF]/90 shadow-2xs'
                : 'border-[#E6F2FC] bg-white hover:bg-[#F8FBFF]'
            "
          >
            <div class="flex min-w-0 flex-1 items-center gap-3">
              <span
                class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#DCEFFD] text-xs font-bold text-slate-700"
                style="background-color: var(--eq-surface-tint, #f8fbff);"
              >
                #{{ item.rank }}
              </span>

              <div
                class="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#BAE0FC] bg-[#EFF6FF] text-xs font-bold text-[#2D6BE4]"
              >
                <UserAvatar :avatar="item.avatar" :alt="item.name" />
              </div>

              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <p class="truncate text-sm font-semibold text-slate-900">
                    {{ item.name }}
                  </p>
                  <span
                    v-if="item.isCurrentUser"
                    class="rounded-full bg-[#2D6BE4] px-2 py-0.5 text-[10px] font-semibold text-white"
                  >
                    Kamu
                  </span>
                  <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold" :class="item.tierClass">
                    {{ item.tierLabel }}
                  </span>
                </div>
                <p class="mt-0.5 text-xs text-slate-500">
                  {{ item.streak }} hari streak · {{ item.soalSelesai }} soal selesai
                </p>
              </div>
            </div>

            <div class="flex shrink-0 items-center gap-3">
              <span class="text-sm font-bold text-[#2D6BE4]">
                {{ item.xp }} XP
              </span>
              <span class="hidden text-xs font-medium text-slate-400 sm:inline">
                Profil →
              </span>
            </div>
          </RouterLink>
        </div>
      </div>
    </div>
  </section>
</template>
