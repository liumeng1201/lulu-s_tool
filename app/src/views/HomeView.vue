<script setup lang="ts">
import { computed } from 'vue'
import Mascot from '../components/Mascot.vue'
import { customMin, nowTick, startTimer, todayStats } from '../lib/store'
import { fmtDuration } from '../lib/format'

const emit = defineEmits<{ (e: 'open-history'): void }>()

const PRESETS = [
  { min: 5, tone: 'sun' },
  { min: 10, tone: 'leaf' },
  { min: 15, tone: 'sky' },
  { min: 20, tone: 'grape' },
  { min: 25, tone: 'tomato' },
  { min: 30, tone: 'sun' }
] as const

const greeting = computed(() => {
  void nowTick.value // 订阅时钟心跳，跨小时/跨时段自动刷新问候语
  const h = new Date().getHours()
  if (h < 5) return '夜深啦，该睡觉觉喽～'
  if (h < 11) return '早上好呀，今天也要加油哦！'
  if (h < 14) return '中午好呀，吃饱了再出发！'
  if (h < 18) return '下午好呀，今天想做什么呢？'
  return '晚上好呀，写完作业就轻松啦！'
})

const todayLabel = computed(() => {
  const t = todayStats.value
  if (t.count === 0) return '今天还没开始，快来收番茄吧！'
  return `今天已专注 ${t.count} 次 · ${fmtDuration(t.focusSec)}`
})

function bump(delta: number): void {
  customMin.value = Math.min(90, Math.max(1, Math.round(customMin.value) + delta))
}

function start(sec: number, source: 'quick' | 'custom' = 'quick'): void {
  startTimer(sec, source)
}

function startCustom(): void {
  start(Math.min(90, Math.max(1, Math.round(customMin.value))) * 60, 'custom')
}
</script>

<template>
  <section class="page home">
    <!-- 工具标题行：左侧工具名，右侧进入独立的计时记录页 -->
    <div class="pomo-head">
      <h2>🍅 番茄钟</h2>
      <button type="button" class="hist-link" @click="emit('open-history')">计时记录 ›</button>
    </div>

    <!-- 问候卡片 -->
    <div class="hello card">
      <div class="hello-mascot">
        <Mascot mood="idle" />
      </div>
      <div class="hello-text">
        <p class="hello-hi">{{ greeting }}</p>
        <div class="hello-stat">🍅 {{ todayLabel }}</div>
      </div>
    </div>

    <!-- 快速计时 -->
    <div class="sec-head">
      <h2>快速开始</h2>
      <span class="sec-hint">点一下，马上开始</span>
    </div>
    <div class="presets">
      <button
        v-for="p in PRESETS"
        :key="p.min"
        type="button"
        class="preset"
        :class="'t-' + p.tone"
        :aria-label="`开始 ${p.min} 分钟计时`"
        @click="start(p.min * 60)"
      >
        <span class="p-num num">{{ p.min }}</span>
        <span class="p-unit">分钟</span>
      </button>
    </div>

    <!-- 自定义计时 -->
    <div class="sec-head">
      <h2>自定义计时</h2>
      <span class="sec-hint">1–90 分钟都可以</span>
    </div>
    <div class="custom card">
      <div class="stepper">
        <button type="button" class="step-btn" aria-label="减少一分钟" @click="bump(-1)">−</button>
        <div class="step-val">
          <span class="num">{{ customMin }}</span>
          <small>分钟</small>
        </div>
        <button type="button" class="step-btn plus" aria-label="增加一分钟" @click="bump(1)">+</button>
      </div>
      <div class="slider-wrap">
        <input
          v-model.number="customMin"
          class="slider"
          type="range"
          min="1"
          max="90"
          step="1"
          aria-label="自定义分钟数"
        />
        <div class="ticks" aria-hidden="true">
          <span>1</span><span>30</span><span>60</span><span>90</span>
        </div>
      </div>
      <button type="button" class="btn btn-primary start-btn" @click="startCustom">开始专注</button>
    </div>

    <p class="foot-tip">计时时屏幕会一直亮着，时间到了会叮咚提醒你哦～</p>
  </section>
</template>

<style scoped>
.home > * {
  flex-shrink: 0;
}

.home {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: clamp(4px, 1.1dvh, 14px);
  padding-top: clamp(2px, 0.6dvh, 8px);
  padding-bottom: clamp(10px, 1.4dvh, 14px);
}

/* 标题行：左「🍅 番茄钟」+ 右「计时记录」胶囊按钮 */
.pomo-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 2px 0 4px;
}

.pomo-head h2 {
  font-size: clamp(18px, 2.5dvh, 22px);
  font-weight: 800;
  letter-spacing: 0.5px;
  line-height: 1.25;
}

.hist-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: clamp(32px, 4.6dvh, 38px);
  padding: 0 clamp(11px, 1.8dvh, 15px);
  border-radius: 999px;
  background: #fff;
  box-shadow:
    0 0 0 1.5px var(--line) inset,
    0 2px 0 #f0dfd3;
  color: var(--tomato-dark);
  font-size: clamp(12px, 1.7dvh, 13.5px);
  font-weight: 800;
  line-height: 1;
  white-space: nowrap;
  transition: transform 0.08s ease, box-shadow 0.08s ease;
}

.hist-link:active {
  transform: translateY(2px);
  box-shadow: 0 0 0 1.5px var(--line) inset;
}

/* 问候卡 */
.hello {
  display: flex;
  align-items: center;
  gap: clamp(10px, 2.5vw, 14px);
  padding: clamp(9px, 1.7dvh, 16px) 16px clamp(9px, 1.7dvh, 16px) 14px;
  background: linear-gradient(135deg, #fff 0%, #fff6ec 100%);
}

.hello-mascot {
  flex: 0 0 clamp(48px, 9.2dvh, 76px);
  width: clamp(48px, 9.2dvh, 76px);
  animation: floaty 3.2s ease-in-out infinite;
}

@keyframes floaty {
  0%,
  100% {
    transform: translateY(0) rotate(-3deg);
  }
  50% {
    transform: translateY(-5px) rotate(3deg);
  }
}

.hello-hi {
  font-size: clamp(13px, 1.95dvh, 15.5px);
  font-weight: 800;
  line-height: 1.4;
}

.hello-stat {
  display: inline-block;
  margin-top: clamp(4px, 0.9dvh, 8px);
  padding: clamp(3px, 0.7dvh, 5px) 11px;
  border-radius: 999px;
  background: var(--tomato-soft);
  color: var(--tomato-dark);
  font-size: clamp(11px, 1.55dvh, 12.5px);
  font-weight: 700;
}

/* 小节标题 */
.sec-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin: 0 4px clamp(4px, 0.9dvh, 12px);
}

.sec-head h2 {
  font-size: clamp(15.5px, 2.2dvh, 18px);
  font-weight: 800;
  letter-spacing: 0.5px;
}

.sec-hint {
  font-size: clamp(11px, 1.6dvh, 12.5px);
  color: var(--ink-faint);
  font-weight: 600;
}

/* 快速按钮 */
.presets {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: clamp(7px, 1.5dvh, 12px);
}

.preset {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  height: clamp(52px, 9.6dvh, 86px);
  border-radius: clamp(16px, 3dvh, 24px);
  transition: transform 0.08s ease, box-shadow 0.08s ease;
}

.preset:active {
  transform: translateY(4px);
}

.p-num {
  font-size: clamp(24px, 4.1dvh, 32px);
  font-weight: 800;
  line-height: 1;
}

.p-unit {
  font-size: clamp(10.5px, 1.6dvh, 12.5px);
  font-weight: 700;
  opacity: 0.75;
}

.t-sun {
  color: #8a5200;
  background: var(--sun-soft);
  box-shadow: 0 5px 0 #f4d492;
}

.t-sun:active {
  box-shadow: 0 1px 0 #f4d492;
}

.t-leaf {
  color: #1f7a50;
  background: var(--leaf-soft);
  box-shadow: 0 5px 0 #a9e2c4;
}

.t-leaf:active {
  box-shadow: 0 1px 0 #a9e2c4;
}

.t-sky {
  color: #1f6db8;
  background: var(--sky-soft);
  box-shadow: 0 5px 0 #b3d9f7;
}

.t-sky:active {
  box-shadow: 0 1px 0 #b3d9f7;
}

/* 25 分钟同样采用柔和糖果色，与其余 5 个快速预设保持一致，不抢「开始专注」主按钮的视觉 */
.t-tomato {
  color: #b23a2e;
  background: var(--tomato-soft);
  box-shadow: 0 5px 0 #f2b4ab;
}

.t-tomato:active {
  box-shadow: 0 1px 0 #f2b4ab;
}

.t-grape {
  color: #5a3cc0;
  background: var(--grape-soft);
  box-shadow: 0 5px 0 #cbbaf8;
}

.t-grape:active {
  box-shadow: 0 1px 0 #cbbaf8;
}

/* 自定义计时 */
.custom {
  padding: clamp(10px, 2dvh, 18px) 16px clamp(11px, 2.2dvh, 20px);
}

.stepper {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.step-btn {
  flex: 0 0 auto;
  width: clamp(44px, 8dvh, 62px);
  height: clamp(44px, 8dvh, 62px);
  border-radius: 50%;
  font-size: clamp(24px, 4.4dvh, 34px);
  font-weight: 700;
  line-height: 1;
  color: var(--ink);
  background: #fff;
  box-shadow: 0 0 0 2.5px var(--line) inset, 0 5px 0 #efe0d5;
  transition: transform 0.08s ease, box-shadow 0.08s ease;
}

.step-btn:active {
  transform: translateY(4px);
  box-shadow: 0 0 0 2.5px var(--line) inset, 0 1px 0 #efe0d5;
}

.step-btn.plus {
  color: #fff;
  background: var(--tomato);
  box-shadow: 0 5px 0 var(--tomato-dark);
}

.step-btn.plus:active {
  box-shadow: 0 1px 0 var(--tomato-dark);
}

.step-val {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.step-val .num {
  font-size: clamp(36px, 6.8dvh, 56px);
  font-weight: 800;
  line-height: 1;
  letter-spacing: -1px;
}

.step-val small {
  font-size: clamp(12px, 1.85dvh, 15px);
  font-weight: 700;
  color: var(--ink-soft);
}

.slider-wrap {
  margin-top: clamp(8px, 1.8dvh, 16px);
}

.slider {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: clamp(26px, 4dvh, 34px);
  background: transparent;
  direction: ltr;
}

.slider::-webkit-slider-runnable-track {
  height: 12px;
  border-radius: 999px;
  background: var(--tomato-soft);
}

.slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: clamp(26px, 4dvh, 34px);
  height: clamp(26px, 4dvh, 34px);
  margin-top: calc((12px - clamp(26px, 4dvh, 34px)) / 2);
  border-radius: 50%;
  background: var(--tomato);
  border: 4px solid #fff;
  box-shadow: 0 3px 8px rgba(223, 84, 71, 0.35);
}

.slider::-moz-range-track {
  height: 12px;
  border-radius: 999px;
  background: var(--tomato-soft);
}

.slider::-moz-range-thumb {
  width: clamp(22px, 3.4dvh, 28px);
  height: clamp(22px, 3.4dvh, 28px);
  border-radius: 50%;
  background: var(--tomato);
  border: 4px solid #fff;
  box-shadow: 0 3px 8px rgba(223, 84, 71, 0.35);
}

.ticks {
  display: flex;
  justify-content: space-between;
  margin-top: 1px;
  padding: 0 2px;
  font-size: clamp(10px, 1.45dvh, 11.5px);
  font-weight: 600;
  color: var(--ink-faint);
}

.start-btn {
  width: 100%;
  margin-top: clamp(8px, 1.8dvh, 16px);
  min-height: clamp(46px, 7.2dvh, 60px);
  font-size: clamp(16px, 2.4dvh, 20px);
}

.foot-tip {
  margin: 0 6px;
  text-align: center;
  font-size: clamp(10.5px, 1.55dvh, 12.5px);
  color: var(--ink-faint);
  line-height: 1.45;
}

/* 中等高度视口（如 1280×800 桌面窗口）：略收紧块间距，抵消标题行占用的高度，保持一屏不滚动 */
@media (max-height: 820px) {
  .home {
    gap: clamp(4px, 0.8dvh, 9px);
  }
}

/* 可视高度较矮的手机浏览器（地址栏占用后常见 640~680px）：压缩间距，保证一屏 */
@media (max-height: 680px) {
  .home {
    gap: clamp(2px, 0.5dvh, 5px);
    padding-top: 2px;
    padding-bottom: 8px;
  }
  .pomo-head h2 {
    font-size: 18px;
  }
  .hist-link {
    height: 30px;
    padding: 0 10px;
    font-size: 12px;
  }
  .preset {
    height: clamp(48px, 9dvh, 66px);
  }
  .sec-head {
    margin-bottom: clamp(3px, 0.7dvh, 6px);
  }
  .custom {
    padding-top: 9px;
    padding-bottom: 10px;
  }
}

/* 特别矮的屏幕（如手机横屏或小屏手机）进一步压缩，仍保证按钮可点 */
@media (max-height: 640px) {
  .preset {
    height: clamp(46px, 8.6dvh, 58px);
  }
  .step-btn {
    width: 44px;
    height: 44px;
    font-size: 24px;
  }
  .step-val .num {
    font-size: 34px;
  }
  .hello-mascot {
    flex-basis: 46px;
    width: 46px;
  }
  .custom {
    padding: 9px 14px 10px;
  }
  .start-btn {
    min-height: 44px;
  }
}
</style>
