<script setup lang="ts">
import { computed, ref } from 'vue'
import Mascot from '../components/Mascot.vue'
import EvalPicker from '../components/EvalPicker.vue'
import { finishEvaluation, pendingDone, soundOn } from '../lib/store'
import { playChime, unlockAudio, vibrate } from '../lib/sound'
import { fmtMinutes } from '../lib/format'
import { useModalFocus } from '../lib/useModalFocus'

const score = ref<number | null>(null)
const d = computed(() => pendingDone.value)
const doneRef = ref<HTMLElement | null>(null)
const skipBtnRef = ref<HTMLButtonElement | null>(null)
useModalFocus(
  () => !!pendingDone.value,
  doneRef,
  skipBtnRef,
  () => skip(),
)

const COLORS = ['#FF6F61', '#FFB83E', '#4FBE86', '#5BA9EE', '#9A7DF2', '#FF8FA3']
const confetti = Array.from({ length: 18 }, (_, i) => ({
  left: Math.round(Math.random() * 96) + 2,
  delay: +(Math.random() * 1.6).toFixed(2),
  dur: +(2.6 + Math.random() * 1.8).toFixed(2),
  color: COLORS[i % COLORS.length],
  size: Math.round(8 + Math.random() * 8),
  round: i % 2 === 0
}))

const title = computed(() => (d.value?.completed ? '叮咚！完成啦！' : '先休息一下～'))
const sub = computed(() => {
  if (!d.value) return ''
  return d.value.completed ? `专注了 ${fmtMinutes(d.value.plannedSec)}` : `这次专注了 ${fmtMinutes(d.value.actualSec)}`
})

function submit(): void {
  finishEvaluation(score.value)
}

function skip(): void {
  finishEvaluation(null)
}

/** 点一下番茄小人可以再听一次提示音（后台唤醒导致首次铃声未解锁时也能手动听/测音） */
function replayChime(): void {
  unlockAudio()
  if (!soundOn.value) return
  void playChime(d.value?.completed ? 'done' : 'rest')
  vibrate(80)
}
</script>

<template>
  <div v-if="d" ref="doneRef" class="done" role="dialog" aria-modal="true" aria-label="计时结束">
    <div class="confetti" aria-hidden="true">
      <i
        v-for="(c, i) in confetti"
        :key="i"
        class="confetti-bit"
        :class="{ round: c.round }"
        :style="{
          left: c.left + '%',
          width: c.size + 'px',
          height: c.round ? c.size + 'px' : c.size * 0.55 + 'px',
          background: c.color,
          animationDelay: c.delay + 's',
          animationDuration: c.dur + 's'
        }"
      />
    </div>

    <div class="done-body">
      <button type="button" class="done-mascot-btn" aria-label="点我播放提示音" title="点我再听一次" @click="replayChime">
        <div class="done-mascot">
          <Mascot :mood="d.completed ? 'happy' : 'rest'" />
        </div>
      </button>
      <div class="done-kicker">{{ title }}</div>
      <h2 class="done-sub">{{ sub }}</h2>

      <div class="bubble">
        <p>{{ d.encouragement }}</p>
      </div>

      <div v-if="d.completed" class="tomato-get">🍅 收获番茄 +1</div>

      <div class="eval-block">
        <p class="eval-q">刚才的表现怎么样呀？</p>
        <p class="eval-q2">选一个最像你的小表情吧</p>
        <EvalPicker v-model="score" />
      </div>

      <button type="button" class="btn btn-primary done-btn" :disabled="score === null" @click="submit">就选它！</button>
      <button type="button" class="btn btn-ghost done-skip" ref="skipBtnRef" @click="skip">先不评价</button>
    </div>
  </div>
</template>

<style scoped>
.done {
  position: fixed;
  inset: 0;
  z-index: 60;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  background: radial-gradient(circle at 50% 0%, #fff3e4 0%, var(--bg) 55%);
  padding:
    calc(clamp(8px, 1.6dvh, 20px) + env(safe-area-inset-top, 0px))
    18px
    calc(clamp(8px, 1.8dvh, 26px) + env(safe-area-inset-bottom, 0px));
}

/* 结束页占满一屏：正常尺寸用 space-between 舒展铺满且不滚动，极矮屏内容自然增高在本容器内兜底滚动 */
.done-body {
  position: relative;
  z-index: 2;
  width: 100%;
  max-width: 440px;
  min-height: 100%;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  gap: clamp(4px, 1dvh, 12px);
  text-align: center;
}

.done-body > * {
  flex-shrink: 0;
}

.done-mascot-btn {
  display: inline-flex;
  justify-content: center;
  cursor: pointer;
}

.done-mascot {
  width: clamp(64px, 14dvh, 124px);
  animation: cheer 1.1s ease-in-out infinite;
}

@keyframes cheer {
  0%,
  100% {
    transform: rotate(-5deg) translateY(0);
  }
  50% {
    transform: rotate(5deg) translateY(-8px);
  }
}

.done-kicker {
  padding: clamp(3px, 0.6dvh, 6px) 16px;
  border-radius: 999px;
  background: var(--tomato);
  color: #fff;
  font-size: clamp(12.5px, 1.9dvh, 15px);
  font-weight: 800;
  letter-spacing: 1px;
  line-height: 1.3;
  box-shadow: 0 4px 0 var(--tomato-dark);
}

.done-sub {
  font-size: clamp(20px, 3.2dvh, 28px);
  font-weight: 800;
  line-height: 1.2;
  letter-spacing: 0.5px;
}

.bubble {
  position: relative;
  width: 100%;
  padding: clamp(10px, 1.8dvh, 18px) clamp(14px, 4vw, 20px);
  border-radius: 20px;
  background: #fff;
  box-shadow: var(--shadow-card);
}

.bubble::before {
  content: "";
  position: absolute;
  top: -7px;
  left: 50%;
  width: 16px;
  height: 16px;
  background: #fff;
  border-radius: 4px;
  transform: translateX(-50%) rotate(45deg);
}

.bubble p {
  position: relative;
  font-size: clamp(14px, 2.3dvh, 19px);
  font-weight: 700;
  line-height: 1.4;
  color: var(--ink);
}

.tomato-get {
  padding: 3px 12px;
  border-radius: 999px;
  background: var(--leaf-soft);
  color: #1f7a50;
  font-size: clamp(11.5px, 1.7dvh, 13.5px);
  font-weight: 800;
  line-height: 1.3;
}

.eval-block {
  width: 100%;
}

.eval-q {
  font-size: clamp(14px, 2.1dvh, 18px);
  line-height: 1.3;
}

.eval-q2 {
  margin: 2px 0 clamp(6px, 1.2dvh, 14px);
  font-size: clamp(11px, 1.6dvh, 13px);
  line-height: 1.3;
  color: var(--ink-soft);
}

/* 通过 :deep 覆盖子组件内部尺寸，让评分选项在矮屏也更紧凑 */
.eval-block :deep(.eval-item) {
  padding: clamp(6px, 1.2dvh, 12px) 4px clamp(5px, 1dvh, 10px);
  gap: clamp(3px, 0.7dvh, 6px);
}

.eval-block :deep(.eval-emoji) {
  font-size: clamp(24px, 4.2dvh, 34px);
}

.eval-block :deep(.eval-label) {
  font-size: clamp(11px, 1.6dvh, 12.5px);
}

.done-btn {
  width: 100%;
  max-width: 320px;
  min-height: clamp(44px, 7.4dvh, 62px);
  font-size: clamp(16px, 2.5dvh, 20px);
}

.done-skip {
  min-height: clamp(30px, 4.8dvh, 44px);
  padding: 0 12px;
  font-size: clamp(12.5px, 1.8dvh, 15px);
}

.done-btn:focus-visible,
.done-skip:focus-visible {
  outline: 3px solid var(--tomato);
  outline-offset: 3px;
}

.done :deep(.eval-item:focus-visible) {
  outline: 3px solid var(--tomato);
  outline-offset: 2px;
}

.confetti {
  position: fixed;
  inset: 0;
  z-index: 1;
  overflow: hidden;
  pointer-events: none;
}

.confetti-bit {
  position: absolute;
  top: -20px;
  border-radius: 3px;
  opacity: 0;
  animation-name: fall;
  animation-timing-function: linear;
  animation-iteration-count: 1;
  animation-fill-mode: forwards;
}

.confetti-bit.round {
  border-radius: 50%;
}

@keyframes fall {
  0% {
    transform: translateY(-10vh) rotate(0deg);
    opacity: 0;
  }
  8% {
    opacity: 1;
  }
  85% {
    opacity: 1;
  }
  100% {
    transform: translateY(105vh) rotate(540deg);
    opacity: 0;
  }
}

/* 可视高度 <=680px（手机浏览器展开地址栏/工具栏常见高度）：收紧吉祥物与页边距 */
@media (max-height: 680px) {
  .done {
    padding-top: calc(6px + env(safe-area-inset-top, 0px));
    padding-bottom: calc(6px + env(safe-area-inset-bottom, 0px));
  }
  .done-body {
    gap: clamp(3px, 0.8dvh, 8px);
  }
  .done-mascot {
    width: 54px;
  }
  .bubble {
    padding: 8px 14px;
  }
  .bubble p {
    line-height: 1.35;
  }
  .eval-q2 {
    margin-bottom: 4px;
  }
  .eval-block :deep(.eval-item) {
    padding: 5px 4px 4px;
  }
}

/* 极矮屏（如横屏/小窗）：进一步缩小吉祥物与次级间距，仍放不下时由 .done 单容器滚动兜底 */
@media (max-height: 520px) {
  .done-mascot {
    width: 48px;
  }
  .eval-q2 {
    margin-bottom: 4px;
  }
}
</style>
