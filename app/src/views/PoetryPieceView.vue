<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { fetchPiece, isMarked, setMarked, stageLists, type PoetryPieceDetail } from '../lib/poetry'

const props = defineProps<{ stage: string; id: number }>()
const emit = defineEmits<{ (e: 'back'): void; (e: 'navigate', id: number): void }>()

const piece = ref<PoetryPieceDetail | null>(null)
const state = ref<'loading' | 'idle' | 'auth' | 'offline' | 'error'>('loading')
/** 请求序号：快速连点上一首/下一首时只应用最后一次请求的结果，防旧响应覆盖当前诗文 */
let requestSeq = 0

async function load(id: number): Promise<void> {
  const seq = ++requestSeq
  state.value = 'loading'
  const res = await fetchPiece(id)
  if (seq !== requestSeq) return // 已有更新的请求，丢弃本次结果
  if (res.status !== 'ok') {
    state.value = res.status
    return
  }
  piece.value = res.piece
  state.value = 'idle'
  requestAnimationFrame(() => {
    if (scrollEl.value) scrollEl.value.scrollTop = 0
  })
}

onMounted(() => void load(props.id))
watch(
  () => props.id,
  (id) => void load(id),
)

const list = computed(() => stageLists.value[props.stage] ?? [])
const index = computed(() => list.value.findIndex((x) => x.id === props.id))
const prevId = computed(() => {
  const len = list.value.length
  if (!len || index.value < 0) return props.id
  return list.value[(index.value - 1 + len) % len]?.id ?? props.id
})
const nextId = computed(() => {
  const len = list.value.length
  if (!len || index.value < 0) return props.id
  return list.value[(index.value + 1) % len]?.id ?? props.id
})

const markedNow = computed(() => (piece.value ? isMarked(piece.value.pieceKey) : false))

function toggleMarked(): void {
  if (!piece.value) return
  // 乐观更新：立即翻转本机状态并入同步队列（离线/失败不回滚，联网自动补传）
  setMarked(piece.value.pieceKey, !markedNow.value)
}

const scrollEl = ref<HTMLElement | null>(null)

const stateText = computed(() => {
  if (state.value === 'loading') return '正在加载诗文…'
  if (state.value === 'auth') return '需要访问密钥才能读取古诗文内容'
  if (state.value === 'offline') return '现在没联网，联网后重试即可阅读'
  return '加载出了点问题，请稍后重试'
})
</script>

<template>
  <section class="page piece-page">
    <header class="pp-head">
      <button type="button" class="pp-back" aria-label="返回篇目列表" @click="emit('back')">‹ 篇目</button>
    </header>

    <!-- 中部阅读区：唯一滚动容器 -->
    <div ref="scrollEl" class="piece-scroll">
      <template v-if="piece && state !== 'loading'">
        <article class="reader">
          <div class="pp-header-block">
            <h2 class="pp-title">{{ piece.title }}</h2>
            <p v-if="piece.disambiguation" class="pp-disambiguation">{{ piece.disambiguation }}</p>
            <p class="pp-meta">
              <span class="pp-author">{{ piece.author.name }}</span>
              <template v-if="piece.dynasty"> · {{ piece.dynasty }}</template>
              <template v-if="piece.genre"> · {{ piece.genre }}</template>
              <span v-if="piece.isExcerpt && piece.excerptScope" class="pp-excerpt">节选：{{ piece.excerptScope }}</span>
            </p>
          </div>

          <div class="pp-block content-block">
            <h3>原文</h3>
            <p class="pp-content">{{ piece.content }}</p>
          </div>

          <div class="pp-block translation-block">
            <h3>译文</h3>
            <p class="pp-translation">{{ piece.translation }}</p>
          </div>

          <div class="pp-block author-block">
            <h3>{{ piece.author.kind === 'classic' ? '出处介绍' : '作者介绍' }}</h3>
            <p class="pp-author-line">
              <b>{{ piece.author.name }}</b>
              <template v-if="piece.author.dynasty">（{{ piece.author.dynasty }}）</template>
              <span v-if="piece.author.alias" class="pp-author-alias">
                {{ piece.author.kind === 'classic' ? '出处：' : '' }}{{ piece.author.alias }}
              </span>
            </p>
            <p class="pp-bio">{{ piece.author.bio }}</p>
            <p v-if="piece.author.representativeWorks" class="pp-works">
              <span class="pp-works-label">{{ piece.author.kind === 'classic' ? '收录篇目' : '代表作' }}：</span>{{ piece.author.representativeWorks }}
            </p>
          </div>
        </article>
      </template>

      <div v-else class="pp-state card">
        <p class="pp-state-txt">{{ stateText }}</p>
        <button v-if="state === 'error' || state === 'offline'" type="button" class="btn btn-primary pp-retry" @click="load(props.id)">重新加载</button>
      </div>
    </div>

    <!-- 底部操作栏：固定不随内容滚动（flex 布局中的常驻行，非 position:fixed） -->
    <div class="pp-actions">
      <button type="button" class="pp-nav-btn" :disabled="!piece" aria-label="上一首" @click="emit('navigate', prevId)">‹ 上一首</button>
      <button
        type="button"
        class="pp-mark-btn"
        :class="{ on: markedNow }"
        :disabled="!piece"
        :aria-pressed="markedNow"
        @click="toggleMarked"
      >{{ markedNow ? '✓ 已会背' : '标记会背' }}</button>
      <button type="button" class="pp-nav-btn" :disabled="!piece" aria-label="下一首" @click="emit('navigate', nextId)">下一首 ›</button>
    </div>
  </section>
</template>

<style scoped>
.piece-page {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.pp-head {
  flex: 0 0 auto;
  padding: 6px 2px 4px;
}

.pp-back {
  display: inline-flex;
  align-items: center;
  min-height: 36px;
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

.pp-back:active {
  transform: translateY(2px);
  box-shadow: 0 0 0 1.5px var(--line) inset;
}

.piece-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  margin: 0 -6px;
  padding: 4px 6px 14px;
}

.reader {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 8px;
}

.pp-header-block {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pp-title {
  font-size: clamp(24px, 3.6dvh, 30px);
  font-weight: 800;
  letter-spacing: 1px;
  line-height: 1.25;
}

.pp-disambiguation {
  font-size: 12.5px;
  color: var(--ink-faint);
  font-weight: 600;
}

.pp-meta {
  margin-top: 2px;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--ink-soft);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.pp-author {
  color: var(--ink);
  font-size: 15px;
}

.pp-excerpt {
  width: 100%;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ink-faint);
}

.pp-block {
  background: var(--card);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-card);
  padding: clamp(14px, 2.2dvh, 20px) clamp(16px, 4vw, 22px);
}

.pp-block h3 {
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 2px;
  color: var(--tomato-dark);
  margin-bottom: 8px;
}

.translation-block h3 {
  color: #1f6db8;
}

.author-block h3 {
  color: #8a5200;
}

/* 正文与译文允许选中复制，方便查询；译文为单段长文，行高放宽便于孩子阅读 */
.content-block,
.translation-block,
.author-block {
  user-select: text;
  -webkit-user-select: text;
}

.pp-content {
  white-space: pre-line;
  font-size: clamp(15.5px, 2.3dvh, 18px);
  line-height: 1.9;
  font-weight: 600;
  color: var(--ink);
}

.pp-translation {
  white-space: pre-line;
  font-size: clamp(14px, 2.05dvh, 16px);
  line-height: 1.8;
  color: var(--ink-soft);
  text-align: justify;
}

.pp-author-line {
  font-size: 14.5px;
  font-weight: 700;
  color: var(--ink);
  line-height: 1.6;
}

.pp-author-alias {
  margin-left: 6px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink-soft);
}

.pp-bio {
  margin-top: 6px;
  white-space: pre-line;
  font-size: 13.5px;
  line-height: 1.75;
  color: var(--ink-soft);
  text-align: justify;
}

.pp-works {
  margin-top: 6px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--ink-faint);
}

.pp-works-label {
  font-weight: 700;
}

.pp-state {
  margin-top: 30px;
  padding: 26px 20px;
  text-align: center;
}

.pp-state-txt {
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-soft);
  line-height: 1.6;
}

.pp-retry {
  margin-top: 12px;
  min-width: 150px;
}

/* 底部操作栏：flex 常驻行，不随内容滚动 */
.pp-actions {
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 10px;
  align-items: stretch;
  padding: 8px 0 calc(8px + env(safe-area-inset-bottom, 0px));
  background: linear-gradient(to top, rgba(255, 247, 239, 0.98) 70%, rgba(255, 247, 239, 0));
}

.pp-nav-btn {
  min-width: 96px;
  min-height: 46px;
  padding: 0 14px;
  border-radius: 999px;
  background: #fff;
  box-shadow:
    0 0 0 1.5px var(--line) inset,
    0 3px 0 #f0dfd3;
  color: var(--ink-soft);
  font-size: 14px;
  font-weight: 800;
  white-space: nowrap;
  transition: transform 0.08s ease, box-shadow 0.08s ease;
}

.pp-nav-btn:active {
  transform: translateY(2px);
  box-shadow: 0 0 0 1.5px var(--line) inset;
}

.pp-nav-btn:disabled {
  opacity: 0.5;
}

.pp-mark-btn {
  min-height: 46px;
  border-radius: 999px;
  background: #fff;
  box-shadow:
    0 0 0 1.5px var(--line) inset,
    0 3px 0 #f0dfd3;
  color: var(--ink-soft);
  font-size: 15px;
  font-weight: 800;
  transition: transform 0.08s ease, box-shadow 0.08s ease, background-color 0.15s ease, color 0.15s ease;
}

.pp-mark-btn:active {
  transform: translateY(2px);
  box-shadow: 0 0 0 1.5px var(--line) inset;
}

.pp-mark-btn:disabled {
  opacity: 0.5;
}

/* 已会背：柔和的绿色高亮，与列表卡片绿底一致 */
.pp-mark-btn.on {
  background: var(--leaf-soft);
  color: #1f7a50;
  box-shadow:
    0 0 0 1.5px rgba(79, 190, 134, 0.4) inset,
    0 3px 0 #bfe8d2;
}
</style>
