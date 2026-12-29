import { computed, ref, watch } from 'vue'
import type { ActiveTimer, Op, PendingDone, Session, SyncState } from '../types'
import { uid } from './id'
import { pickEncouragement } from './encourage'
import { playChime, unlockAudio, vibrate } from './sound'
import { startOfDay, startOfWeek } from './format'

const KEY = {
  sessions: 'lulu.sessions.v1',
  outbox: 'lulu.outbox.v1',
  active: 'lulu.active.v1',
  done: 'lulu.done.v1',
  prefs: 'lulu.prefs.v1',
  custom: 'lulu.customMin.v1'
}

function readLS<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeLS(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val))
  } catch {
    /* 存储满/隐私模式：忽略，内存态仍可用 */
  }
}

function detectDevice(): string {
  const ua = navigator.userAgent || ''
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad'
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/Android/.test(ua)) return 'Android'
  if (/Windows/.test(ua)) return 'Windows'
  if (/Macintosh/.test(ua)) return 'Mac'
  return 'Web'
}

const DEVICE = detectDevice()

// ---------------------------------------------------------------- 状态
/** 服务端已知的会话（本地缓存，离线时也能看历史） */
const serverSessions = ref<Session[]>(readLS(KEY.sessions, []))
/** 待同步操作队列（离线时累积，联网后按序提交） */
const outbox = ref<Op[]>(readLS(KEY.outbox, []))
export const syncState = ref<SyncState>('idle')
export const lastSyncAt = ref(0)
export const soundOn = ref<boolean>(readLS(KEY.prefs, { soundOn: true }).soundOn !== false)
export const active = ref<ActiveTimer | null>(readLS<ActiveTimer | null>(KEY.active, null))
export const pendingDone = ref<PendingDone | null>(readLS<PendingDone | null>(KEY.done, null))
/** 每秒跳动的“当前时间”，驱动倒计时重绘 */
export const nowTick = ref(Date.now())
/** 自定义计时的分钟数（记住上次的选择） */
export const customMin = ref<number>(clampMin(readLS(KEY.custom, 25)))

function clampMin(n: number): number {
  const v = Math.round(Number(n) || 25)
  return Math.min(90, Math.max(1, v))
}

watch(serverSessions, (v) => writeLS(KEY.sessions, v), { deep: true })
watch(outbox, (v) => writeLS(KEY.outbox, v), { deep: true })
watch(active, (v) => writeLS(KEY.active, v), { deep: true })
watch(pendingDone, (v) => writeLS(KEY.done, v), { deep: true })
watch(soundOn, (v) => writeLS(KEY.prefs, { soundOn: v }))
watch(customMin, (v) => writeLS(KEY.custom, clampMin(v)))

// ---------------------------------------------------------------- 派生数据
/** 视图用的会话列表 = 服务端缓存 + 尚未同步的本地操作（乐观更新） */
export const sessions = computed<Session[]>(() => {
  const map = new Map<string, Session>()
  for (const s of serverSessions.value) map.set(s.id, s)
  for (const op of outbox.value) {
    if (op.op === 'upsert') {
      const cur = map.get(op.data.id)
      if (!cur || op.data.updatedAt >= cur.updatedAt) map.set(op.data.id, op.data)
    } else {
      const cur = map.get(op.id)
      if (!cur || op.deletedAt >= cur.updatedAt) map.delete(op.id)
    }
  }
  return [...map.values()].sort((a, b) => b.startedAt - a.startedAt || b.endedAt - a.endedAt)
})

export const pendingCount = computed(() => outbox.value.length)

function statsSince(from: number) {
  const list = sessions.value.filter((s) => s.startedAt >= from)
  let focusSec = 0
  let completed = 0
  for (const s of list) {
    focusSec += s.actualSec
    if (s.completed) completed += 1
  }
  return { count: list.length, completed, focusSec }
}

export const todayStats = computed(() => statsSince(startOfDay(Date.now())))
export const weekStats = computed(() => statsSince(startOfWeek(Date.now())))

// ---------------------------------------------------------------- 同步
const SYNC_TIMEOUT_MS = 10000
const MIN_RETRY_MS = 2000
const MAX_RETRY_MS = 60000
let syncing = false
let retryTimer: number | undefined
let retryDelay = MIN_RETRY_MS
/** 服务端与本地时钟的偏移（serverTime - Date.now()），用于生成更接近服务端认可的 updatedAt */
let clockOffset = 0

export function serverNow(): number {
  return Date.now() + clockOffset
}

function getApiKey(): string {
  try {
    const v = localStorage.getItem('lulu.apiKey') || (import.meta.env.VITE_LULU_API_KEY as string | undefined) || ''
    return v.trim()
  } catch {
    return ''
  }
}

function scheduleRetry(): void {
  if (retryTimer !== undefined) return
  retryTimer = window.setTimeout(() => {
    retryTimer = undefined
    void syncNow()
  }, retryDelay)
  retryDelay = Math.min(MAX_RETRY_MS, retryDelay * 2)
}

export async function syncNow(): Promise<void> {
  if (syncing) return
  if (retryTimer !== undefined) {
    window.clearTimeout(retryTimer)
    retryTimer = undefined
  }
  syncing = true
  const sentCount = outbox.value.length
  const sent = outbox.value.slice()
  syncState.value = 'syncing'
  const ctrl = new AbortController()
  const timeoutId = window.setTimeout(() => ctrl.abort(), SYNC_TIMEOUT_MS)
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    const key = getApiKey()
    if (key) headers['X-Lulu-Key'] = key
    const res = await fetch('/api/sync', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ops: sent }),
      signal: ctrl.signal
    })
    if (!res.ok) throw new Error('http ' + res.status)
    const data = (await res.json()) as { ok: boolean; serverTime?: number; sessions: Session[] }
    if (!data || !data.ok || !Array.isArray(data.sessions)) throw new Error('bad response')
    if (typeof data.serverTime === 'number' && Number.isFinite(data.serverTime)) {
      const off = data.serverTime - Date.now()
      if (Math.abs(off) < 24 * 3600 * 1000) clockOffset = off
    }
    // 合并而非直接替换：即使服务端有分页/截断，也不丢本地已缓存的历史
    const map = new Map<string, Session>()
    for (const s of serverSessions.value) map.set(s.id, s)
    for (const s of data.sessions) {
      const cur = map.get(s.id)
      if (!cur || s.updatedAt >= cur.updatedAt) map.set(s.id, s)
    }
    serverSessions.value = [...map.values()]
    // 请求期间可能又产生了新操作：只移除已提交的前 sentCount 条
    outbox.value = outbox.value.slice(sentCount)
    lastSyncAt.value = Date.now()
    syncState.value = 'idle'
    retryDelay = MIN_RETRY_MS
    if (outbox.value.length) queueMicrotask(() => void syncNow())
  } catch {
    syncState.value = typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error'
    scheduleRetry()
  } finally {
    window.clearTimeout(timeoutId)
    syncing = false
  }
}

function enqueue(op: Op): void {
  outbox.value = [...outbox.value, op]
  void syncNow()
}

// ---------------------------------------------------------------- 会话写入
export function deleteSession(id: string): void {
  enqueue({ op: 'delete', id, deletedAt: serverNow() })
}

export function setEvaluation(id: string, evaluation: number): void {
  const cur = sessions.value.find((s) => s.id === id)
  if (!cur) return
  enqueue({ op: 'upsert', data: { ...cur, evaluation, updatedAt: Math.max(serverNow(), cur.updatedAt + 1) } })
}

// ---------------------------------------------------------------- 计时器
type WakeSentinel = { release: () => Promise<void>; addEventListener?: (type: string, cb: () => void) => void }
let wakeLock: WakeSentinel | null = null
let wakeBusy = false

async function acquireWakeLock(): Promise<void> {
  const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<WakeSentinel> } }
  if (!nav.wakeLock || wakeLock || wakeBusy) return
  wakeBusy = true
  try {
    const lock = await nav.wakeLock.request('screen')
    wakeLock = lock
    lock.addEventListener?.('release', () => {
      if (wakeLock === lock) wakeLock = null
    })
  } catch {
    /* 不支持或被拒绝：忽略，计时不受影响 */
  } finally {
    wakeBusy = false
  }
}

function releaseWakeLock(): void {
  try {
    void wakeLock?.release()
  } catch {
    /* ignore */
  }
  wakeLock = null
}

export function remainingMsOf(a: ActiveTimer): number {
  return a.paused ? a.remainingMs : Math.max(0, a.endAt - nowTick.value)
}

export function startTimer(plannedSec: number, source: 'quick' | 'custom'): void {
  if (active.value) return
  unlockAudio()
  const sec = Math.min(86400, Math.max(1, Math.round(plannedSec)))
  const t0 = Date.now()
  pendingDone.value = null
  active.value = {
    id: uid(),
    plannedSec: sec,
    startedAt: t0,
    endAt: t0 + sec * 1000,
    remainingMs: sec * 1000,
    paused: false,
    source
  }
  void acquireWakeLock()
}

export function pauseTimer(): void {
  const a = active.value
  if (!a || a.paused) return
  a.remainingMs = Math.max(0, a.endAt - Date.now())
  a.paused = true
  releaseWakeLock()
}

export function resumeTimer(): void {
  const a = active.value
  if (!a || !a.paused) return
  unlockAudio()
  a.endAt = Date.now() + a.remainingMs
  a.paused = false
  void acquireWakeLock()
}

function ensureRecorded(): void {
  const d = pendingDone.value
  if (!d || d.recorded) return
  d.recorded = true
  const s: Session = {
    id: d.id,
    plannedSec: d.plannedSec,
    actualSec: d.actualSec,
    startedAt: d.startedAt,
    endedAt: d.endedAt,
    completed: d.completed,
    evaluation: null,
    device: DEVICE,
    updatedAt: Date.now()
  }
  enqueue({ op: 'upsert', data: s })
}

/** 自然走完：完成 */
function completeTimer(): void {
  const a = active.value
  if (!a) return
  active.value = null
  releaseWakeLock()
  pendingDone.value = {
    id: a.id,
    plannedSec: a.plannedSec,
    actualSec: a.plannedSec,
    startedAt: a.startedAt,
    endedAt: a.startedAt + a.plannedSec * 1000,
    completed: true,
    recorded: false,
    encouragement: pickEncouragement('done')
  }
  ensureRecorded()
  if (soundOn.value) playChime('done')
  vibrate([220, 120, 220])
}

/** 提前结束（调用方必须先让用户二次确认） */
export function endEarly(): void {
  const a = active.value
  if (!a) return
  const remain = a.paused ? a.remainingMs : Math.max(0, a.endAt - Date.now())
  const elapsedMs = Math.max(0, a.plannedSec * 1000 - remain)
  const actualSec = Math.min(a.plannedSec, Math.max(1, Math.round(elapsedMs / 1000)))
  active.value = null
  releaseWakeLock()
  pendingDone.value = {
    id: a.id,
    plannedSec: a.plannedSec,
    actualSec,
    startedAt: a.startedAt,
    endedAt: Date.now(),
    completed: false,
    recorded: false,
    encouragement: pickEncouragement('rest')
  }
  ensureRecorded()
  if (soundOn.value) playChime('rest')
}

/** 结束界面点“就选它/先不评价”：保存自评并关闭 */
export function finishEvaluation(score: number | null): void {
  const d = pendingDone.value
  if (!d) return
  if (score !== null) setEvaluation(d.id, score)
  pendingDone.value = null
}

export function toggleSound(): void {
  soundOn.value = !soundOn.value
  if (soundOn.value) {
    unlockAudio()
    playChime('tap')
  }
}

// ---------------------------------------------------------------- 启动
let started = false
let periodic: number | undefined

function loop(): void {
  nowTick.value = Date.now()
  const a = active.value
  if (a && !a.paused && nowTick.value >= a.endAt) completeTimer()
}

export function initStore(): void {
  if (started) return
  started = true

  // 上次退出时若正在计时：已暂停则保持；已到点则直接进入完成流程
  const a = active.value
  if (a && !a.paused && Date.now() >= a.endAt) {
    completeTimer()
  }
  if (pendingDone.value && !pendingDone.value.recorded) ensureRecorded()

  window.setInterval(loop, 250)
  periodic = window.setInterval(() => {
    if (pendingCount.value > 0) void syncNow()
  }, 20000)

  window.addEventListener('online', () => void syncNow())
  window.addEventListener('offline', () => {
    if (syncState.value === 'idle') syncState.value = 'offline'
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return
    nowTick.value = Date.now()
    const cur = active.value
    if (cur && !cur.paused) {
      if (Date.now() >= cur.endAt) completeTimer()
      else void acquireWakeLock()
    }
    void syncNow()
  })

  void syncNow()
  if (periodic === undefined) periodic = undefined
}
