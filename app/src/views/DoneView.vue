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
      <button type="button" class="btn btn-ghost" ref="skipBtnRef" @click="skip">先不评价</button>
    </div>
  </div>
</template>

<style scoped>
.done {
  position: fixed;
  inset: 0;
  z-index: 60;
  overflow-y: auto;
  background: radial-gradient(circle at 50% 0%, #fff3e4 0%, var(--bg) 55%);
  padding: calc(20px + env(safe-area-inset-top, 0px)) 18px calc(26px + env(safe-area-inset-bottom, 0px));
}

.done-body {
  position: relative;
  z-index: 2;
  width: 100%;
  max-width: 440px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  animation: rise 0.4s cubic-bezier(0.2, 1.2, 0.4, 1) both;
}

@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(26px) scale(0.96);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.done-mascot-btn {
  display: inline-flex;
  justify-content: center;
  cursor: pointer;
}

.done-mascot {
  width: 128px;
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
  margin-top: 8px;
  padding: 6px 18px;
  border-radius: 999px;
  background: var(--tomato);
  color: #fff;
  font-size: 15px;
  font-weight: 800;
  letter-spacing: 1px;
  box-shadow: 0 4px 0 var(--tomato-dark);
}

.done-sub {
  margin-top: 12px;
  font-size: 28px;
  font-weight: 800;
  letter-spacing: 0.5px;
}

.bubble {
  position: relative;
  margin-top: 16px;
  width: 100%;
  padding: 18px 20px;
  border-radius: 24px;
  background: #fff;
  box-shadow: var(--shadow-card);
}

.bubble::before {
  content: "";
  position: absolute;
  top: -9px;
  left: 50%;
  width: 20px;
  height: 20px;
  background: #fff;
  border-radius: 5px;
  transform: translateX(-50%) rotate(45deg);
}

.bubble p {
  position: relative;
  font-size: 19px;
  font-weight: 700;
  line-height: 1.6;
  color: var(--ink);
}

.tomato-get {
  margin-top: 12px;
  padding: 5px 14px;
  border-radius: 999px;
  background: var(--leaf-soft);
  color: #1f7a50;
  font-size: 13.5px;
  font-weight: 800;
}

.eval-block {
  width: 100%;
  margin-top: 22px;
}

.eval-q {
  font-size: 18px;
  font-weight: 800;
}

.eval-q2 {
  margin: 4px 0 14px;
  font-size: 13px;
  color: var(--ink-soft);
}

.done-btn {
  width: 100%;
  max-width: 320px;
  margin-top: 22px;
  min-height: 62px;
  font-size: 20px;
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
</style>
