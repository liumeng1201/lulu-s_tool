<script setup lang="ts">
import { computed, ref } from 'vue'
import TimerRing from '../components/TimerRing.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import {
  active,
  acquireWakeLock,
  endEarly,
  pauseTimer,
  remainingMsOf,
  resumeTimer,
  toggleZenMode,
  wakeLockActive,
  wakeLockSupported,
  zenMode
} from '../lib/store'
import { fmtClock, fmtMinutes } from '../lib/format'

const showConfirm = ref(false)

const paused = computed(() => !!active.value?.paused)
const remainMs = computed(() => (active.value ? remainingMsOf(active.value) : 0))
const remainSec = computed(() => Math.ceil(remainMs.value / 1000))
const totalMs = computed(() => (active.value ? active.value.plannedSec * 1000 : 1))
const frac = computed(() => Math.min(1, remainMs.value / totalMs.value))
const fracPercent = computed(() => Math.round(frac.value * 1000) / 10)
const elapsedSec = computed(() => (active.value ? Math.max(0, active.value.plannedSec - remainSec.value) : 0))
const goalText = computed(() => (active.value ? `目标 ${fmtMinutes(active.value.plannedSec)}` : ''))
const confirmMsg = computed(
  () => `已经专注了 ${fmtMinutes(elapsedSec.value)}，还剩 ${fmtMinutes(remainSec.value)} 哦。`
)

// 常亮提示“平时隐身（只一颗安静小太阳）、异常才冒泡”
const wakeWarn = computed(() => {
  if (paused.value || wakeLockActive.value) return null
  if (!wakeLockSupported.value) {
    return {
      text: '不支持常亮',
      clickable: false,
      title: '当前浏览器/模式不支持屏幕唤醒锁（如旧版 iPadOS 的主屏幕模式）。建议改用 Safari 打开，或把系统“自动锁定”临时设为“永不”'
    }
  }
  return {
    text: '未常亮 · 点开启',
    clickable: true,
    title: '屏幕唤醒锁未生效（可能被省电模式限制或刚切回页面）。点我重新申请'
  }
})

function onWakeWarnClick(): void {
  if (wakeWarn.value?.clickable) void acquireWakeLock()
}

function onConfirmEnd(): void {
  showConfirm.value = false
  endEarly()
}
</script>

<template>
  <section v-if="active" class="page timer" :class="{ zen: zenMode }">
    <div class="t-top">
      <span class="t-state">{{ paused ? '已暂停' : '专注中' }}</span>
      <button
        type="button"
        class="mode-btn"
        :title="zenMode ? '切回圆环视图' : '切换为极简专注视图（隐藏圆环，更清爽）'"
        :aria-label="zenMode ? '切回圆环视图' : '切换为极简专注视图'"
        @click="toggleZenMode"
      >{{ zenMode ? '圆环' : '极简' }}</button>
    </div>

    <!-- A：细圆环简洁视图（默认） -->
    <div v-if="!zenMode" class="ring-wrap">
      <TimerRing :remain="frac" :stroke="9" />
      <div class="ring-center">
        <div class="t-clock num">{{ fmtClock(remainSec) }}</div>
        <div class="t-goal">{{ goalText }}</div>
      </div>
    </div>

    <!-- B：极简专注视图 -->
    <div v-else class="zen-center">
      <div class="t-clock zen-clock num">{{ fmtClock(remainSec) }}</div>
      <div class="zen-bar" aria-hidden="true">
        <i class="zen-bar-fill" :style="{ width: fracPercent + '%' }"></i>
      </div>
      <div class="t-goal">{{ goalText }}</div>
    </div>

    <div class="wake-status">
      <span v-if="paused" class="wake-paused">常亮已暂停</span>
      <span v-else-if="wakeLockActive" class="wake-sun" title="屏幕常亮已开启" aria-label="屏幕常亮已开启">
        <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
          <circle cx="12" cy="12" r="4.4" fill="currentColor" />
          <g stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.3 5.3l1.5 1.5M17.2 17.2l1.5 1.5M18.7 5.3l-1.5 1.5M6.8 17.2l-1.5 1.5" />
          </g>
        </svg>
      </span>
      <button
        v-else-if="wakeWarn"
        type="button"
        class="wake-warn"
        :class="{ clickable: wakeWarn.clickable }"
        :title="wakeWarn.title"
        :aria-label="wakeWarn.text"
        @click="onWakeWarnClick"
      >{{ wakeWarn.text }}</button>
    </div>

    <div class="t-actions">
      <button v-if="!paused" type="button" class="btn t-pause-btn" :class="{ zen: zenMode }" @click="pauseTimer">暂停</button>
      <template v-else>
        <button type="button" class="btn t-pause-btn resume" @click="resumeTimer">继续专注</button>
        <button type="button" class="t-end" @click="showConfirm = true">提前结束计时</button>
      </template>
      <button v-if="!paused && !zenMode" type="button" class="t-end" @click="showConfirm = true">提前结束计时</button>
    </div>

    <ConfirmDialog
      :open="showConfirm"
      title="要提前结束计时吗？"
      :message="confirmMsg"
      cancel-text="继续加油"
      confirm-text="确定结束"
      danger
      @cancel="showConfirm = false"
      @confirm="onConfirmEnd"
    >
      <template #icon>🥺</template>
    </ConfirmDialog>
  </section>
</template>

<style scoped>
.timer {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  gap: clamp(6px, 1.4dvh, 16px);
  padding-top: clamp(4px, 1dvh, 12px);
  padding-bottom: clamp(6px, 1.6dvh, 18px);
}

.timer > * {
  flex-shrink: 0;
}

.t-top {
  width: 100%;
  max-width: 340px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.t-state {
  font-size: clamp(12px, 1.8dvh, 14px);
  font-weight: 700;
  color: var(--ink-soft);
  letter-spacing: 1px;
}

.mode-btn {
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--ink-faint);
  background: transparent;
  min-height: 30px;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.mode-btn:active {
  background: var(--tomato-soft);
  color: var(--tomato-dark);
}

.ring-wrap {
  position: relative;
  width: min(70vw, 36dvh, 320px);
  margin: 0 auto;
  flex: 0 0 auto;
}

.ring-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  pointer-events: none;
}

.t-clock {
  font-size: clamp(46px, min(19vw, 10.5dvh), 76px);
  font-weight: 800;
  line-height: 1;
  letter-spacing: -1.5px;
  color: var(--ink);
}

.t-goal {
  font-size: clamp(11.5px, 1.7dvh, 13.5px);
  font-weight: 700;
  color: var(--ink-faint);
}

/* 极简视图 */
.zen-center {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: clamp(10px, 2dvh, 20px);
}

.zen-clock {
  font-size: clamp(56px, min(23vw, 13dvh), 98px);
  letter-spacing: -2px;
}

.zen-bar {
  width: min(48vw, 170px);
  height: 3px;
  border-radius: 999px;
  background: var(--line);
  overflow: hidden;
}

.zen-bar-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--tomato);
  opacity: 0.75;
}

/* 常亮状态槽：固定高度避免正常/异常切换时跳动 */
.wake-status {
  min-height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.wake-sun {
  display: inline-flex;
  color: var(--leaf);
  opacity: 0.85;
}

.wake-paused {
  font-size: 11.5px;
  color: var(--ink-faint);
}

.wake-warn {
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
  background: var(--sun-soft);
  color: #8a5200;
}

.wake-warn.clickable {
  box-shadow: 0 0 0 1.5px #f0c978 inset;
}

.t-actions {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: clamp(4px, 1dvh, 10px);
}

.t-pause-btn {
  width: min(100%, 240px);
  min-height: clamp(46px, 7dvh, 56px);
  font-size: clamp(16px, 2.3dvh, 19px);
  font-weight: 800;
  color: var(--tomato-dark);
  background: var(--tomato-soft);
  box-shadow: 0 4px 0 #f5d2ca;
}

.t-pause-btn:active {
  transform: translateY(3px);
  box-shadow: 0 1px 0 #f5d2ca;
}

.t-pause-btn.resume {
  background: var(--tomato);
  color: #fff;
  box-shadow: 0 4px 0 var(--tomato-dark);
}

/* 极简模式运行时：更克制的描边小暂停键 */
.t-pause-btn.zen {
  width: auto;
  min-width: 140px;
  min-height: 44px;
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-soft);
  background: transparent;
  box-shadow: 0 0 0 1.5px var(--line) inset;
}

.t-pause-btn.zen:active {
  transform: none;
  box-shadow: 0 0 0 1.5px var(--tomato) inset;
}

.t-end {
  min-height: 34px;
  padding: 4px 12px;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--ink-faint);
}

.t-end:active {
  color: var(--tomato-dark);
}

@media (max-height: 560px) {
  .ring-wrap {
    width: min(60vw, 34dvh, 240px);
  }
}
</style>
