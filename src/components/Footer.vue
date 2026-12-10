<script setup>
import { RouterLink } from 'vue-router'
</script>

<template>
  <footer class="relative z-20 w-full border-t border-[#C5E4FA]/80 bg-[#D8EDFB]/92 px-4 py-5 backdrop-blur-md transition-colors duration-300 sm:px-8">
    <div class="mx-auto flex max-w-[1360px] flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div class="space-y-1">
        <div class="flex flex-wrap items-center gap-2.5">
          <RouterLink
            to="/"
            class="select-none text-base font-semibold tracking-tight text-[#0A2540] transition hover:text-[#2D6BE4] sm:text-lg"
          >
            EQuest
          </RouterLink>
          <span class="rounded-full border border-[#C5E4FA] bg-[#EAF5FD] px-2.5 py-0.5 text-[11px] font-medium text-[#2D6BE4]">
            AI Task-Solving Companion
          </span>
        </div>
        <p class="max-w-lg text-xs leading-relaxed text-slate-600">
          Pendamping belajar berbasis AI untuk memahami langkah penyelesaian soal, melatih konsistensi harian, dan mengumpulkan koleksi hadiah.
        </p>
      </div>

      <div class="flex flex-col items-start gap-2 sm:items-end">
        <nav aria-label="Navigasi Footer" class="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-medium text-slate-600">
          <RouterLink to="/" class="transition hover:text-[#2D6BE4]">Beranda</RouterLink>
          <RouterLink to="/tasks" class="transition hover:text-[#2D6BE4]">Tugas Saya</RouterLink>
          <RouterLink to="/upload" class="transition hover:text-[#2D6BE4]">Upload Soal</RouterLink>
          <RouterLink to="/blind-box" class="transition hover:text-[#2D6BE4]">Blind Box</RouterLink>
          <RouterLink to="/progress" class="transition hover:text-[#2D6BE4]">Progress</RouterLink>
          <RouterLink to="/premium" class="transition hover:text-[#2D6BE4]">Premium</RouterLink>
        </nav>
        <p class="text-[11px] text-slate-500">
          &copy; {{ new Date().getFullYear() }} EQuest. Hak cipta dilindungi.
        </p>
      </div>
    </div>
  </footer>
</template>
