<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import TimerPanel from './views/TimerPanel.vue'
import HomeView from './views/HomeView.vue'
import HistoryView from './views/HistoryView.vue'
import PoetryView from './views/PoetryView.vue'
import PoetryStageView from './views/PoetryStageView.vue'
import PoetryPieceView from './views/PoetryPieceView.vue'
import DoneView from './views/DoneView.vue'
import BottomNav from './components/BottomNav.vue'
import { TOOLS } from './lib/tools'
import { initPoetry, poetryPendingCount, poetrySyncState } from './lib/poetry'
import { active, initStore, pendingCount, pendingDone, soundOn, storageError, syncState, toggleSound } from './lib/store'
import { applySwUpdate, swUpdateReady, swUpdating } from './lib/swUpdate'

initStore()
initPoetry()

/** 应用内视图栈（pathname 恒为 '/'，只写 history.state 记录栈深，安卓系统返回可逐级返回） */
type View =
  | { kind: 'tool-home'; tool: string }
  | { kind: 'pomo-history' }
  | { kind: 'poetry-stage'; stage: string }
  | { kind: 'poetry-piece'; stage: string; id: number }

const stack = ref<View[]>([{ kind: 'tool-home', tool: 'pomodoro' }])
const current = computed(() => stack.value[stack.value.length - 1])
const depth = computed(() => stack.value.length - 1)

function pushView(view: View): void {
  stack.value = [...stack.value, view]
  history.pushState({ depth: stack.value.length - 1 }, '')
}

function replaceRootView(view: View): void {
  stack.value = [view]
  history.replaceState({ depth: 0 }, '')
}

/** 顶部返回键 / 系统返回共用：depth>0 时交给 history.back()（popstate 统一收敛），否则复位根视图 */
function goBack(): void {
  if (depth.value > 0) history.back()
  else replaceRootView({ kind: 'tool-home', tool: currentToolOfRoot() })
}

function currentToolOfRoot(): string {
  const first = stack.value[0]
  return first.kind === 'tool-home' ? first.tool : 'pomodoro'
}

window.addEventListener('popstate', () => {
  // 计时进行中 / 结束页打开时：系统返回不应弹出看不见的底层页面，把当前栈深重新压回历史
  if (active.value || pendingDone.value) {
    history.pushState({ depth: depth.value }, '')
    return
  }
  const d = typeof history.state?.depth === 'number' ? (history.state.depth as number) : 0
  if (d >= 0 && d < stack.value.length - 1) {
    stack.value = stack.value.slice(0, d + 1)
  } else if (d >= stack.value.length) {
    // 前进入口（刷新后无对应视图）：复位到根，保持 state 与栈一致
    stack.value = [{ kind: 'tool-home', tool: 'pomodoro' }]
    history.replaceState({ depth: 0 }, '')
  }
})
history.replaceState({ depth: 0 }, '')

/** 底部工具切换：只在工具主界面（栈深 0）出现，用 replaceState 避免污染历史 */
function navigateTool(id: string): void {
  replaceRootView({ kind: 'tool-home', tool: id })
}

/** 上一首/下一首：替换当前栈顶的诗文 id（不新增历史条目，返回仍回到篇目列表） */
function replacePiece(id: number): void {
  const last = stack.value[stack.value.length - 1]
  if (last.kind !== 'poetry-piece') return
  stack.value = [...stack.value.slice(0, -1), { ...last, id }]
  history.replaceState({ depth: stack.value.length - 1 }, '')
}

/** 只有在工具主界面才显示底部工具栏；计时专注中始终隐藏 */
const showBottomNav = computed(() => current.value.kind === 'tool-home' && !active.value)
/** 诗文阅读页：更新浮钮抬高，避免压住底部操作栏 */
const isPieceReading = computed(() => current.value.kind === 'poetry-piece' && !active.value)

// 进入计时专注态时复位到番茄钟根视图，结束后（含关闭评价页）自然落回计时首页
watch(active, (a) => {
  if (a) replaceRootView({ kind: 'tool-home', tool: 'pomodoro' })
})

const syncChip = computed(() => {
  // 聚合番茄钟与古诗文两个模块的同步状态
  const pending = pendingCount.value + poetryPendingCount.value
  const syncingNow = syncState.value === 'syncing' || poetrySyncState.value === 'syncing'
  const offline = syncState.value === 'offline' || poetrySyncState.value === 'offline'
  const error = syncState.value === 'error' || poetrySyncState.value === 'error'
  if (syncingNow) return { cls: 'busy', text: '同步中' }
  if (offline) return { cls: 'warn', text: pending > 0 ? '离线·已存本机' : '离线' }
  if (error) return { cls: 'warn', text: '同步重试中' }
  if (pending > 0) return { cls: 'busy', text: '待同步' }
  return { cls: 'ok', text: '已同步' }
})
</script>

<template>
  <div
    class="app"
    :class="{
      'timer-focus': !!active,
      'has-bottom-nav': showBottomNav,
      'piece-reading': isPieceReading,
      'sw-ready': swUpdateReady
    }"
  >
    <header class="topbar" :class="{ minimal: !!active }">
      <div class="topbar-in">
        <div class="brand">
          <span class="brand-logo" aria-hidden="true">🧰</span>
          <span class="brand-name">Lulu工具屋</span>
        </div>
        <div class="top-actions">
          <span v-if="!active" class="sync" :class="syncChip.cls" :title="'数据同步状态：' + syncChip.text">
            <i class="sync-dot" aria-hidden="true"></i>{{ syncChip.text }}
          </span>
          <button
            type="button"
            class="icon-btn"
            :aria-label="soundOn ? '关闭提示音' : '打开提示音'"
            :aria-pressed="soundOn"
            @click="toggleSound"
          >
            <svg v-if="soundOn" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 9.5v5h3.2L12 18.5v-13L7.2 9.5H4z" fill="currentColor" />
              <path d="M15.2 8.6a5 5 0 0 1 0 6.8M17.8 6a8.6 8.6 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
            </svg>
            <svg v-else viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 9.5v5h3.2L12 18.5v-13L7.2 9.5H4z" fill="currentColor" />
              <path d="M15.5 9.5l5 5M20.5 9.5l-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
            </svg>
          </button>
        </div>
      </div>
    </header>

    <p v-if="storageError" class="storage-warn" role="alert">
      浏览器本机存储空间不足，记录只暂存在当前页面里，请在联网状态下使用以免丢失
    </p>

    <main class="main">
      <TimerPanel v-if="active" />
      <template v-else-if="current.kind === 'poetry-stage'">
        <PoetryStageView :stage="current.stage" @open-piece="(id: number) => pushView({ kind: 'poetry-piece', stage: current.kind === 'poetry-stage' ? current.stage : '', id })" @back="goBack" />
      </template>
      <template v-else-if="current.kind === 'poetry-piece'">
        <PoetryPieceView :stage="current.stage" :id="current.id" @back="goBack" @navigate="(id: number) => replacePiece(id)" />
      </template>
      <HistoryView v-else-if="current.kind === 'pomo-history'" @go-home="goBack" />
      <PoetryView v-else-if="current.kind === 'tool-home' && current.tool === 'poetry'" @open-stage="(stage: string) => pushView({ kind: 'poetry-stage', stage })" />
      <HomeView v-else @open-history="pushView({ kind: 'pomo-history' })" />
    </main>

    <button
      v-if="swUpdateReady"
      type="button"
      class="sw-pill"
      :disabled="swUpdating"
      @click="applySwUpdate"
    >{{ swUpdating ? '正在更新…' : '✨ 有新版本啦，点这里更新' }}</button>

    <BottomNav v-if="showBottomNav" :items="TOOLS" :current="current.kind === 'tool-home' ? current.tool : 'pomodoro'" @navigate="navigateTool" />

    <Transition name="fade">
      <DoneView v-if="pendingDone" />
    </Transition>
  </div>
</template>

<style scoped>
.app {
  height: 100vh;
  height: 100dvh;
  min-height: 0;
  overflow: hidden;
  --nav-space: 0px;
  display: flex;
  flex-direction: column;
  background:
    radial-gradient(420px 300px at 100% -40px, rgba(255, 184, 62, 0.16), transparent 70%),
    radial-gradient(420px 320px at -60px 240px, rgba(91, 169, 238, 0.12), transparent 70%),
    var(--bg);
}

/* 计时专注态：收起底栏与多余顶栏元素，全部可视高度留给计时页 */
.app.timer-focus {
  --nav-space: 0px;
}

.app.has-bottom-nav {
  --nav-space: calc(58px + env(safe-area-inset-bottom, 0px));
}

.app.timer-focus .brand-name {
  display: none;
}

.topbar {
  position: sticky;
  top: 0;
  z-index: 30;
  flex: 0 0 auto;
  padding-top: env(safe-area-inset-top, 0px);
  background: rgba(255, 247, 239, 0.88);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}

.topbar.minimal {
  background: transparent;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}

.topbar-in {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  max-width: 600px;
  height: 54px;
  margin: 0 auto;
  padding: 0 18px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 8px;
}

.brand-logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 12px;
  background: #fff;
  font-size: 20px;
  box-shadow: 0 2px 0 #f0dfd3;
}

.brand-name {
  font-size: 17px;
  font-weight: 800;
  letter-spacing: 0.5px;
}

.top-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.sync {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
  background: #fff;
  color: var(--ink-soft);
  box-shadow: 0 0 0 1.5px var(--line) inset;
}

.sync-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ink-faint);
}

.sync.ok {
  color: #1f7a50;
}

.sync.ok .sync-dot {
  background: var(--leaf);
}

.sync.busy {
  color: #8a5200;
  background: var(--sun-soft);
  box-shadow: none;
}

.sync.busy .sync-dot {
  background: var(--sun);
}

.sync.warn {
  color: #a2410f;
  background: #ffe9d6;
  box-shadow: none;
}

.sync.warn .sync-dot {
  background: var(--tomato);
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border-radius: 50%;
  color: var(--ink);
  background: #fff;
  box-shadow: 0 0 0 1.5px var(--line) inset, 0 2px 0 #f0dfd3;
  transition: transform 0.08s ease;
}

.icon-btn:active {
  transform: translateY(2px);
}

.icon-btn svg {
  width: 20px;
  height: 20px;
}

.storage-warn {
  flex: 0 0 auto;
  margin: 4px 14px 0;
  padding: 8px 14px;
  border-radius: 14px;
  background: var(--sun-soft);
  color: #8a5200;
  font-size: 12.5px;
  font-weight: 700;
  text-align: center;
  z-index: 25;
}

.main {
  flex: 1 1 auto;
  min-height: 0;
  position: relative;
  /* 不在 main 层滚动：滚动职责交给当前页面自身的 .page，消除双层滚动 */
  overflow: hidden;
  /* 让出一屏底部导航的空间，避免内容被遮挡 */
  padding-bottom: var(--nav-space);
}

.sw-pill {
  position: fixed;
  left: 50%;
  bottom: calc(var(--nav-space) + 8px);
  transform: translateX(-50%);
  z-index: 55;
  padding: 10px 18px;
  cursor: pointer;
  border-radius: 999px;
  background: var(--leaf);
  color: #fff;
  font-size: 13px;
  font-weight: 800;
  box-shadow: 0 6px 16px rgba(51, 150, 103, 0.3);
  white-space: nowrap;
}

/* 诗文阅读页没有底部工具栏但有常驻操作栏：抬高更新浮钮，避免压住「上一首/标记/下一首」 */
.app.piece-reading .sw-pill {
  bottom: calc(74px + env(safe-area-inset-bottom, 0px));
}

/* 阅读页同时出现鼓励气泡（位于操作栏上方 66px 处）时，把更新浮钮再抬高，避免叠压气泡 */
.app.piece-reading.sw-ready .sw-pill {
  bottom: calc(118px + env(safe-area-inset-bottom, 0px));
}

.sw-pill:disabled {
  cursor: default;
  opacity: 0.88;
}

.pill {
  position: fixed;
  top: calc(62px + env(safe-area-inset-top, 0px));
  left: 50%;
  transform: translateX(-50%);
  z-index: 35;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 42px;
  padding: 0 18px;
  border-radius: 999px;
  background: var(--ink);
  color: #fff;
  font-size: 14px;
  font-weight: 700;
  box-shadow: 0 8px 20px rgba(74, 54, 48, 0.3);
  white-space: nowrap;
}

.pill-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--tomato);
  animation: blink 1.2s ease-in-out infinite;
}

.pill-dot.paused {
  background: var(--sun);
  animation: none;
}

@keyframes blink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}

.pill-time {
  font-size: 17px;
  letter-spacing: 0.5px;
}

.pill-txt {
  opacity: 0.85;
  font-size: 12.5px;
  font-weight: 600;
}

.pop-enter-active,
.pop-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.pop-enter-from,
.pop-leave-to {
  opacity: 0;
  transform: translate(-50%, -10px);
}
</style>
