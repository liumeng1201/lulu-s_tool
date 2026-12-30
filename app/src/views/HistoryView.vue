<script setup lang="ts">
import { computed, ref } from 'vue'
import Mascot from '../components/Mascot.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import EvalPicker from '../components/EvalPicker.vue'
import { deleteSession, dayTick, pendingCount, sessions, setEvaluation, syncState, todayStats, weekStats } from '../lib/store'
import { fmtDayLabel, fmtDuration, fmtMinutes, fmtTimeOfDay, startOfDay } from '../lib/format'
import { EVAL_MAP } from '../lib/eval'
import type { Session } from '../types'

const emit = defineEmits<{ (e: 'go-home'): void }>()

type Filter = 'all' | 'done' | 'undone'
const filter = ref<Filter>('all')
const toDelete = ref<Session | null>(null)
const toEval = ref<Session | null>(null)
const evalDraft = ref<number | null>(null)

const counts = computed(() => {
  let done = 0
  for (const s of sessions.value) if (s.completed) done += 1
  return { all: sessions.value.length, done, undone: sessions.value.length - done }
})

const filtered = computed(() => {
  const list = sessions.value
  if (filter.value === 'done') return list.filter((s) => s.completed)
  if (filter.value === 'undone') return list.filter((s) => !s.completed)
  return list
})

const groups = computed(() => {
  void dayTick.value // 跨午夜自动刷新“今天 / 昨天”分组标题（按天触发，避免每秒重算）
  const out: Array<{ key: number; label: string; items: Session[] }> = []
  for (const s of filtered.value) {
    const key = startOfDay(s.startedAt)
    const last = out[out.length - 1]
    if (last && last.key === key) last.items.push(s)
    else out.push({ key, label: fmtDayLabel(s.startedAt), items: [s] })
  }
  return out
})

const offlineNote = computed(() => {
  if (syncState.value === 'offline') return '现在没联网，记录先存在本机，联网后会自动同步'
  if (syncState.value === 'error' && pendingCount.value > 0) return '同步出了点问题，记录已保存在本机，会自动重试'
  if (syncState.value === 'syncing') return '正在同步…'
  return ''
})

const TABS: Array<{ key: Filter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'done', label: '已完成' },
  { key: 'undone', label: '未完成' }
]

function evalOf(score: number | null) {
  return score ? EVAL_MAP[score] : null
}

function confirmDelete(): void {
  if (toDelete.value) deleteSession(toDelete.value.id)
  toDelete.value = null
}

function openEval(s: Session): void {
  toEval.value = s
  evalDraft.value = s.evaluation
}

function confirmEval(): void {
  if (toEval.value && evalDraft.value != null) {
    setEvaluation(toEval.value.id, evalDraft.value)
  }
  toEval.value = null
}
</script>

<template>
  <section class="page history">
    <header class="h-head">
      <button type="button" class="h-back" @click="emit('go-home')">
        <span aria-hidden="true">‹</span> 返回番茄钟
      </button>
      <h2>我的计时记录</h2>
      <p>每一次专注都算数！</p>
    </header>

    <div class="h-stats">
      <div class="h-stat today">
        <span class="s-label">今天</span>
        <span class="s-main"><b class="num">{{ todayStats.count }}</b> 次</span>
        <span class="s-sub">专注 {{ fmtDuration(todayStats.focusSec) }}</span>
      </div>
      <div class="h-stat week">
        <span class="s-label">这一周</span>
        <span class="s-main"><b class="num">{{ weekStats.count }}</b> 次</span>
        <span class="s-sub">专注 {{ fmtDuration(weekStats.focusSec) }}</span>
      </div>
    </div>

    <p v-if="offlineNote" class="h-offline">{{ offlineNote }}</p>

    <div class="seg" role="tablist" aria-label="筛选记录">
      <button
        v-for="t in TABS"
        :key="t.key"
        type="button"
        class="seg-btn"
        :class="{ on: filter === t.key }"
        role="tab"
        :aria-selected="filter === t.key"
        @click="filter = t.key"
      >
        {{ t.label }}<span class="seg-num">{{ t.key === 'all' ? counts.all : t.key === 'done' ? counts.done : counts.undone }}</span>
      </button>
    </div>

    <!-- 空状态 -->
    <div v-if="counts.all === 0" class="empty card">
      <div class="empty-mascot"><Mascot mood="idle" /></div>
      <p class="empty-title">还没有计时记录哦</p>
      <p class="empty-sub">去收第一颗番茄吧！</p>
      <button type="button" class="btn btn-primary empty-btn" @click="emit('go-home')">去开始计时</button>
    </div>
    <div v-else-if="filtered.length === 0" class="empty-mini">
      <p>这个分类下还没有记录～</p>
    </div>

    <!-- 按天分组 -->
    <template v-else>
      <div v-for="g in groups" :key="g.key" class="day">
        <div class="day-head">
          <span class="day-label">{{ g.label }}</span>
          <span class="day-count">{{ g.items.length }} 次</span>
        </div>
        <ul class="items">
          <li v-for="s in g.items" :key="s.id" class="item card">
            <span class="i-icon" :class="s.completed ? 'ok' : 'stop'" aria-hidden="true">{{ s.completed ? '🍅' : '⏳' }}</span>
            <div class="i-main">
              <div class="i-title">
                专注 {{ fmtMinutes(s.plannedSec) }}
                <span class="tag" :class="s.completed ? 'ok' : 'stop'">{{ s.completed ? '已完成' : '提前结束' }}</span>
              </div>
              <div class="i-sub">
                {{ fmtTimeOfDay(s.startedAt) }} – {{ fmtTimeOfDay(s.endedAt) }} · 实际 {{ fmtMinutes(s.actualSec) }}
              </div>
            </div>
            <div class="i-side">
              <button
                v-if="evalOf(s.evaluation)"
                type="button"
                class="i-eval i-eval-btn"
                :title="'修改评价：' + evalOf(s.evaluation)!.label"
                :aria-label="'修改评价：' + evalOf(s.evaluation)!.label"
                @click="openEval(s)"
              >
                {{ evalOf(s.evaluation)!.emoji }}
              </button>
              <button v-else type="button" class="i-eval-add" :aria-label="'给这条记录补评'" @click="openEval(s)">补评</button>
              <button type="button" class="i-del" aria-label="删除这条记录" @click="toDelete = s">✕</button>
            </div>
          </li>
        </ul>
      </div>
    </template>

    <ConfirmDialog
      :open="!!toDelete"
      title="删除这条记录吗？"
      message="删除后就找不回来啦。"
      cancel-text="不要删"
      confirm-text="删除"
      danger
      @cancel="toDelete = null"
      @confirm="confirmDelete"
    >
      <template #icon>🗑</template>
    </ConfirmDialog>

    <ConfirmDialog
      :open="!!toEval"
      title="给这次专注打个分"
      message="今天觉得自己表现得怎么样呀？"
      cancel-text="下次再评"
      confirm-text="保存评价"
      :confirm-disabled="evalDraft == null"
      @cancel="toEval = null"
      @confirm="confirmEval"
    >
      <template #icon>🌟</template>
      <div class="eval-wrap">
        <EvalPicker v-model="evalDraft" />
      </div>
    </ConfirmDialog>
  </section>
</template>

<style scoped>
.history {
  padding-top: 8px;
}

.h-back {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  min-height: 36px;
  margin: 0 0 10px -2px;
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

.h-back:active {
  transform: translateY(2px);
  box-shadow: 0 0 0 1.5px var(--line) inset;
}

.h-head h2 {
  font-size: 24px;
  font-weight: 800;
  letter-spacing: 0.5px;
}

.h-head p {
  margin-top: 2px;
  font-size: 13.5px;
  color: var(--ink-soft);
}

.h-stats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-top: 16px;
}

.h-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 14px 16px;
  border-radius: 22px;
}

.h-stat.today {
  background: var(--sun-soft);
  color: #7a4a00;
}

.h-stat.week {
  background: var(--sky-soft);
  color: #1f5f9e;
}

.s-label {
  font-size: 12.5px;
  font-weight: 800;
  opacity: 0.75;
}

.s-main {
  font-size: 15px;
  font-weight: 700;
}

.s-main b {
  font-size: 30px;
  font-weight: 800;
  line-height: 1.1;
  margin-right: 2px;
}

.s-sub {
  font-size: 12.5px;
  font-weight: 600;
  opacity: 0.8;
}

.h-offline {
  margin-top: 12px;
  padding: 8px 14px;
  border-radius: 14px;
  background: #fff3d6;
  color: #8a5200;
  font-size: 12.5px;
  font-weight: 700;
  text-align: center;
}

.seg {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  margin-top: 18px;
  padding: 5px;
  border-radius: 999px;
  background: #fff;
  box-shadow: 0 0 0 2px var(--line) inset;
}

.seg-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 42px;
  border-radius: 999px;
  font-size: 15px;
  font-weight: 700;
  color: var(--ink-soft);
  transition: background-color 0.15s ease, color 0.15s ease;
}

.seg-btn.on {
  background: var(--tomato);
  color: #fff;
  box-shadow: 0 3px 0 var(--tomato-dark);
}

.seg-num {
  font-size: 12px;
  font-weight: 800;
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.06);
}

.seg-btn.on .seg-num {
  background: rgba(255, 255, 255, 0.25);
}

.day {
  margin-top: 20px;
}

.day-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin: 0 6px 8px;
}

.day-label {
  font-size: 15px;
  font-weight: 800;
}

.day-count {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink-faint);
}

.items {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 12px 12px 14px;
  border-radius: 22px;
}

.i-icon {
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
}

.i-icon.ok {
  background: var(--tomato-soft);
}

.i-icon.stop {
  background: var(--sun-soft);
}

.i-main {
  flex: 1;
  min-width: 0;
}

.i-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 16px;
  font-weight: 800;
}

.tag {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 800;
}

.tag.ok {
  background: var(--leaf-soft);
  color: #1f7a50;
}

.tag.stop {
  background: var(--sun-soft);
  color: #8a5200;
}

.i-sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--ink-soft);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.i-side {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

.i-eval {
  font-size: 22px;
  line-height: 1.2;
}

.i-eval-btn {
  min-width: 36px;
  min-height: 32px;
  border-radius: 10px;
}

.i-eval-btn:active {
  background: var(--tomato-soft);
}

.i-eval-add {
  padding: 4px 9px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  color: var(--tomato-dark);
  background: var(--tomato-soft);
  min-height: 28px;
}

.i-del {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-faint);
  background: transparent;
}

.eval-wrap {
  margin-top: 18px;
}

:deep(.eval-item:focus-visible),
:deep(.dlg-btn:focus-visible) {
  outline: 3px solid #4ea8de;
  outline-offset: 2px;
}

.i-del:active {
  background: var(--danger-soft);
  color: var(--danger);
}

.empty {
  margin-top: 22px;
  padding: 28px 24px 30px;
  text-align: center;
}

.empty-mascot {
  width: 112px;
  margin: 0 auto;
}

.empty-title {
  margin-top: 10px;
  font-size: 18px;
  font-weight: 800;
}

.empty-sub {
  margin-top: 4px;
  font-size: 13.5px;
  color: var(--ink-soft);
}

.empty-btn {
  margin-top: 18px;
  min-width: 200px;
}

.empty-mini {
  margin-top: 26px;
  text-align: center;
  font-size: 14px;
  color: var(--ink-soft);
}
</style>
