<script lang="ts">
// 必须放在普通 <script>（模块级）：<script setup> 内变量会在每次重新挂载时重建，无法保留滚动位置
const scrollMemory = new Map<string, number>()
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ensureStageList, isMarked, markedCountOf, stageLists, stageState, type PoetryPieceBrief } from '../lib/poetry'

const props = defineProps<{ stage: string }>()
const emit = defineEmits<{ (e: 'open-piece', id: number): void; (e: 'back'): void }>()

const STAGE_SUBTITLE: Record<string, string> = {
  小学: '1~6 年级',
  初中: '7~9 年级',
  高中: '课标必背',
}

const pieces = computed<PoetryPieceBrief[]>(() => stageLists.value[props.stage] ?? [])
const state = computed(() => stageState.value[props.stage] ?? 'idle')
const marked = computed(() => markedCountOf(props.stage))
const total = computed(() => pieces.value.length)

/** 学段内重名篇目才显示辨识副标题（服务端 disambiguation 已精准标注，非空即展示） */
function subtitleOf(p: PoetryPieceBrief): string {
  return p.disambiguation || ''
}

// 列表滚动位置记忆：从详情页返回时恢复到离开前的位置
const scrollEl = ref<HTMLElement | null>(null)

// 长标题跑马灯：仅当文字实际宽度超出卡片标题区时才滚动，短标题保持静止
const titleBoxes = new Map<string, HTMLElement>()
const overflowing = ref<Record<string, boolean>>({})

function setTitleBox(pieceKey: string, el: unknown): void {
  if (el instanceof HTMLElement) titleBoxes.set(pieceKey, el)
  else titleBoxes.delete(pieceKey)
}

function measureTitles(): void {
  const next: Record<string, boolean> = {}
  for (const [key, box] of titleBoxes) {
    const span = box.querySelector<HTMLElement>('.pc-title-text')
    // 临界宽度（含 1px 余量）也触发跑马灯，避免因字体渲染微差把末尾字截成省略号
    if (span) next[key] = span.getBoundingClientRect().width > box.clientWidth - 1.5
  }
  overflowing.value = next
}

let measureRaf = 0
function scheduleMeasure(): void {
  cancelAnimationFrame(measureRaf)
  measureRaf = requestAnimationFrame(() => {
    void nextTick(() => measureTitles())
  })
}

function marqueeDuration(title: string): string {
  // 时长随字数线性增加，保证滚动速度舒适（约每字 0.6 秒，最短 6 秒一轮）
  return Math.max(6, Math.ceil(title.length * 0.6)) + 's'
}

onMounted(async () => {
  window.addEventListener('resize', scheduleMeasure)
  // 字体异步加载完成后重新测量（字体切换可能导致文字宽度微变）
  if (typeof document.fonts !== 'undefined') void document.fonts.ready.then(() => scheduleMeasure()).catch(() => undefined)
  if (!(await ensureStageList(props.stage))) return
  scheduleMeasure()
  const saved = scrollMemory.get(props.stage)
  if (saved && scrollEl.value) {
    requestAnimationFrame(() => {
      if (scrollEl.value) scrollEl.value.scrollTop = saved
    })
  }
})

watch(pieces, () => scheduleMeasure(), { flush: 'post' })

onBeforeUnmount(() => {
  window.removeEventListener('resize', scheduleMeasure)
  cancelAnimationFrame(measureRaf)
  if (scrollEl.value) scrollMemory.set(props.stage, scrollEl.value.scrollTop)
})

function retry(): void {
  void ensureStageList(props.stage)
}

const stateText = computed(() => {
  if (state.value === 'loading') return '正在加载篇目…'
  if (state.value === 'offline') return '现在没联网，先看看缓存的篇目吧'
  if (state.value === 'auth') return '需要访问密钥才能读取古诗文库'
  return '加载出了点问题，稍后再试试'
})
</script>

<template>
  <section class="page stage-page">
    <header class="st-head">
      <button type="button" class="st-back" aria-label="返回古诗文首页" @click="emit('back')">‹ 古诗文</button>
      <h2>{{ stage }}</h2>
      <p class="st-sub">{{ STAGE_SUBTITLE[stage] }} · 已背 {{ marked }} / {{ total }} 篇</p>
    </header>

    <div v-if="total > 0" ref="scrollEl" class="grid-scroll">
      <div class="grid" role="list">
        <button
          v-for="p in pieces"
          :key="p.pieceKey"
          type="button"
          class="piece-card card"
          :class="{ done: isMarked(p.pieceKey) }"
          role="listitem"
          :aria-label="`${p.title}，${p.author}，${isMarked(p.pieceKey) ? '已背' : '未背'}`"
          @click="emit('open-piece', p.id)"
        >
          <span v-if="isMarked(p.pieceKey)" class="done-badge" aria-hidden="true">✓</span>
          <span
            :ref="(el) => setTitleBox(p.pieceKey, el)"
            class="pc-title"
            :class="{ marquee: overflowing[p.pieceKey] }"
            :title="p.title"
          >
            <span
              class="pc-title-inner"
              :class="{ run: overflowing[p.pieceKey] }"
              :style="overflowing[p.pieceKey] ? { animationDuration: marqueeDuration(p.title) } : undefined"
            >
              <span class="pc-title-text">{{ p.title }}</span>
              <span v-if="overflowing[p.pieceKey]" class="pc-title-text clone" aria-hidden="true">{{ p.title }}</span>
            </span>
          </span>
          <span v-if="subtitleOf(p)" class="pc-subtitle">{{ subtitleOf(p) }}</span>
          <span class="pc-author">{{ p.author }}<template v-if="p.dynasty"> · {{ p.dynasty }}</template></span>
        </button>
      </div>
    </div>

    <div v-if="state !== 'idle' || total === 0" class="st-state card">
      <p class="st-state-txt">{{ stateText }}</p>
      <button v-if="state === 'error' || state === 'offline'" type="button" class="btn btn-primary st-retry" @click="retry">重新加载</button>
    </div>
  </section>
</template>

<style scoped>
.stage-page {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 8px;
  padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
}

.st-head {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  padding: 0 2px;
}

.st-back {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  margin: 0 0 6px -2px;
  padding: 0 13px 0 10px;
  border-radius: 999px;
  background: #fff;
  box-shadow:
    0 0 0 1.5px var(--line) inset,
    0 2px 0 #f0dfd3;
  color: var(--ink-soft);
  font-size: 13px;
  font-weight: 700;
  transition: transform 0.08s ease, box-shadow 0.08s ease;
}

.st-back:active {
  transform: translateY(2px);
  box-shadow: 0 0 0 1.5px var(--line) inset;
}

.st-head h2 {
  font-size: clamp(20px, 2.8dvh, 24px);
  font-weight: 800;
  letter-spacing: 0.5px;
}

.st-sub {
  margin-top: 2px;
  font-size: 13px;
  color: var(--ink-soft);
  font-weight: 600;
}

.grid-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  margin: 0 -6px;
  /* 顶部留出 ≥8px 空间，避免首行卡片的 ✓ 角标（top: -6px）被 overflow-y 裁剪 */
  padding: 10px 6px 8px;
}

.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.piece-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  min-width: 0;
  padding: 12px 12px 12px 14px;
  text-align: left;
  transition: transform 0.08s ease;
}

.piece-card:active {
  transform: translateY(2px);
}

.piece-card.done {
  background: var(--leaf-soft);
}

.done-badge {
  position: absolute;
  top: -6px;
  right: 10px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--leaf);
  color: #fff;
  font-size: 13px;
  font-weight: 800;
  box-shadow: 0 2px 0 var(--leaf-dark);
}

.pc-title {
  display: block;
  width: 100%;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15.5px;
  font-weight: 800;
  line-height: 1.3;
  color: var(--ink);
}

.pc-title:not(.marquee) .pc-title-inner {
  display: inline;
}

.pc-title-inner {
  white-space: nowrap;
}

.pc-title-inner.run {
  display: inline-flex;
  align-items: baseline;
  animation-name: pc-marquee;
  animation-timing-function: linear;
  animation-iteration-count: infinite;
  will-change: transform;
}

.pc-title-inner.run .pc-title-text {
  padding-right: 2.5em;
}

@keyframes pc-marquee {
  from {
    transform: translateX(0);
  }
  to {
    transform: translateX(-50%);
  }
}

@media (prefers-reduced-motion: reduce) {
  .pc-title-inner.run {
    animation: none;
  }
}

.pc-subtitle {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-faint);
}

.pc-author {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-soft);
}

.st-state {
  flex: 0 0 auto;
  padding: 22px 20px;
  text-align: center;
}

.st-state-txt {
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-soft);
  line-height: 1.6;
}

.st-retry {
  margin-top: 12px;
  min-width: 150px;
}
</style>
