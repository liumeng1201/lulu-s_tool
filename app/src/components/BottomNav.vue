<script setup lang="ts">
import type { ToolMeta } from '../lib/tools'

defineProps<{ items: ToolMeta[]; current: string }>()
const emit = defineEmits<{ (e: 'navigate', id: string): void }>()
</script>

<template>
  <nav class="nav" aria-label="学习工具切换">
    <button
      v-for="t in items"
      :key="t.id"
      type="button"
      class="nav-item"
      :class="{ on: current === t.id }"
      :aria-current="current === t.id ? 'page' : undefined"
      @click="emit('navigate', t.id)"
    >
      <span class="nav-ico" aria-hidden="true">{{ t.icon }}</span>
      <span>{{ t.name }}</span>
    </button>
  </nav>
</template>

<style scoped>
.nav {
  position: fixed;
  left: 50%;
  bottom: 0;
  transform: translateX(-50%);
  z-index: 40;
  width: min(100%, 520px);
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 10px;
  padding: 10px 22px calc(10px + env(safe-area-inset-bottom, 0px));
  background: linear-gradient(to top, rgba(255, 247, 239, 0.98) 60%, rgba(255, 247, 239, 0));
}

@media (min-width: 700px) {
  .nav {
    width: 600px;
  }
}

.nav-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  height: 60px;
  border-radius: 22px;
  color: var(--ink-soft);
  font-size: 12.5px;
  font-weight: 700;
  background: #fff;
  box-shadow: 0 4px 0 #f0e2d8, 0 6px 16px rgba(176, 118, 88, 0.08);
  transition: transform 0.1s ease, color 0.15s ease, background-color 0.15s ease;
}

.nav-ico {
  font-size: 22px;
  line-height: 1.2;
}

.nav-item:active {
  transform: translateY(3px);
}

.nav-item.on {
  color: #fff;
  background: var(--tomato);
  box-shadow: 0 4px 0 var(--tomato-dark), 0 8px 18px rgba(223, 84, 71, 0.28);
}
</style>
