<script setup>
import { onMounted, onUnmounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import ThemeDecorations from './components/ThemeDecorations.vue'
import Footer from './components/Footer.vue'
import { PROTECTED_ROUTES } from './router'
import { verifyCurrentSession } from './utils/equestState'

const router = useRouter()
const route = useRoute()

function handleAuthExpired(e) {
  const reason = e?.detail || 'expired'
  if (PROTECTED_ROUTES.includes(route.path)) {
    router.push(`/login?reason=${reason}`)
  }
}

onMounted(async () => {
  window.addEventListener('equest-auth-expired', handleAuthExpired)
  const sessionCheck = await verifyCurrentSession()
  if (!sessionCheck.authenticated && (sessionCheck.reason === 'expired' || sessionCheck.reason === 'legacy_session')) {
    if (PROTECTED_ROUTES.includes(route.path)) {
      router.push(`/login?reason=${sessionCheck.reason}`)
    }
  }
})

onUnmounted(() => {
  window.removeEventListener('equest-auth-expired', handleAuthExpired)
})
</script>

<template>
  <ThemeDecorations />
  <div class="equest-app-shell flex min-h-screen flex-col font-sans antialiased">
    <div class="equest-page-body flex flex-1 flex-col">
      <RouterView />
    </div>
    <Footer />
  </div>
</template>
