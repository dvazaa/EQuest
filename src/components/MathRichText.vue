<script setup>
import { computed } from 'vue'
import { renderRichMathText } from '../utils/mathRenderer.js'

const props = defineProps({
  content: {
    type: [String, Number],
    default: '',
  },
  inline: {
    type: Boolean,
    default: false,
  },
  tag: {
    type: String,
    default: '',
  },
})

const wrapperTag = computed(() => {
  if (props.tag) return props.tag
  return props.inline ? 'span' : 'div'
})

const renderedHtml = computed(() => {
  return renderRichMathText(props.content ?? '', { inline: props.inline })
})
</script>

<template>
  <component
    :is="wrapperTag"
    :class="inline ? 'eq-rich-inline' : 'eq-rich-content'"
    v-html="renderedHtml"
  />
</template>
