<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    /** 剩余比例 0..1（1 = 满，0 = 结束） */
    remain: number
    stroke?: number
  }>(),
  { stroke: 16 }
)

const R = 104
const C = 2 * Math.PI * R
const dashOffset = computed(() => C * (1 - Math.min(1, Math.max(0, props.remain))))
</script>

<template>
  <svg class="ring" viewBox="0 0 240 240" aria-hidden="true">
    <circle cx="120" cy="120" :r="R" fill="none" stroke="#FFE1DA" :stroke-width="stroke" />
    <circle
      class="ring-fg"
      cx="120"
      cy="120"
      :r="R"
      fill="none"
      stroke="#FF6F61"
      :stroke-width="stroke"
      stroke-linecap="round"
      :stroke-dasharray="C"
      :stroke-dashoffset="dashOffset"
      transform="rotate(-90 120 120)"
    />
    <slot />
  </svg>
</template>

<style scoped>
.ring {
  display: block;
  width: 100%;
  height: auto;
}

.ring-fg {
  transition: stroke-dashoffset 0.35s linear, stroke 0.3s ease;
}
</style>
