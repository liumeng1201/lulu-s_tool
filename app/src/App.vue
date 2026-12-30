<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import TimerPanel from './views/TimerPanel.vue'
import HomeView from './views/HomeView.vue'
import HistoryView from './views/HistoryView.vue'
import PoetryView from './views/PoetryView.vue'
import DoneView from './views/DoneView.vue'
import BottomNav from './components/BottomNav.vue'
import { TOOLS } from './lib/tools'
import { active, initStore, pendingCount, pendingDone, soundOn, storageError, syncState, toggleSound } from './lib/store'
import { applySwUpdate, swUpdateReady, swUpdating } from './lib/swUpdate'

initStore()

/** 当前学习工具：番茄钟（含独立的计时记录页）/ 古诗文（占位） */
const currentTool = ref('pomodoro')
/** 番茄钟工具内的子页面：计时首页 / 独立的计时记录页 */
const pomoPage = ref<'timer' | 'history'>('timer')
/** 计时专注中隐藏底栏，把高度全部留给倒计时 */
const showBottomNav = computed(() => TOOLS.length > 1 && !active.value)

function navigateTool(id: string): void {
  currentTool.value = id
  if (id === 'pomodoro') pomoPage.value = 'timer'
}

// 进入计时专注态时回到番茄钟计时首页，结束后（含关闭评价页）自然落回计时页
watch(active, (a) => {
  if (a) {
    currentTool.value = 'pomodoro'
    pomoPage.value = 'timer'
  }
})

const syncChip = computed(() => {
  if (syncState.value === 'syncing') return { cls: 'busy', text: '同步中' }
  if (syncState.value === 'offline') {
    return { cls: 'warn', text: pendingCount.value > 0 ? '离线·已存本机' : '离线' }
  }
  if (syncState.value === 'error') {
    return { cls: 'warn', text: '同步重试中' }
  }
  if (pendingCount.value > 0) return { cls: 'busy', text: '待同步' }
  return { cls: 'ok', text: '已同步' }
})
</script>

<template>
  <div class="app" :class="{ 'timer-focus': !!active, 'has-bottom-nav': showBottomNav }">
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
      <PoetryView v-else-if="currentTool === 'poetry'" />
      <HistoryView v-else-if="pomoPage === 'history'" @go-home="pomoPage = 'timer'" />
      <HomeView v-else @open-history="pomoPage = 'history'" />
    </main>

    <button
      v-if="swUpdateReady"
      type="button"
      class="sw-pill"
      :disabled="swUpdating"
      @click="applySwUpdate"
    >{{ swUpdating ? '正在更新…' : '✨ 有新版本啦，点这里更新' }}</button>

    <BottomNav v-if="showBottomNav" :items="TOOLS" :current="currentTool" @navigate="navigateTool" />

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
