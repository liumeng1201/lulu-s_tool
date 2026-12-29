<script setup lang="ts">
defineProps<{ current: 'home' | 'history' }>()
const emit = defineEmits<{ (e: 'navigate', tab: 'home' | 'history'): void }>()
</script>

<template>
  <nav class="nav" aria-label="主导航">
    <button
      type="button"
      class="nav-item"
      :class="{ on: current === 'home' }"
      :aria-current="current === 'home' ? 'page' : undefined"
      @click="emit('navigate', 'home')"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="13" r="8" fill="none" stroke="currentColor" stroke-width="2.2" />
        <path d="M12 13V9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
        <path d="M9 3.5h6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
        <path d="M12 3.5v1.6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
      </svg>
      <span>计时</span>
    </button>
    <button
      type="button"
      class="nav-item"
      :class="{ on: current === 'history' }"
      :aria-current="current === 'history' ? 'page' : undefined"
      @click="emit('navigate', 'history')"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="4.5" width="16" height="16" rx="4" fill="none" stroke="currentColor" stroke-width="2.2" />
        <path d="M8 9.5h8M8 13h8M8 16.5h5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
      </svg>
      <span>历史</span>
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
  grid-template-columns: 1fr 1fr;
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
  gap: 3px;
  height: 60px;
  border-radius: 22px;
  color: var(--ink-soft);
  font-size: 12.5px;
  font-weight: 700;
  background: #fff;
  box-shadow: 0 4px 0 #f0e2d8, 0 6px 16px rgba(176, 118, 88, 0.08);
  transition: transform 0.1s ease, color 0.15s ease, background-color 0.15s ease;
}

.nav-item svg {
  width: 26px;
  height: 26px;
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
