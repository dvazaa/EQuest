<script setup>
import { ref, computed, watch, defineAsyncComponent, onUnmounted } from 'vue'
import { COLLECTIBLE_FIGURES } from '../utils/figureCatalog'
import { FIGURE_IMAGES_MAP } from '../utils/figureCatalog'
import {
  isBlindBoxMuted,
  setBlindBoxMuted,
  playBoxPrepChime,
  playBoxShakeTick,
  playBoxOpenBurst,
  playRarityRevealSfx,
} from '../utils/blindBoxAudio'

// Gunakan sistem viewer Three.js + GLTFLoader + AnimationMixer yang sudah ada (lazy-loaded)
const FigureGlbViewer = defineAsyncComponent(() => import('./FigureGlbViewer.vue'))

const props = defineProps({
  visible: {
    type: Boolean,
    default: false,
  },
  ticketCount: {
    type: Number,
    default: 0,
  },
  isRequesting: {
    type: Boolean,
    default: false,
  },
  reward: {
    type: Object,
    default: null,
  },
  errorMessage: {
    type: String,
    default: '',
  },
})

const emit = defineEmits(['start-open', 'close', 'inspect-3d', 'activate-theme'])

// 4 Tahapan: 'prep' | 'shake' | 'open' | 'reveal'
const stage = ref('prep')
const isMuted = ref(isBlindBoxMuted())
const revealZoom = ref(1.08)

// State animasi guncangan kiri-kanan progresif (Tahap 2)
const shakeOffsetX = ref(0)
const shakeTiltDeg = ref(0)
const shakeScale = ref(1)
const shakeProgress = ref(0)
const pendingSkip = ref(false)

let shakeRafId = null
let shakeStartTime = 0
let stageTimers = []
let shakeTickTimers = []

const SHAKE_DURATION_MS = 1280
const OPEN_DURATION_MS = 740

function clearAllTimers() {
  if (shakeRafId) {
    cancelAnimationFrame(shakeRafId)
    shakeRafId = null
  }
  stageTimers.forEach((id) => clearTimeout(id))
  stageTimers = []
  shakeTickTimers.forEach((id) => clearTimeout(id))
  shakeTickTimers = []
  shakeOffsetX.value = 0
  shakeTiltDeg.value = 0
  shakeScale.value = 1
  shakeProgress.value = 0
}

function toggleMute() {
  isMuted.value = !isMuted.value
  setBlindBoxMuted(isMuted.value)
}

const wonFigureObj = computed(() => {
  if (props.reward?.type !== 'figure' || !props.reward?.figureId) return null
  return COLLECTIBLE_FIGURES.find((f) => f.id === props.reward.figureId) || null
})

const effectiveRarity = computed(() => {
  if (wonFigureObj.value?.rarity) return wonFigureObj.value.rarity
  if (props.reward?.figureRarity) return props.reward.figureRarity
  if (props.reward?.rarity) return props.reward.rarity
  if (props.reward?.type === 'theme') return 'Epic'
  if (props.reward?.type === 'ticket' || props.reward?.type === 'badge') return 'Rare'
  return 'Common'
})

const rarityKey = computed(() => String(effectiveRarity.value || 'Common').toLowerCase())

// Konfigurasi visual berbeda untuk setiap Rarity (Common, Rare, Epic, Legendary, Mythic)
const rarityConfig = computed(() => {
  const key = rarityKey.value
  if (key === 'mythic') {
    return {
      label: 'MYTHIC',
      crest: '✦ MYTHIC COLLECTIBLE ✦',
      badgeClass:
        'bg-gradient-to-r from-rose-500 via-fuchsia-600 to-purple-600 text-white border border-rose-200 shadow-md',
      stageCardClass:
        'border-rose-300/90 bg-gradient-to-b from-[#1A0B2E] via-[#2A1046] to-[#190D2C] text-white',
      beamGradient:
        'radial-gradient(circle, rgba(244,63,94,0.78) 0%, rgba(192,38,211,0.52) 45%, rgba(251,191,36,0.18) 72%, transparent 100%)',
      particleCount: 28,
      particleColors: ['#FB7185', '#E879F9', '#FBBF24', '#C084FC', '#FFF1F2'],
      hasSunburst: true,
      hasDualPedestalRings: true,
      hasShockwave: true,
      emergeClass: 'equest-emerge-mythic',
      subtitleColor: 'text-rose-200',
    }
  }
  if (key === 'legendary') {
    return {
      label: 'LEGENDARY',
      crest: '★ LEGENDARY DROP ★',
      badgeClass:
        'bg-gradient-to-r from-amber-400 to-amber-500 text-amber-950 border border-amber-200 shadow-sm',
      stageCardClass:
        'border-amber-300 bg-gradient-to-b from-[#FFFDF5] via-[#FEF7DC] to-[#FDE68A]/55 text-[#0A2540]',
      beamGradient:
        'radial-gradient(circle, rgba(251,191,36,0.75) 0%, rgba(245,158,11,0.42) 48%, transparent 78%)',
      particleCount: 22,
      particleColors: ['#F59E0B', '#FBBF24', '#FDE68A', '#D97706'],
      hasSunburst: true,
      hasDualPedestalRings: false,
      hasShockwave: true,
      emergeClass: 'equest-emerge-legendary',
      subtitleColor: 'text-amber-700',
    }
  }
  if (key === 'epic') {
    return {
      label: 'EPIC',
      crest: '◆ EPIC COLLECTIBLE ◆',
      badgeClass: 'bg-purple-600 text-white border border-purple-300 shadow-2xs',
      stageCardClass:
        'border-purple-300 bg-gradient-to-b from-[#FAF5FF] via-[#F3E8FF] to-[#E9D5FF]/65 text-[#0A2540]',
      beamGradient:
        'radial-gradient(circle, rgba(168,85,247,0.68) 0%, rgba(139,92,246,0.36) 50%, transparent 78%)',
      particleCount: 16,
      particleColors: ['#A855F7', '#C084FC', '#7C3AED', '#E9D5FF'],
      hasSunburst: false,
      hasDualPedestalRings: false,
      hasShockwave: true,
      emergeClass: 'equest-emerge-epic',
      subtitleColor: 'text-purple-700',
    }
  }
  if (key === 'rare') {
    return {
      label: 'RARE',
      crest: '• RARE DROP •',
      badgeClass: 'bg-sky-500 text-white border border-sky-200 shadow-2xs',
      stageCardClass:
        'border-sky-300 bg-gradient-to-b from-[#F0F9FF] via-[#E0F2FE] to-[#BAE6FD]/55 text-[#0A2540]',
      beamGradient:
        'radial-gradient(circle, rgba(14,165,233,0.52) 0%, rgba(56,189,248,0.25) 52%, transparent 78%)',
      particleCount: 10,
      particleColors: ['#0EA5E9', '#38BDF8', '#7DD3FC'],
      hasSunburst: false,
      hasDualPedestalRings: false,
      hasShockwave: false,
      emergeClass: 'equest-emerge-rare',
      subtitleColor: 'text-sky-700',
    }
  }
  return {
    label: 'COMMON',
    crest: 'KOLEKSI EQUEST',
    badgeClass: 'bg-slate-200 text-slate-700 border border-slate-300',
    stageCardClass:
      'border-[#C5E4FA] bg-gradient-to-b from-[#F8FBFF] to-[#EAF5FD]/85 text-[#0A2540]',
    beamGradient:
      'radial-gradient(circle, rgba(148,163,184,0.34) 0%, rgba(186,230,253,0.2) 50%, transparent 75%)',
    particleCount: 4,
    particleColors: ['#93C5FD', '#CBD5E1'],
    hasSunburst: false,
    hasDualPedestalRings: false,
    hasShockwave: false,
    emergeClass: 'equest-emerge-common',
    subtitleColor: 'text-slate-600',
  }
})

// Partikel ringan deterministik untuk Tahap 1 (Persiapan)
const prepAmbientParticles = [
  { id: 1, left: '16%', top: '24%', size: 6, delay: '0s', dur: '2.8s' },
  { id: 2, left: '82%', top: '22%', size: 7, delay: '0.5s', dur: '3.1s' },
  { id: 3, left: '22%', top: '72%', size: 5, delay: '0.9s', dur: '2.6s' },
  { id: 4, left: '78%', top: '68%', size: 6, delay: '0.3s', dur: '3.2s' },
  { id: 5, left: '50%', top: '14%', size: 5, delay: '1.1s', dur: '2.9s' },
  { id: 6, left: '12%', top: '48%', size: 4, delay: '0.7s', dur: '2.7s' },
  { id: 7, left: '88%', top: '46%', size: 5, delay: '1.3s', dur: '3.0s' },
]

// Partikel burst & aura saat Tahap 3 & Tahap 4 sesuai jumlah partikel rarity
const revealParticles = computed(() => {
  const cfg = rarityConfig.value
  const count = cfg.particleCount
  const colors = cfg.particleColors
  const list = []
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2
    const radius = 30 + ((i * 17) % 16)
    const x = Math.round(50 + Math.cos(angle) * radius)
    const y = Math.round(50 + Math.sin(angle) * (radius * 0.78))
    const size = 5 + (i % 4) * 2
    list.push({
      id: i,
      left: `${Math.max(8, Math.min(92, x))}%`,
      top: `${Math.max(10, Math.min(88, y))}%`,
      size: `${size}px`,
      color: colors[i % colors.length],
      delay: `${((i % 7) * 0.11).toFixed(2)}s`,
      duration: `${(1.9 + (i % 5) * 0.28).toFixed(2)}s`,
    })
  }
  return list
})

function resetToPreparation() {
  clearAllTimers()
  pendingSkip.value = false
  revealZoom.value = 1.08
  stage.value = 'prep'
  playBoxPrepChime()
}

function scheduleShakeAudioTicks() {
  // Ketukan guncangan makin rapat & intens menjelang kotak terbuka
  const checkpoints = [0, 210, 390, 550, 690, 810, 915, 1005, 1085, 1155, 1215]
  checkpoints.forEach((ms, idx) => {
    const intensity = Math.min(1, 0.25 + (idx / checkpoints.length) * 0.75)
    const tid = setTimeout(() => {
      if (stage.value === 'shake') {
        playBoxShakeTick(intensity)
      }
    }, ms)
    shakeTickTimers.push(tid)
  })
}

function startStage2Shake() {
  clearAllTimers()
  stage.value = 'shake'
  shakeStartTime = performance.now()
  scheduleShakeAudioTicks()

  const stepShake = (now) => {
    if (stage.value !== 'shake') return
    const elapsed = now - shakeStartTime
    const progress = Math.min(1, elapsed / SHAKE_DURATION_MS)
    shakeProgress.value = progress

    // Frekuensi & amplitudo meningkat progresif, tetap aman di dalam layar (±26px maks)
    const intensity = 0.25 + Math.pow(progress, 1.35) * 0.75
    const frequency = 24 + progress * 34
    const wave = Math.sin((elapsed / 1000) * frequency)

    shakeOffsetX.value = Number((wave * 24 * intensity).toFixed(2))
    shakeTiltDeg.value = Number((wave * 7.5 * intensity).toFixed(2))
    shakeScale.value = Number((1 + progress * 0.055).toFixed(3))

    if (elapsed < SHAKE_DURATION_MS) {
      shakeRafId = requestAnimationFrame(stepShake)
    } else {
      shakeOffsetX.value = 0
      shakeTiltDeg.value = 0
      maybeAdvanceToStage3Open()
    }
  }

  shakeRafId = requestAnimationFrame(stepShake)
}

function maybeAdvanceToStage3Open() {
  if (props.errorMessage) {
    resetToPreparation()
    return
  }
  // Tunggu hingga respons undian otoritatif backend diterima sebelum membuka kotak
  if (!props.reward) {
    const waitTimer = setTimeout(() => {
      maybeAdvanceToStage3Open()
    }, 60)
    stageTimers.push(waitTimer)
    return
  }

  if (pendingSkip.value) {
    enterStage4Reveal()
    return
  }

  clearAllTimers()
  stage.value = 'open'
  playBoxOpenBurst()

  const openTimer = setTimeout(() => {
    enterStage4Reveal()
  }, OPEN_DURATION_MS)
  stageTimers.push(openTimer)
}

function enterStage4Reveal() {
  if (!props.reward) return
  clearAllTimers()
  pendingSkip.value = false
  stage.value = 'reveal'
  playRarityRevealSfx(effectiveRarity.value)
}

function handleClickOpenBox() {
  if (props.isRequesting || stage.value !== 'prep') return
  pendingSkip.value = false
  emit('start-open')
  startStage2Shake()
}

// Tombol Skip: langsung lompat ke Tahap 4 (Reveal) tanpa mengubah hasil undian backend
function handleSkipAnimation() {
  if (stage.value === 'reveal') return
  if (props.reward) {
    enterStage4Reveal()
  } else {
    pendingSkip.value = true
  }
}

function handleOpenAnotherBox() {
  if (props.ticketCount <= 0 || props.isRequesting) return
  resetToPreparation()
}

function handleCloseModal() {
  // Cegah penutupan tidak sengaja saat request transaksi tiket ke MySQL masih berjalan
  if (props.isRequesting) return
  clearAllTimers()
  emit('close')
}

watch(
  () => props.visible,
  (isVis) => {
    if (isVis) {
      isMuted.value = isBlindBoxMuted()
      resetToPreparation()
    } else {
      clearAllTimers()
    }
  }
)

watch(
  () => props.errorMessage,
  (err) => {
    if (err && stage.value !== 'prep') {
      clearAllTimers()
      stage.value = 'prep'
    }
  }
)

watch(
  () => props.reward,
  (rw) => {
    if (rw && pendingSkip.value && stage.value !== 'reveal') {
      enterStage4Reveal()
    }
  }
)

onUnmounted(() => {
  clearAllTimers()
})
</script>

<template>
  <div
    v-if="visible"
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-4 backdrop-blur-xs"
    @click="stage === 'prep' || stage === 'reveal' ? handleCloseModal() : null"
  >
    <div
      class="relative max-h-[94vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-[#C5E4FA] bg-white p-4 shadow-2xl sm:p-6 space-y-4"
      @click.stop
    >
      <!-- Top Bar: Indikator Tahap, Audio Mute Toggle, Skip & Close -->
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div class="flex items-center gap-2">
          <span
            class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold"
            style="background-color: var(--eq-surface-tint, #eaf5fd); color: var(--eq-primary, #2d6be4);"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-current"></span>
            <template v-if="stage === 'prep'">Tahap 1 • Persiapan Blind Box</template>
            <template v-else-if="stage === 'shake'">Tahap 2 • Membuka Segel Misteri...</template>
            <template v-else-if="stage === 'open'">Tahap 3 • Kejutan Terbuka!</template>
            <template v-else>Tahap 4 • Hadiah Koleksi EQuest</template>
          </span>
        </div>

        <div class="flex items-center gap-1.5">
          <!-- Tombol Skip Animasi (aktif pada Tahap 2 & Tahap 3, tidak mengubah hasil undian backend) -->
          <button
            v-if="stage === 'shake' || stage === 'open'"
            type="button"
            data-testid="blindbox-skip-btn"
            @click="handleSkipAnimation"
            class="inline-flex items-center gap-1 rounded-xl border border-[#BAE0FC] bg-[#F8FBFF] px-3 py-1.5 text-xs font-semibold text-[#2D6BE4] shadow-2xs transition hover:bg-[#EAF5FD] cursor-pointer"
          >
            Lewati ⏭
          </button>

          <!-- Tombol Mute / Unmute Audio -->
          <button
            type="button"
            data-testid="blindbox-mute-btn"
            :aria-label="isMuted ? 'Aktifkan suara Blind Box' : 'Bisukan suara Blind Box'"
            :title="isMuted ? 'Suara Dimatikan (Klik untuk aktifkan)' : 'Suara Aktif (Klik untuk bisukan)'"
            @click="toggleMute"
            class="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100 cursor-pointer"
          >
            <span>{{ isMuted ? '🔇' : '🔊' }}</span>
            <span class="hidden sm:inline">{{ isMuted ? 'Bisu' : 'Suara' }}</span>
          </button>

          <!-- Tombol Tutup -->
          <button
            v-if="stage === 'prep' || stage === 'reveal'"
            type="button"
            aria-label="Tutup modal Blind Box"
            @click="handleCloseModal"
            class="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 text-xs text-slate-500 transition hover:bg-slate-100 cursor-pointer"
          >
            ✕
          </button>
        </div>
      </div>

      <!-- Pesan Error (bila tiket habis atau koneksi terputus) -->
      <div
        v-if="errorMessage"
        class="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700"
      >
        {{ errorMessage }}
      </div>

      <!-- ===================================================================== -->
      <!-- TAHAP 1, 2, 3: CHAMBER KOTAK KADO (PERSIAPAN -> GUNCANGAN -> TERBUKA) -->
      <!-- ===================================================================== -->
      <div
        v-if="stage !== 'reveal'"
        class="relative flex min-h-[320px] flex-col items-center justify-center overflow-hidden rounded-2xl border border-[#C5E4FA] px-4 py-7 sm:min-h-[360px]"
        style="background: radial-gradient(circle at 50% 42%, #ffffff 0%, var(--eq-surface-tint, #eaf5fd) 72%, #dbeafe 100%);"
      >
        <!-- Partikel Ringan & Pencahayaan Studio di Sekitar Kotak -->
        <div class="pointer-events-none absolute inset-0 overflow-hidden">
          <span
            v-for="pt in prepAmbientParticles"
            :key="pt.id"
            class="equest-ambient-mote absolute rounded-full"
            :style="{
              left: pt.left,
              top: pt.top,
              width: `${pt.size}px`,
              height: `${pt.size}px`,
              backgroundColor: 'var(--eq-primary, #2d6be4)',
              animationDelay: pt.delay,
              animationDuration: pt.dur,
            }"
          ></span>
        </div>

        <!-- Efek Cahaya & Partikel Keluar dari Dalam Kotak saat Tahap 3 (Kotak Terbuka) -->
        <div
          v-if="stage === 'open'"
          class="pointer-events-none absolute inset-0 flex items-center justify-center"
        >
          <div
            class="equest-box-inner-beam h-64 w-64 rounded-full blur-xl sm:h-76 sm:w-76"
            :style="{ background: rarityConfig.beamGradient }"
          ></div>
          <span
            v-for="rp in revealParticles.slice(0, 14)"
            :key="`open-pt-${rp.id}`"
            class="equest-open-spark absolute rounded-full"
            :style="{
              left: rp.left,
              top: rp.top,
              width: rp.size,
              height: rp.size,
              backgroundColor: rp.color,
            }"
          ></span>
        </div>

        <!-- Panggung & Kotak Kado 2 Bagian (Tutup Kotak Terpisah dari Badan Kotak) -->
        <div
          data-testid="blindbox-animated-box"
          :data-stage="stage"
          class="relative z-10 flex flex-col items-center justify-center select-none will-change-transform"
          :style="
            stage === 'shake'
              ? {
                  transform: `translate3d(${shakeOffsetX}px, 0, 0) rotate(${shakeTiltDeg}deg) scale(${shakeScale})`,
                }
              : {}
          "
        >
          <!-- TUTUP KOTAK (LID) — Bergerak terpisah ke atas saat Tahap 3 -->
          <div
            data-testid="blindbox-lid"
            class="relative z-20 flex flex-col items-center transition-all duration-500 ease-out"
            :class="
              stage === 'open'
                ? '-translate-y-24 translate-x-5 rotate-12 scale-105 opacity-95'
                : stage === 'prep'
                  ? 'equest-box-idle-lid'
                  : ''
            "
          >
            <!-- Pita Simpul Atas (Ribbon Bow) -->
            <div class="relative -mb-1.5 flex items-end justify-center">
              <span
                class="h-6 w-9 -rotate-12 rounded-tl-2xl rounded-bl-xl border-2 border-amber-200 bg-gradient-to-br from-amber-300 via-amber-400 to-amber-500 shadow-xs"
              ></span>
              <span
                class="z-10 -mx-1.5 h-5 w-5 rounded-full border-2 border-amber-100 bg-gradient-to-b from-amber-300 to-amber-500 shadow-xs"
              ></span>
              <span
                class="h-6 w-9 rotate-12 rounded-tr-2xl rounded-br-xl border-2 border-amber-200 bg-gradient-to-bl from-amber-300 via-amber-400 to-amber-500 shadow-xs"
              ></span>
            </div>

            <!-- Badan Tutup Kotak -->
            <div
              class="relative flex h-10 w-44 items-center justify-center overflow-hidden rounded-xl border-2 border-white/60 shadow-md sm:h-11 sm:w-48"
              style="background: linear-gradient(135deg, var(--eq-banner-from, #2d6be4), var(--eq-banner-to, #60a5fa));"
            >
              <div class="pointer-events-none absolute inset-x-0 top-0 h-3 bg-white/25"></div>
              <div class="h-full w-7 bg-gradient-to-b from-amber-300 via-amber-400 to-amber-500 shadow-inner"></div>
            </div>
          </div>

          <!-- Sorot Cahaya Mulut Kotak (muncul di antara tutup & badan kotak saat Tahap 3) -->
          <div
            v-if="stage === 'open'"
            class="equest-mouth-glow pointer-events-none relative z-15 -my-3 h-10 w-36 rounded-full bg-white blur-md"
          ></div>

          <!-- BADAN KOTAK (BOX BODY) -->
          <div
            data-testid="blindbox-body"
            class="relative z-10 -mt-0.5 flex h-32 w-40 items-center justify-center overflow-hidden rounded-b-2xl rounded-t-md border-2 border-white/55 shadow-xl transition-transform duration-300 sm:h-36 sm:w-44"
            :class="stage === 'open' ? 'scale-105' : stage === 'prep' ? 'equest-box-idle-body' : ''"
            style="background: linear-gradient(160deg, var(--eq-primary, #2d6be4) 0%, var(--eq-banner-via, #3b82f6) 58%, #1e40af 100%);"
          >
            <!-- Kilau Material Kotak -->
            <div
              class="pointer-events-none absolute -left-8 -top-8 h-28 w-20 rotate-12 bg-white/18 blur-[1px]"
            ></div>
            <!-- Pita Horizontal & Vertikal -->
            <div
              class="absolute inset-x-0 h-6 bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 shadow-xs"
            ></div>
            <div
              class="relative h-full w-7 bg-gradient-to-b from-amber-300 via-amber-400 to-amber-500 shadow-xs"
            ></div>
            <!-- Emblem Bintang EQuest di Tengah Kotak -->
            <div
              class="absolute flex h-11 w-11 items-center justify-center rounded-2xl border-2 border-amber-100 bg-white/95 text-base font-bold shadow-md"
              style="color: var(--eq-primary, #2d6be4);"
            >
              ✦
            </div>
          </div>

          <!-- Bayangan Pedestal di Bawah Kotak -->
          <div
            class="mt-3 h-4 w-36 rounded-full bg-slate-900/15 blur-[3px] transition-all duration-300"
            :class="stage === 'shake' ? 'scale-x-110 opacity-80' : ''"
          ></div>
        </div>

        <!-- Teks Status & Tombol Buka pada Tahap 1 / Progress Guncangan pada Tahap 2 -->
        <div class="relative z-10 mt-5 w-full max-w-xs text-center space-y-3">
          <template v-if="stage === 'prep'">
            <div>
              <h3 class="text-base font-bold text-[#0A2540] sm:text-lg">
                Mystery Blind Box Siap Dibuka!
              </h3>
              <p class="mt-0.5 text-xs text-slate-600">
                Tiket tersedia: <span class="font-bold text-[#0A2540]">{{ ticketCount }} Tiket</span>
              </p>
            </div>

            <button
              type="button"
              data-testid="blindbox-confirm-open-btn"
              :disabled="ticketCount <= 0 || isRequesting"
              @click="handleClickOpenBox"
              class="w-full rounded-xl bg-[#2D6BE4] px-6 py-3 text-sm font-semibold text-white shadow-md transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
            >
              Buka Kotak Sekarang (1 Tiket)
            </button>
          </template>

          <template v-else-if="stage === 'shake'">
            <p class="text-sm font-semibold text-[#0A2540]">
              Mengguncang Mystery Box...
            </p>
            <div class="mx-auto h-2 w-48 overflow-hidden rounded-full bg-white/80 shadow-inner">
              <div
                class="h-full rounded-full transition-all duration-75"
                style="background-color: var(--eq-primary, #2d6be4);"
                :style="{ width: `${Math.round(shakeProgress * 100)}%` }"
              ></div>
            </div>
          </template>

          <template v-else-if="stage === 'open'">
            <p class="text-sm font-bold text-[#0A2540] animate-pulse">
              Segel Terbuka! Memunculkan Hadiah...
            </p>
          </template>
        </div>
      </div>

      <!-- ===================================================================== -->
      <!-- TAHAP 4: REVEAL FIGUR 3D GLB / HADIAH DENGAN EFEK KHUSUS PER RARITY   -->
      <!-- ===================================================================== -->
      <div
        v-else-if="stage === 'reveal' && reward"
        data-testid="blindbox-reveal-stage"
        :data-rarity="effectiveRarity"
        class="space-y-4"
      >
        <!-- Panggung Reveal Utama -->
        <div
          class="relative overflow-hidden rounded-2xl border p-4 sm:p-5"
          :class="rarityConfig.stageCardClass"
        >
          <!-- Gelombang Kejut (Shockwave Ring) untuk Epic, Legendary, Mythic -->
          <div
            v-if="rarityConfig.hasShockwave"
            class="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
          >
            <span
              class="equest-rarity-shockwave h-52 w-52 rounded-full border-2"
              :class="
                rarityKey === 'mythic'
                  ? 'border-fuchsia-400/75'
                  : rarityKey === 'legendary'
                    ? 'border-amber-400/80'
                    : 'border-purple-400/75'
              "
            ></span>
          </div>

          <!-- Sorot Sinar Berputar (Sunburst) untuk Legendary & Mythic -->
          <div
            v-if="rarityConfig.hasSunburst"
            class="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden opacity-45"
          >
            <div
              class="equest-rarity-sunburst h-[380px] w-[380px] rounded-full"
              :style="{
                background:
                  rarityKey === 'mythic'
                    ? 'conic-gradient(from 0deg, transparent 0deg, rgba(244,63,94,0.34) 20deg, transparent 40deg, rgba(192,38,211,0.34) 80deg, transparent 100deg, rgba(251,191,36,0.28) 140deg, transparent 160deg, rgba(244,63,94,0.34) 200deg, transparent 220deg, rgba(192,38,211,0.34) 260deg, transparent 280deg, rgba(251,191,36,0.28) 320deg, transparent 360deg)'
                    : 'conic-gradient(from 0deg, transparent 0deg, rgba(251,191,36,0.35) 24deg, transparent 48deg, rgba(245,158,11,0.3) 96deg, transparent 120deg, rgba(251,191,36,0.35) 168deg, transparent 192deg, rgba(245,158,11,0.3) 240deg, transparent 264deg, rgba(251,191,36,0.35) 312deg, transparent 360deg)',
              }"
            ></div>
          </div>

          <!-- Partikel Sesuai Rarity (Tidak Menutupi Model) -->
          <div class="pointer-events-none absolute inset-0 overflow-hidden">
            <span
              v-for="pt in revealParticles"
              :key="`rev-pt-${pt.id}`"
              class="equest-reveal-particle absolute rounded-full"
              :style="{
                left: pt.left,
                top: pt.top,
                width: pt.size,
                height: pt.size,
                backgroundColor: pt.color,
                animationDelay: pt.delay,
                animationDuration: pt.duration,
              }"
            ></span>
          </div>

          <!-- Header Identitas Rarity & Nama Hadiah -->
          <div class="relative z-10 flex flex-col items-center text-center space-y-1.5">
            <span
              class="inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-[11px] font-bold tracking-wider uppercase"
              :class="rarityConfig.badgeClass"
            >
              {{ effectiveRarity }}
            </span>

            <p
              v-if="rarityKey === 'mythic' || rarityKey === 'legendary' || rarityKey === 'epic'"
              class="text-[10px] font-bold tracking-widest uppercase"
              :class="rarityConfig.subtitleColor"
            >
              {{ rarityConfig.crest }}
            </p>

            <h3
              class="text-lg font-bold sm:text-xl"
              :class="rarityKey === 'mythic' ? 'text-white' : 'text-[#0A2540]'"
            >
              {{ wonFigureObj ? wonFigureObj.name : reward.name }}
            </h3>

            <p
              class="text-xs font-medium"
              :class="rarityKey === 'mythic' ? 'text-rose-100/90' : 'text-slate-600'"
            >
              <template v-if="wonFigureObj">
                {{ wonFigureObj.category }} • {{ wonFigureObj.series }}
              </template>
              <template v-else>
                {{ reward.desc }}
              </template>
            </p>
          </div>

          <!-- Area Munculnya Figur 3D GLB dari Dalam Kotak -->
          <div
            class="relative z-10 mt-3 flex flex-col items-center justify-center"
            :class="rarityConfig.emergeClass"
          >
            <!-- Jika Hadiah berupa Figur 3D: Render dengan FigureGlbViewer.vue yang Sudah Ada -->
            <div
              v-if="wonFigureObj"
              class="relative h-[250px] w-full overflow-hidden rounded-2xl border sm:h-[300px]"
              :class="
                rarityKey === 'mythic'
                  ? 'border-rose-300/50 bg-white/95 shadow-xl'
                  : 'border-white/80 bg-white/85 shadow-inner'
              "
            >
              <!-- Ring Pedestal Khusus Mythic -->
              <div
                v-if="rarityConfig.hasDualPedestalRings"
                class="pointer-events-none absolute inset-x-0 bottom-3 z-0 flex items-center justify-center"
              >
                <span
                  class="h-8 w-44 rounded-full border-2 border-dashed border-fuchsia-400/55 animate-pulse"
                ></span>
              </div>

              <FigureGlbViewer
                v-model:zoom-level="revealZoom"
                :model-url="wonFigureObj.modelUrl"
                :figure-name="wonFigureObj.name"
                :rarity="wonFigureObj.rarity"
                :preferred-clip="wonFigureObj.defaultClip"
                :fallback-image="FIGURE_IMAGES_MAP[wonFigureObj.id]"
                :auto-rotate="true"
              />
            </div>

            <!-- Jika Hadiah Non-Figur (XP / Tiket / Badge / Tema Spesial) -->
            <div
              v-else
              class="my-4 flex h-32 w-32 items-center justify-center rounded-3xl border-2 border-white/80 bg-white/90 text-5xl shadow-lg"
            >
              {{ reward.icon || '🎁' }}
            </div>
          </div>

          <!-- Deskripsi Singkat Figur -->
          <p
            v-if="wonFigureObj"
            class="relative z-10 mt-3 text-center text-xs"
            :class="rarityKey === 'mythic' ? 'text-purple-100/85' : 'text-slate-600'"
          >
            {{ wonFigureObj.desc }}
          </p>
        </div>

        <!-- Tombol Aksi Setelah Reveal -->
        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            v-if="wonFigureObj"
            type="button"
            @click="emit('inspect-3d', wonFigureObj.id)"
            class="w-full rounded-xl border border-[#BAE0FC] bg-[#F8FBFF] px-4 py-2.5 text-xs font-semibold text-[#2D6BE4] transition hover:bg-[#EAF5FD] cursor-pointer"
          >
            Buka Detail Penuh 360°
          </button>

          <button
            v-else-if="reward.type === 'theme' && reward.themeId"
            type="button"
            @click="emit('activate-theme', reward.themeId)"
            class="w-full rounded-xl bg-purple-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-purple-700 cursor-pointer"
          >
            Pakai Tema Sekarang
          </button>

          <button
            v-if="ticketCount > 0"
            type="button"
            @click="handleOpenAnotherBox"
            class="w-full rounded-xl border border-[#BAE0FC] bg-white px-4 py-2.5 text-xs font-semibold text-[#0A2540] transition hover:border-[#2D6BE4] hover:text-[#2D6BE4] cursor-pointer"
          >
            Buka Lagi (Sisa {{ ticketCount }} Tiket)
          </button>

          <button
            type="button"
            data-testid="blindbox-collect-close-btn"
            @click="handleCloseModal"
            class="w-full rounded-xl bg-[#2D6BE4] px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700 sm:col-span-2 cursor-pointer"
          >
            Simpan ke Koleksi &amp; Selesai
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
@keyframes equestAmbientMoteFloat {
  0%,
  100% {
    transform: translateY(0) scale(0.9);
    opacity: 0.25;
  }
  50% {
    transform: translateY(-10px) scale(1.2);
    opacity: 0.65;
  }
}

.equest-ambient-mote {
  animation-name: equestAmbientMoteFloat;
  animation-timing-function: ease-in-out;
  animation-iteration-count: infinite;
}

@keyframes equestIdleBoxBreath {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-4px);
  }
}

.equest-box-idle-lid {
  animation: equestIdleBoxBreath 2.6s ease-in-out infinite;
}

.equest-box-idle-body {
  animation: equestIdleBoxBreath 2.6s ease-in-out infinite;
}

@keyframes equestInnerBeamExpand {
  0% {
    transform: scale(0.25);
    opacity: 0.15;
  }
  65% {
    transform: scale(1.18);
    opacity: 0.95;
  }
  100% {
    transform: scale(1.35);
    opacity: 0.8;
  }
}

.equest-box-inner-beam {
  animation: equestInnerBeamExpand 0.72s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

@keyframes equestOpenSparkBurst {
  0% {
    transform: translateY(25px) scale(0.3);
    opacity: 0;
  }
  45% {
    opacity: 1;
  }
  100% {
    transform: translateY(-28px) scale(1.15);
    opacity: 0;
  }
}

.equest-open-spark {
  animation: equestOpenSparkBurst 0.7s ease-out forwards;
}

/* Transisi muncul dari dalam kotak (Tahap 4) yang dibedakan tiap rarity */
@keyframes equestEmergeFromBoxSoft {
  0% {
    transform: translateY(48px) scale(0.58);
    opacity: 0;
  }
  100% {
    transform: translateY(0) scale(1);
    opacity: 1;
  }
}

@keyframes equestEmergeFromBoxDramatic {
  0% {
    transform: translateY(72px) scale(0.38);
    opacity: 0;
  }
  68% {
    transform: translateY(-6px) scale(1.035);
    opacity: 1;
  }
  100% {
    transform: translateY(0) scale(1);
    opacity: 1;
  }
}

.equest-emerge-common {
  animation: equestEmergeFromBoxSoft 0.42s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

.equest-emerge-rare {
  animation: equestEmergeFromBoxSoft 0.52s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

.equest-emerge-epic {
  animation: equestEmergeFromBoxDramatic 0.62s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

.equest-emerge-legendary {
  animation: equestEmergeFromBoxDramatic 0.72s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

.equest-emerge-mythic {
  animation: equestEmergeFromBoxDramatic 0.82s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

@keyframes equestShockwaveExpand {
  0% {
    transform: scale(0.3);
    opacity: 0.95;
  }
  100% {
    transform: scale(2.15);
    opacity: 0;
  }
}

.equest-rarity-shockwave {
  animation: equestShockwaveExpand 0.95s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

@keyframes equestSunburstRotate {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.equest-rarity-sunburst {
  animation: equestSunburstRotate 22s linear infinite;
}

@keyframes equestRevealParticleFloat {
  0%,
  100% {
    transform: translateY(0) scale(0.85);
    opacity: 0.35;
  }
  50% {
    transform: translateY(-12px) scale(1.2);
    opacity: 0.9;
  }
}

.equest-reveal-particle {
  animation-name: equestRevealParticleFloat;
  animation-timing-function: ease-in-out;
  animation-iteration-count: infinite;
}
</style>
