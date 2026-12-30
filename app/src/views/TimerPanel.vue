<script setup lang="ts">
import { computed, ref } from 'vue'
import TimerRing from '../components/TimerRing.vue'
import Mascot from '../components/Mascot.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import { active, acquireWakeLock, endEarly, pauseTimer, remainingMsOf, resumeTimer, wakeLockActive, wakeLockSupported } from '../lib/store'
import { fmtClock, fmtMinutes } from '../lib/format'

const showConfirm = ref(false)

const paused = computed(() => !!active.value?.paused)
const remainMs = computed(() => (active.value ? remainingMsOf(active.value) : 0))
const remainSec = computed(() => Math.ceil(remainMs.value / 1000))
const totalMs = computed(() => (active.value ? active.value.plannedSec * 1000 : 1))
const frac = computed(() => Math.min(1, remainMs.value / totalMs.value))
const elapsedSec = computed(() => (active.value ? Math.max(0, active.value.plannedSec - remainSec.value) : 0))
const goalText = computed(() => (active.value ? `目标 ${fmtMinutes(active.value.plannedSec)}` : ''))
const confirmMsg = computed(
  () => `已经专注了 ${fmtMinutes(elapsedSec.value)}，还剩 ${fmtMinutes(remainSec.value)} 哦。`
)
const tipText = computed(() =>
  paused.value ? '休息一下，想继续的时候点“继续专注”～' : '保持屏幕亮着，到点会叮咚提醒你哦～'
)
const wakeChip = computed(() => {
  if (paused.value) return { cls: 'off', text: '⏸ 暂停时不常亮', clickable: false, title: '计时暂停后已释放屏幕常亮' }
  if (!wakeLockSupported.value) {
    return {
      cls: 'warn',
      text: '此设备不支持常亮',
      clickable: false,
      title: '当前浏览器/模式不支持屏幕唤醒锁（如旧版 iPadOS 的主屏幕模式）。建议改用 Safari 打开，或把系统“自动锁定”临时设为“永不”'
    }
  }
  if (wakeLockActive.value) {
    return { cls: 'on', text: '🌞 屏幕常亮中', clickable: false, title: '屏幕唤醒锁已生效，计时期间不会自动熄屏' }
  }
  return {
    cls: 'warn',
    text: '未常亮 · 点我开启',
    clickable: true,
    title: '屏幕唤醒锁未生效（可能被省电模式限制或刚切回页面）。点我重新申请'
  }
})

function onWakeChipClick(): void {
  if (wakeChip.value.clickable) void acquireWakeLock()
}

function onConfirmEnd(): void {
  showConfirm.value = false
  endEarly()
}
</script>

<template>
  <section v-if="active" class="page timer">
    <div class="t-head">
      <span class="t-chip" :class="{ paused }">
        <i class="dot" aria-hidden="true"></i>
        {{ paused ? '已暂停' : '专注中…' }}
      </span>
      <button
        v-if="wakeChip.clickable"
        type="button"
        class="wake-chip warn as-btn"
        :title="wakeChip.title"
        aria-label="屏幕常亮未生效，点此重新开启"
        @click="onWakeChipClick"
      >{{ wakeChip.text }}</button>
      <span v-else class="wake-chip" :class="wakeChip.cls" :title="wakeChip.title">{{ wakeChip.text }}</span>
    </div>

    <div class="ring-wrap">
      <TimerRing :remain="frac" />
      <div class="ring-center">
        <div class="t-clock num">{{ fmtClock(remainSec) }}</div>
        <div class="t-goal">{{ goalText }}</div>
      </div>
      <div class="mascot-float" :class="{ still: paused }">
        <Mascot :mood="paused ? 'pause' : 'focus'" />
      </div>
    </div>

    <p class="t-tip">{{ tipText }}</p>

    <div class="t-actions">
      <button v-if="paused" type="button" class="btn btn-primary t-main" @click="resumeTimer">继续专注</button>
      <button v-else type="button" class="btn btn-sun t-main" @click="pauseTimer">暂停一下</button>
      <button type="button" class="btn btn-ghost t-end" @click="showConfirm = true">提前结束计时</button>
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
.timer > * {
  flex-shrink: 0;
}

.timer {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  gap: clamp(4px, 1.2dvh, 16px);
  padding-top: clamp(2px, 0.8dvh, 10px);
  padding-bottom: clamp(4px, 1dvh, 12px);
}

.t-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.wake-chip {
  display: inline-flex;
  align-items: center;
  padding: clamp(4px, 0.8dvh, 6px) 10px;
  border-radius: 999px;
  font-size: clamp(11px, 1.6dvh, 12.5px);
  font-weight: 700;
  line-height: 1.3;
}

.wake-chip.on {
  background: var(--leaf-soft);
  color: #1f7a50;
}

.wake-chip.warn {
  background: var(--sun-soft);
  color: #8a5200;
}

.wake-chip.off {
  background: #f3ece6;
  color: var(--ink-soft);
}

.wake-chip.as-btn {
  box-shadow: 0 0 0 1.5px #f0c978 inset;
}

.t-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: clamp(5px, 1dvh, 7px) clamp(12px, 2dvh, 16px);
  border-radius: 999px;
  background: var(--tomato-soft);
  color: var(--tomato-dark);
  font-size: clamp(12.5px, 1.8dvh, 14px);
  font-weight: 800;
  letter-spacing: 0.5px;
}

.t-chip .dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--tomato);
  animation: pulse 1.4s ease-in-out infinite;
}

.t-chip.paused {
  background: var(--sun-soft);
  color: #8a5200;
}

.t-chip.paused .dot {
  background: var(--sun);
  animation: none;
}

@keyframes pulse {
  0%,
  100% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(1.5);
    opacity: 0.5;
  }
}

.ring-wrap {
  position: relative;
  width: min(80vw, 42dvh, 360px);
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
  gap: 4px;
  pointer-events: none;
}

.t-clock {
  font-size: clamp(46px, min(19vw, 10dvh), 78px);
  font-weight: 800;
  line-height: 1;
  letter-spacing: -1px;
  color: var(--ink);
}

.t-goal {
  font-size: clamp(12px, 1.7dvh, 14px);
  font-weight: 700;
  color: var(--ink-soft);
}

.mascot-float {
  position: absolute;
  right: -8px;
  bottom: -12px;
  width: clamp(68px, 12.5dvh, 104px);
  transform: rotate(6deg);
  filter: drop-shadow(0 6px 10px rgba(176, 118, 88, 0.22));
  animation: bob 2.6s ease-in-out infinite;
}

.mascot-float.still {
  animation: none;
  transform: rotate(0deg);
}

@keyframes bob {
  0%,
  100% {
    transform: rotate(6deg) translateY(0);
  }
  50% {
    transform: rotate(3deg) translateY(-6px);
  }
}

.t-tip {
  margin-top: 0;
  padding: 0 12px;
  text-align: center;
  font-size: clamp(11.5px, 1.8dvh, 13.5px);
  color: var(--ink-soft);
  line-height: 1.45;
}

.t-actions {
  width: 100%;
  max-width: 320px;
  margin-top: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: clamp(6px, 1.3dvh, 12px);
}

.t-main {
  width: 100%;
  min-height: clamp(48px, 7.8dvh, 66px);
  font-size: clamp(17px, 2.5dvh, 21px);
}

.t-end {
  min-height: clamp(38px, 5.8dvh, 46px);
  font-size: clamp(13px, 1.9dvh, 15px);
}
</style>
