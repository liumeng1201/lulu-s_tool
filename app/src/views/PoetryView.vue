<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { loadHome, markedCountOf, poetryState, STAGES, stageTotals } from '../lib/poetry'

const emit = defineEmits<{ (e: 'open-stage', stage: string): void }>()

onMounted(() => void loadHome())

const overall = computed(() => {
  let total = 0
  let marked = 0
  for (const s of stageTotals.value) total += s.total
  for (const st of STAGES) marked += markedCountOf(st)
  return { total, marked, pct: total > 0 ? Math.round((marked / total) * 100) : 0 }
})

function pctOf(stage: string, total: number): number {
  return total > 0 ? Math.min(100, Math.round((markedCountOf(stage) / total) * 100)) : 0
}

const stateText = computed(() => {
  if (poetryState.value === 'loading') return '正在加载古诗文…'
  if (poetryState.value === 'offline') return '现在没联网，先看看缓存的进度吧'
  if (poetryState.value === 'auth') return '需要访问密钥才能读取古诗文库'
  return '加载出了点问题，稍后再试试'
})

function retry(): void {
  void loadHome(true)
}
</script>

<template>
  <section class="page poetry">
    <div class="p-head">
      <h2>📜 古诗文</h2>
      <span class="p-sub">课标必背 · 背诵进度</span>
    </div>

    <div v-if="overall.total > 0" class="p-overall card">
      <span class="p-overall-label">全部进度</span>
      <span class="p-overall-main"><b class="num">{{ overall.marked }}</b> / {{ overall.total }} 篇</span>
      <span class="p-overall-pct">{{ overall.pct }}%</span>
    </div>

    <!-- 学段列表：名称 + 篇数/已背 + 底部进度条 -->
    <div v-if="poetryState === 'idle' && stageTotals.length" class="stage-list">
      <button
        v-for="s in stageTotals"
        :key="s.stage"
        type="button"
        class="stage-item card"
        :aria-label="`进入${s.stage}古诗文列表，共 ${s.total} 篇，已背 ${markedCountOf(s.stage)} 篇`"
        @click="emit('open-stage', s.stage)"
      >
        <span class="s-row">
          <span class="s-name">{{ s.stage }}</span>
          <span class="s-count"><b class="num">{{ markedCountOf(s.stage) }}</b> / {{ s.total }} 篇</span>
        </span>
        <span class="s-bar" aria-hidden="true">
          <i class="s-bar-fill" :style="{ width: pctOf(s.stage, s.total) + '%' }"></i>
        </span>
      </button>
    </div>

    <!-- 加载 / 错误 / 离线 / 鉴权状态 -->
    <div v-if="poetryState !== 'idle' || !stageTotals.length" class="p-state card">
      <p class="p-state-txt">{{ stateText }}</p>
      <button
        v-if="poetryState === 'error' || poetryState === 'offline'"
        type="button"
        class="btn btn-primary p-retry"
        @click="retry"
      >重新加载</button>
    </div>
  </section>
</template>

<style scoped>
.poetry {
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 8px;
  padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px));
}

.poetry > * {
  flex-shrink: 0;
}

.p-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 0 2px;
}

.p-head h2 {
  font-size: clamp(20px, 2.8dvh, 24px);
  font-weight: 800;
  letter-spacing: 0.5px;
}

.p-sub {
  font-size: 12px;
  color: var(--ink-faint);
  font-weight: 600;
}

.p-overall {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 12px 16px;
  background: linear-gradient(135deg, #fff 0%, var(--leaf-soft) 100%);
}

.p-overall-label {
  font-size: 12.5px;
  font-weight: 800;
  color: #1f7a50;
  opacity: 0.8;
}

.p-overall-main {
  font-size: 14px;
  font-weight: 700;
}

.p-overall-main b {
  font-size: 26px;
  font-weight: 800;
  margin-right: 2px;
}

.p-overall-pct {
  margin-left: auto;
  font-size: 13px;
  font-weight: 800;
  color: #1f7a50;
}

.stage-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.stage-item {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  padding: 14px 16px;
  text-align: left;
  transition: transform 0.08s ease;
}

.stage-item:active {
  transform: translateY(3px);
}

.s-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.s-name {
  font-size: 18px;
  font-weight: 800;
  letter-spacing: 0.5px;
}

.s-count {
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-soft);
}

.s-count b {
  color: #1f7a50;
  font-size: 16px;
}

.s-bar {
  display: block;
  height: 10px;
  border-radius: 999px;
  background: var(--leaf-soft);
  overflow: hidden;
}

.s-bar-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--leaf);
  transition: width 0.3s ease;
}

.p-state {
  padding: 26px 20px;
  text-align: center;
}

.p-state-txt {
  font-size: 14.5px;
  font-weight: 700;
  color: var(--ink-soft);
  line-height: 1.6;
}

.p-retry {
  margin-top: 14px;
  min-width: 160px;
}
</style>
