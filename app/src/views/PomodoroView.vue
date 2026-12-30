<script setup lang="ts">
import { ref } from 'vue'
import HomeView from './HomeView.vue'
import HistoryView from './HistoryView.vue'

const scroller = ref<HTMLElement | null>(null)

function scrollToTimer(): void {
  scroller.value?.scrollTo({ top: 0, behavior: 'smooth' })
}
</script>

<template>
  <div ref="scroller" class="pomo-scroll">
    <div class="pomo-tool-head">
      <h2>🍅 番茄钟</h2>
      <span>快速计时 · 历史记录</span>
    </div>
    <HomeView />
    <div class="pomo-divider" role="separator" aria-label="历史记录分隔线"></div>
    <HistoryView @go-home="scrollToTimer" />
  </div>
</template>

<style scoped>
.pomo-scroll {
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  width: 100%;
  max-width: 520px;
  margin: 0 auto;
  padding: 2px 18px calc(18px + env(safe-area-inset-bottom, 0px));
}

@media (min-width: 700px) {
  .pomo-scroll {
    max-width: 600px;
    padding-left: 28px;
    padding-right: 28px;
  }
}

.pomo-tool-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 4px 4px 8px;
}

.pomo-tool-head h2 {
  font-size: 22px;
  font-weight: 800;
  color: var(--ink);
  letter-spacing: 0.5px;
}

.pomo-tool-head span {
  font-size: 12px;
  color: var(--ink-faint);
}

/* 嵌入合并页后，计时区与历史区不再是各自独立的整页滚动容器，统一在 .pomo-scroll 单容器内滚动 */
.pomo-scroll > .home,
.pomo-scroll > .history {
  height: auto;
  min-height: 0;
  max-width: none;
  padding-left: 0;
  padding-right: 0;
  overflow: visible;
  justify-content: flex-start;
}

.pomo-scroll > .home {
  gap: 12px;
  padding-bottom: 4px;
}

.pomo-divider {
  height: 1.5px;
  border-radius: 2px;
  background: var(--line);
  margin: 14px 4px 8px;
}

.pomo-scroll > .history {
  padding-top: 0;
  padding-bottom: 0;
}
</style>
