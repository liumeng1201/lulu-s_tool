<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { fetchPiece, isMarked, markedCountOf, progressMap, setMarked, stageLists, type PoetryPieceDetail } from '../lib/poetry'
import { PRAISE_MARK, PRAISE_TODAY, pickRandom } from '../lib/poetryPraise'
import { readLS, writeLS } from '../lib/local'
import { soundOn } from '../lib/store'
import { playChime, vibrate } from '../lib/sound'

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

// ---------------------------------------------------------------- 鼓励反馈（A 即时 + B 里程碑）
type PraiseKind = 'mark' | 'today' | 'milestone'

interface Spark {
  id: number
  dx: string
  dy: string
  rot: string
  delay: string
  color: string
  size: string
  round: boolean
}

const SPARK_COLORS = ['#ff6f61', '#ffb83e', '#4fbe86', '#5ba9ee', '#9a7df2', '#ff8fa3']
const STAGE_MILESTONES = [25, 50, 75]
const TODAY_MILESTONES = [3, 5]
const TODAY_MS_KEY = 'lulu.poetry.milestones.v1'

const praiseText = ref('')
const praiseKind = ref<PraiseKind>('mark')
const sparks = ref<Spark[]>([])
const bouncing = ref(false)
const allDone = ref<{ title: string; sub: string } | null>(null)
let praiseTimer: number | undefined
let sparkTimer: number | undefined
let bounceTimer: number | undefined
let allTimer: number | undefined

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

function showPraise(text: string, kind: PraiseKind, ms: number): void {
  praiseText.value = text
  praiseKind.value = kind
  if (praiseTimer !== undefined) window.clearTimeout(praiseTimer)
  praiseTimer = window.setTimeout(() => {
    praiseText.value = ''
    praiseTimer = undefined
  }, ms)
}

/** 小星星/彩纸从「标记」按钮位置向上散开（局部庆祝，不铺满全屏）；减少动画模式下跳过 */
function launchSparks(count: number): void {
  if (prefersReducedMotion()) return
  const base = Date.now()
  const arr: Spark[] = []
  for (let i = 0; i < count; i++) {
    const ang = (-90 + (Math.random() * 130 - 65)) * (Math.PI / 180)
    const dist = 42 + Math.random() * 58
    arr.push({
      id: base + i,
      dx: `${(Math.cos(ang) * dist).toFixed(1)}px`,
      dy: `${(Math.sin(ang) * dist).toFixed(1)}px`,
      rot: `${Math.round(Math.random() * 300 - 150)}deg`,
      delay: `${(Math.random() * 0.1).toFixed(2)}s`,
      color: SPARK_COLORS[i % SPARK_COLORS.length],
      size: `${(6 + Math.random() * 5).toFixed(0)}px`,
      round: i % 3 === 0
    })
  }
  sparks.value = arr
  if (sparkTimer !== undefined) window.clearTimeout(sparkTimer)
  sparkTimer = window.setTimeout(() => {
    sparks.value = []
    sparkTimer = undefined
  }, 1300)
}

function sparkStyle(s: Spark): Record<string, string> {
  return {
    '--dx': s.dx,
    '--dy': s.dy,
    '--rot': s.rot,
    '--delay': s.delay,
    background: s.color,
    width: s.size,
    height: s.size,
    borderRadius: s.round ? '50%' : '2px'
  }
}

function bounceButton(): void {
  if (prefersReducedMotion()) return
  bouncing.value = false
  window.requestAnimationFrame(() => {
    bouncing.value = true
  })
  if (bounceTimer !== undefined) window.clearTimeout(bounceTimer)
  bounceTimer = window.setTimeout(() => {
    bouncing.value = false
    bounceTimer = undefined
  }, 480)
}

function todayKey(): string {
  const d = new Date()
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}

/** 今日已背小目标（3/5 篇）：每天每档只庆祝一次 */
function claimTodayMilestone(n: number): boolean {
  const saved = readLS<{ date: string; hit: number[] }>(TODAY_MS_KEY, { date: '', hit: [] }, (v) => typeof v === 'object' && v !== null)
  const rec = saved.date === todayKey() ? { date: saved.date, hit: [...saved.hit] } : { date: todayKey(), hit: [] as number[] }
  if (rec.hit.includes(n)) return false
  rec.hit.push(n)
  writeLS(TODAY_MS_KEY, rec)
  return true
}

function dismissAll(): void {
  allDone.value = null
  if (allTimer !== undefined) {
    window.clearTimeout(allTimer)
    allTimer = undefined
  }
}

/** 标记「已会背」：乐观更新 + 分层鼓励反馈；取消标记则安静退回，不弹负面提示 */
function toggleMarked(): void {
  const p = piece.value
  if (!p) return
  if (markedNow.value) {
    setMarked(p.pieceKey, false)
    praiseText.value = ''
    return
  }
  const stage = props.stage
  const total = stageLists.value[stage]?.length ?? 0
  const before = markedCountOf(stage)
  // 乐观更新：立即翻转本机状态并入同步队列（离线/失败不回滚，联网自动补传）
  setMarked(p.pieceKey, true)
  const after = markedCountOf(stage)
  const beforePct = total ? Math.floor((before / total) * 100) : 0
  const afterPct = total ? Math.floor((after / total) * 100) : 0

  bounceButton()

  // B1：学段全部背完 → 大庆祝（居中卡片 + 大气泡都省掉，避免重复）
  if (total > 0 && after >= total) {
    launchSparks(34)
    allDone.value = {
      title: `太厉害了！${stage} ${total} 篇全部背完啦！`,
      sub: '一步一步坚持下来，真的太了不起了，给自己鼓鼓掌吧！'
    }
    if (allTimer !== undefined) window.clearTimeout(allTimer)
    allTimer = window.setTimeout(() => {
      allDone.value = null
      allTimer = undefined
    }, 4600)
    if (soundOn.value) void playChime('done')
    vibrate([24, 70, 24])
    return
  }

  // B2：学段进度跨过 25% / 50% / 75%
  const crossed = STAGE_MILESTONES.find((t) => beforePct < t && afterPct >= t)
  if (crossed !== undefined) {
    launchSparks(22)
    showPraise(`🏅 ${stage} 进度达到 ${crossed}%！真了不起！`, 'milestone', 3000)
    if (soundOn.value) void playChime('milestone')
    vibrate([18, 55, 18])
    return
  }

  // B3：今日已背小目标（3 篇 / 5 篇）
  const dayStart = startOfDayOf(Date.now())
  const todayCount = Object.values(progressMap.value).filter((e) => e.marked && e.updatedAt >= dayStart).length
  if (TODAY_MILESTONES.includes(todayCount) && claimTodayMilestone(todayCount)) {
    launchSparks(18)
    showPraise(pickRandom(PRAISE_TODAY[todayCount] ?? PRAISE_MARK, 'today'), 'today', 2900)
    if (soundOn.value) void playChime('milestone')
    vibrate([18, 55, 18])
    return
  }

  // A：每背会一篇的即时反馈（随机鼓励 + 小星星 + 轻响/震动）
  launchSparks(10)
  showPraise(pickRandom(PRAISE_MARK, 'mark'), 'mark', 2300)
  if (soundOn.value) void playChime('mark')
  vibrate(16)
}

function startOfDayOf(ts: number): number {
  const d = new Date(ts)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

onBeforeUnmount(() => {
  if (praiseTimer !== undefined) window.clearTimeout(praiseTimer)
  if (sparkTimer !== undefined) window.clearTimeout(sparkTimer)
  if (bounceTimer !== undefined) window.clearTimeout(bounceTimer)
  if (allTimer !== undefined) window.clearTimeout(allTimer)
})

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
        :class="{ on: markedNow, bounce: bouncing }"
        :disabled="!piece"
        :aria-pressed="markedNow"
        @click="toggleMarked"
      >{{ markedNow ? '✓ 已会背' : '标记会背' }}</button>
      <button type="button" class="pp-nav-btn" :disabled="!piece" aria-label="下一首" @click="emit('navigate', nextId)">下一首 ›</button>
    </div>

    <!-- 鼓励气泡（即时/里程碑），出现在操作栏上方，不遮挡正文、不拦截点击 -->
    <Transition name="praise">
      <div v-if="praiseText" class="pp-praise" :class="praiseKind" role="status" aria-live="polite">{{ praiseText }}</div>
    </Transition>

    <!-- 小星星/彩纸粒子层：从「标记会背」按钮上方散开 -->
    <div v-if="sparks.length" class="pp-sparks" aria-hidden="true">
      <i v-for="sp in sparks" :key="sp.id" class="pp-spark" :style="sparkStyle(sp)"></i>
    </div>

    <!-- 学段全部背完的大庆祝（可点按钮或点击遮罩关闭，4.6 秒自动收起） -->
    <Transition name="allpop">
      <div v-if="allDone" class="pp-all" role="dialog" aria-modal="true" aria-label="全部背完" @click="dismissAll">
        <div class="pp-all-card" @click.stop>
          <div class="pp-all-emoji" aria-hidden="true">🎉</div>
          <p class="pp-all-title">{{ allDone.title }}</p>
          <p class="pp-all-sub">{{ allDone.sub }}</p>
          <button type="button" class="btn btn-primary pp-all-btn" @click="dismissAll">继续加油</button>
        </div>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.piece-page {
  height: 100%;
  min-height: 0;
  position: relative;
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

/* 点击标记时的弹性动效 */
.pp-mark-btn.bounce {
  animation: pp-mark-bounce 0.45s cubic-bezier(0.2, 1.6, 0.4, 1);
}

@keyframes pp-mark-bounce {
  0% {
    transform: scale(0.94);
  }
  45% {
    transform: scale(1.07);
  }
  100% {
    transform: scale(1);
  }
}

/* ---------------- 鼓励气泡（操作栏上方，不遮挡正文） ---------------- */
.pp-praise {
  position: absolute;
  left: 50%;
  bottom: calc(66px + env(safe-area-inset-bottom, 0px));
  transform: translateX(-50%);
  z-index: 22;
  max-width: min(90%, 360px);
  padding: 9px 16px;
  border-radius: 999px;
  background: #fff;
  color: var(--tomato-dark);
  font-size: 13.5px;
  font-weight: 800;
  line-height: 1.3;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
  box-shadow:
    0 6px 18px rgba(176, 118, 88, 0.22),
    0 0 0 1.5px var(--line) inset;
}

.pp-praise.milestone {
  color: #8a5200;
  background: var(--sun-soft);
  box-shadow:
    0 6px 18px rgba(221, 150, 29, 0.25),
    0 0 0 1.5px #f6e2b8 inset;
}

.pp-praise.today {
  color: #1f7a50;
  background: var(--leaf-soft);
  box-shadow:
    0 6px 18px rgba(79, 190, 134, 0.22),
    0 0 0 1.5px #c5ecd7 inset;
}

.praise-enter-active {
  transition:
    opacity 0.2s ease,
    transform 0.25s cubic-bezier(0.2, 1.3, 0.4, 1);
}

.praise-leave-active {
  transition:
    opacity 0.25s ease,
    transform 0.2s ease;
}

.praise-enter-from,
.praise-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px) scale(0.92);
}

/* ---------------- 小星星/彩纸粒子 ---------------- */
.pp-sparks {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(52px + env(safe-area-inset-bottom, 0px));
  height: 0;
  z-index: 21;
  pointer-events: none;
}

.pp-spark {
  position: absolute;
  left: 50%;
  top: 0;
  display: block;
  opacity: 0;
  animation: pp-spark-fly 1.05s cubic-bezier(0.2, 0.7, 0.3, 1) var(--delay, 0s) forwards;
}

@keyframes pp-spark-fly {
  0% {
    transform: translate(-50%, 0) rotate(0deg) scale(0.5);
    opacity: 0;
  }
  12% {
    opacity: 1;
  }
  70% {
    opacity: 1;
  }
  100% {
    transform: translate(calc(-50% + var(--dx)), var(--dy)) rotate(var(--rot)) scale(1);
    opacity: 0;
  }
}

/* ---------------- 学段全部背完的庆祝卡片 ---------------- */
.pp-all {
  position: absolute;
  inset: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(74, 54, 48, 0.28);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
}

.pp-all-card {
  width: 100%;
  max-width: 320px;
  padding: 26px 20px 22px;
  border-radius: 26px;
  background: #fff;
  box-shadow: var(--shadow-card);
  text-align: center;
}

.pp-all-emoji {
  font-size: 54px;
  line-height: 1;
  animation: pp-all-bob 0.7s ease-in-out infinite alternate;
}

@keyframes pp-all-bob {
  from {
    transform: translateY(0) rotate(-4deg);
  }
  to {
    transform: translateY(-8px) rotate(4deg);
  }
}

.pp-all-title {
  margin-top: 10px;
  font-size: 18px;
  font-weight: 800;
  line-height: 1.4;
}

.pp-all-sub {
  margin-top: 6px;
  font-size: 13.5px;
  color: var(--ink-soft);
  line-height: 1.6;
}

.pp-all-btn {
  width: 100%;
  margin-top: 16px;
}

.allpop-enter-active {
  transition: opacity 0.25s ease;
}

.allpop-leave-active {
  transition: opacity 0.2s ease;
}

.allpop-enter-from,
.allpop-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .pp-mark-btn.bounce,
  .pp-all-emoji {
    animation: none;
  }
}
</style>
