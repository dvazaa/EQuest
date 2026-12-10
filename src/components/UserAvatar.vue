<script setup>
import { computed } from 'vue'
import { resolveAvatar } from '../utils/avatarCatalog'

const props = defineProps({
  avatar: {
    type: String,
    default: '',
  },
  alt: {
    type: String,
    default: '',
  },
})

const avatarItem = computed(() => resolveAvatar(props.avatar))
</script>

<template>
  <span
    class="inline-flex h-full w-full items-center justify-center overflow-hidden select-none"
    :style="{
      background: `linear-gradient(135deg, ${avatarItem.bgFrom}, ${avatarItem.bgTo})`,
    }"
  >
    <svg
      viewBox="0 0 80 80"
      class="h-full w-full"
      role="img"
      :aria-label="alt || avatarItem.name"
      v-html="avatarItem.svg"
    ></svg>
  </span>
</template>
