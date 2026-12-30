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
  gap: 8px;
  padding: 6px 18px calc(6px + env(safe-area-inset-bottom, 0px));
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
  gap: 0;
  height: 46px;
  border-radius: 16px;
  color: var(--ink-soft);
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1.2;
  background: #fff;
  box-shadow: 0 3px 0 #f0e2d8, 0 4px 12px rgba(176, 118, 88, 0.08);
  transition: transform 0.1s ease, color 0.15s ease, background-color 0.15s ease;
}

.nav-ico {
  font-size: 17px;
  line-height: 1.15;
}

.nav-item:active {
  transform: translateY(2px);
}

/* 选中态用柔和浅番茄底 + 深色文字 + 细描边，清晰但不抢内容注意力 */
.nav-item.on {
  color: #b23a2e;
  background: var(--tomato-soft);
  box-shadow:
    0 0 0 1.5px rgba(223, 84, 71, 0.28) inset,
    0 2px 0 #f3c4bb;
}
</style>
