<script setup>
import { ref, computed } from 'vue'
import {
  checkEmailResetBackend,
  resetPasswordBackend,
  getCleanGoogleClientId,
  requestGoogleVerificationToken,
} from '../utils/equestState'

const props = defineProps({
  isOpen: {
    type: Boolean,
    default: false,
  },
  initialEmail: {
    type: String,
    default: '',
  },
})

const emit = defineEmits(['close', 'success'])

const step = ref(1) // 1: enter email, 2: verify ownership & enter new password, 3: success
const email = ref(props.initialEmail)
const currentPassword = ref('')
const googleAccessToken = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const errorMessage = ref('')
const successMessage = ref('')
const isProcessing = ref(false)
const isVerifyingGoogle = ref(false)

const hasGoogleClientId = computed(() => Boolean(getCleanGoogleClientId()))

async function checkEmail() {
  errorMessage.value = ''
  const trimmed = email.value.trim().toLowerCase()
  if (!trimmed) {
    errorMessage.value = 'Silakan masukkan email Anda.'
    return
  }

  isProcessing.value = true
  try {
    const res = await checkEmailResetBackend(trimmed)
    if (res?.networkError) {
      errorMessage.value = res.message
      return
    }
    if (!res?.exists) {
      errorMessage.value =
        'Email ini belum terdaftar. Pastikan email sudah benar atau daftar akun baru.'
      return
    }
    if (res.provider === 'google' && !res.hasPassword) {
      errorMessage.value =
        'Akun ini menggunakan login Google. Silakan masuk langsung melalui tombol "Masuk dengan Google".'
      return
    }

    currentPassword.value = ''
    googleAccessToken.value = ''
    step.value = 2
  } finally {
    isProcessing.value = false
  }
}

function handleGoogleVerifyOwnership() {
  errorMessage.value = ''
  isVerifyingGoogle.value = true
  requestGoogleVerificationToken({
    onSuccess: (accessToken) => {
      googleAccessToken.value = accessToken
      isVerifyingGoogle.value = false
    },
    onCancel: () => {
      isVerifyingGoogle.value = false
    },
    onError: (err) => {
      isVerifyingGoogle.value = false
      errorMessage.value = err?.message || 'Gagal membuka verifikasi Google.'
    },
  })
}

async function handleResetPassword() {
  errorMessage.value = ''

  if (!currentPassword.value && !googleAccessToken.value) {
    errorMessage.value =
      'Wajib verifikasi kepemilikan akun terlebih dahulu (masukkan kata sandi saat ini atau verifikasi via Google).'
    return
  }

  if (newPassword.value.length < 8) {
    errorMessage.value = 'Kata sandi baru minimal 8 karakter.'
    return
  }

  if (newPassword.value !== confirmPassword.value) {
    errorMessage.value = 'Konfirmasi kata sandi tidak cocok.'
    return
  }

  isProcessing.value = true
  try {
    const res = await resetPasswordBackend(email.value, newPassword.value, {
      currentPassword: currentPassword.value,
      googleAccessToken: googleAccessToken.value,
    })
    if (!res.success) {
      errorMessage.value = res.message
      return
    }

    step.value = 3
    successMessage.value = 'Kata sandi berhasil diubah! Silakan login kembali.'
  } finally {
    isProcessing.value = false
  }
}

function handleDone() {
  emit('success', { email: email.value, password: newPassword.value })
  handleClose()
}

function goBackToStep1() {
  step.value = 1
  currentPassword.value = ''
  googleAccessToken.value = ''
  errorMessage.value = ''
}

function handleClose() {
  step.value = 1
  currentPassword.value = ''
  googleAccessToken.value = ''
  newPassword.value = ''
  confirmPassword.value = ''
  errorMessage.value = ''
  successMessage.value = ''
  emit('close')
}
</script>

<template>
  <div
    v-if="isOpen"
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
  >
    <div
      class="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl bg-white p-5 font-sans shadow-2xl transition-all sm:p-8"
      @click.stop
    >
      <!-- Header -->
      <div class="flex items-center justify-between border-b border-gray-100 pb-4">
        <div class="flex items-center gap-2.5">
          <span class="text-2xl">🔐</span>
          <h2 class="text-xl font-bold text-gray-900">Reset Kata Sandi</h2>
        </div>
        <button
          type="button"
          @click="handleClose"
          class="rounded-full p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
        >
          ✕
        </button>
      </div>

      <!-- Step 1: Input Email -->
      <div v-if="step === 1" class="mt-5">
        <p class="text-sm leading-relaxed text-gray-600">
          Masukkan alamat email akun EQuest kamu. Kami akan memeriksa akunmu untuk mereset kata sandi.
        </p>

        <form @submit.prevent="checkEmail" class="mt-5 space-y-4">
          <div>
            <label class="text-xs font-bold text-gray-700">Email Terdaftar</label>
            <input
              v-model="email"
              type="email"
              required
              placeholder="nama@email.com"
              class="mt-1 w-full rounded-xl border border-gray-300 px-4 py-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </div>

          <p v-if="errorMessage" class="text-xs font-semibold text-red-600">
            {{ errorMessage }}
          </p>

          <div class="flex gap-3 pt-2">
            <button
              type="button"
              @click="handleClose"
              class="flex-1 rounded-xl border border-gray-200 py-3 text-sm font-bold text-gray-600 hover:bg-gray-50"
            >
              Batal
            </button>
            <button
              type="submit"
              class="flex-1 rounded-xl bg-blue-600 py-3 text-sm font-bold text-white transition hover:bg-blue-700"
            >
              Cari Akun
            </button>
          </div>
        </form>
      </div>

      <!-- Step 2: Verify Ownership & Input New Password -->
      <div v-else-if="step === 2" class="mt-5">
        <div class="rounded-xl bg-sky-50 p-3 text-xs leading-relaxed text-blue-900">
          <p>Akun ditemukan untuk: <strong>{{ email }}</strong></p>
          <p class="mt-1 text-[11px] text-blue-800/80">
            Karena layanan OTP email belum diaktifkan, konfirmasikan kepemilikan akun menggunakan kata sandi saat ini atau verifikasi akun Google milikmu.
          </p>
        </div>

        <form @submit.prevent="handleResetPassword" class="mt-4 space-y-3.5">
          <div>
            <label class="text-xs font-bold text-gray-700">Verifikasi Kata Sandi Saat Ini</label>
            <input
              v-model="currentPassword"
              type="password"
              :disabled="Boolean(googleAccessToken)"
              placeholder="Masukkan kata sandi lama akunmu"
              class="mt-1 w-full rounded-xl border border-gray-300 px-4 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-gray-50 disabled:text-gray-400"
            />
          </div>

          <div v-if="hasGoogleClientId" class="space-y-2">
            <div class="relative flex items-center justify-center">
              <div class="w-full border-t border-gray-200"></div>
              <span class="bg-white px-2.5 text-[11px] font-semibold text-gray-400">atau</span>
              <div class="w-full border-t border-gray-200"></div>
            </div>

            <div
              v-if="googleAccessToken"
              class="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800"
            >
              <span>✓ Kepemilikan email terverifikasi via Google</span>
              <button
                type="button"
                @click="googleAccessToken = ''"
                class="text-[11px] font-bold text-emerald-700 underline cursor-pointer"
              >
                Ulangi
              </button>
            </div>
            <button
              v-else
              type="button"
              :disabled="isVerifyingGoogle"
              @click="handleGoogleVerifyOwnership"
              class="flex w-full items-center justify-center gap-2 rounded-xl border border-blue-200 bg-white py-2.5 text-xs font-bold text-blue-900 transition hover:bg-sky-50/70 disabled:opacity-50 cursor-pointer"
            >
              <span>
                {{ isVerifyingGoogle ? 'Memverifikasi via Google...' : 'Verifikasi Kepemilikan Email dengan Google' }}
              </span>
            </button>
          </div>

          <div>
            <label class="text-xs font-bold text-gray-700">Kata Sandi Baru</label>
            <input
              v-model="newPassword"
              type="password"
              required
              minlength="8"
              placeholder="Minimal 8 karakter"
              class="mt-1 w-full rounded-xl border border-gray-300 px-4 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </div>

          <div>
            <label class="text-xs font-bold text-gray-700">Konfirmasi Kata Sandi Baru</label>
            <input
              v-model="confirmPassword"
              type="password"
              required
              minlength="8"
              placeholder="Ketik ulang kata sandi baru"
              class="mt-1 w-full rounded-xl border border-gray-300 px-4 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </div>

          <p v-if="errorMessage" class="text-xs font-semibold text-red-600">
            {{ errorMessage }}
          </p>

          <div class="flex gap-3 pt-2">
            <button
              type="button"
              @click="goBackToStep1"
              class="flex-1 rounded-xl border border-gray-200 py-3 text-sm font-bold text-gray-600 hover:bg-gray-50 cursor-pointer"
            >
              Kembali
            </button>
            <button
              type="submit"
              :disabled="isProcessing"
              class="flex-1 rounded-xl bg-blue-600 py-3 text-sm font-bold text-white transition hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
            >
              {{ isProcessing ? 'Memproses...' : 'Simpan Sandi Baru' }}
            </button>
          </div>
        </form>
      </div>

      <!-- Step 3: Success -->
      <div v-else class="mt-6 text-center">
        <div class="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-green-100 text-3xl">
          ✅
        </div>
        <h3 class="mt-4 text-lg font-bold text-gray-900">Kata Sandi Diperbarui!</h3>
        <p class="mt-2 text-sm text-gray-600">
          Kata sandi baru kamu telah disimpan. Sekarang kamu bisa masuk dengan kata sandi yang baru.
        </p>

        <button
          type="button"
          @click="handleDone"
          class="mt-6 w-full rounded-xl bg-blue-600 py-3 text-sm font-bold text-white transition hover:bg-blue-700"
        >
          Masuk Sekarang
        </button>
      </div>
    </div>
  </div>
</template>
