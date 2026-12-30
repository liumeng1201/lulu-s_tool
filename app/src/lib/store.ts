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
  custom: 'lulu.customMin.v1',
  zen: 'lulu.zenMode.v1',
}

export const storageError = ref(false)

function readLS<T>(key: string, fallback: T, isValid?: (v: unknown) => boolean): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as unknown
    if (isValid && !isValid(parsed)) return fallback
    return parsed as T
  } catch {
    return fallback
  }
}

/** 列表型存储逐元素过滤：混入个别坏元素时只丢坏元素、保留好元素，避免"全有或全无"连坐丢数据 */
function readListLS<T>(key: string, itemValid: (v: unknown) => boolean): T[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(itemValid) as T[]
  } catch {
    return []
  }
}

function writeLS(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val))
    if (storageError.value) storageError.value = false
  } catch {
    // 存储满/隐私模式：内存态仍可用，但明确提示用户
    storageError.value = true
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

function isValidId(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v)
}

function isSession(v: unknown): v is Session {
  if (!isRecord(v) || !isValidId(v.id)) return false
  return (
    typeof v.plannedSec === 'number' &&
    Number.isFinite(v.plannedSec) &&
    v.plannedSec > 0 &&
    typeof v.actualSec === 'number' &&
    Number.isFinite(v.actualSec) &&
    typeof v.startedAt === 'number' &&
    Number.isFinite(v.startedAt) &&
    typeof v.endedAt === 'number' &&
    Number.isFinite(v.endedAt) &&
    typeof v.completed === 'boolean' &&
    typeof v.updatedAt === 'number' &&
    Number.isFinite(v.updatedAt)
  )
}

function isOp(v: unknown): v is Op {
  if (!isRecord(v)) return false
  if (v.op === 'upsert') return isSession(v.data)
  if (v.op === 'delete') return isValidId(v.id) && typeof v.deletedAt === 'number'
  return false
}

function isActiveTimer(v: unknown): v is ActiveTimer | null {
  if (v === null) return true
  if (!isRecord(v) || !isValidId(v.id)) return false
  return (
    typeof v.plannedSec === 'number' &&
    v.plannedSec > 0 &&
    typeof v.startedAt === 'number' &&
    typeof v.endAt === 'number' &&
    typeof v.remainingMs === 'number' &&
    typeof v.paused === 'boolean'
  )
}

function isPendingDone(v: unknown): v is PendingDone | null {
  if (v === null) return true
  if (!isRecord(v) || !isValidId(v.id)) return false
  return (
    typeof v.plannedSec === 'number' &&
    typeof v.actualSec === 'number' &&
    typeof v.startedAt === 'number' &&
    typeof v.endedAt === 'number' &&
    typeof v.completed === 'boolean' &&
    typeof v.recorded === 'boolean' &&
    typeof v.encouragement === 'string'
  )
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

/** 本地会话缓存上限（超出只保留最近 N 条，防 localStorage 配额撑满） */
const MAX_LOCAL_SESSIONS = 2000

// ---------------------------------------------------------------- 状态
/** 服务端已知的会话（本地缓存，离线时也能看历史） */
const serverSessions = ref<Session[]>(readListLS<Session>(KEY.sessions, isSession))
/** 待同步操作队列（离线时累积，联网后按序提交） */
const outbox = ref<Op[]>(readListLS<Op>(KEY.outbox, isOp))
export const syncState = ref<SyncState>('idle')
export const lastSyncAt = ref(0)
export const soundOn = ref<boolean>(readLS(KEY.prefs, { soundOn: true }, (v) => isRecord(v)).soundOn !== false)
/** 屏幕常亮（Wake Lock）状态：供计时页提示是否真正生效 */
export const wakeLockActive = ref(false)
export const wakeLockSupported = ref(true)
export const active = ref<ActiveTimer | null>(readLS<ActiveTimer | null>(KEY.active, null, isActiveTimer))
export const pendingDone = ref<PendingDone | null>(readLS<PendingDone | null>(KEY.done, null, isPendingDone))
/** 秒级跳动的“当前时间”，驱动倒计时与统计重绘（避免 4 次/秒无效重算） */
export const nowTick = ref(Date.now())
/** 仅在跨天时跳动的“当日零点”，驱动按天统计/分组，避免每秒 O(n) 重算 */
export const dayTick = ref(startOfDay(Date.now()))
/** 自定义计时的分钟数（记住上次的选择） */
export const customMin = ref<number>(clampMin(readLS(KEY.custom, 25)))
/** 计时页视图：false = 默认细圆环简洁视图(A)，true = 极简专注视图(B)，记住孩子选择并跨标签同步 */
export const zenMode = ref<boolean>(readLS(KEY.zen, false, (v) => typeof v === 'boolean'))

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
watch(zenMode, (v) => writeLS(KEY.zen, v))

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
  return [...map.values()].sort(
    (a, b) => b.startedAt - a.startedAt || b.endedAt - a.endedAt || (b.seq ?? 0) - (a.seq ?? 0),
  )
})

export const pendingCount = computed(() => outbox.value.length)

function statsSince(from: number) {
  const now = Date.now()
  const list = sessions.value.filter((s) => s.startedAt >= from && s.startedAt <= now)
  let focusSec = 0
  let completed = 0
  for (const s of list) {
    focusSec += s.actualSec
    if (s.completed) completed += 1
  }
  return { count: list.length, completed, focusSec }
}

export const todayStats = computed(() => statsSince(dayTick.value))
export const weekStats = computed(() => statsSince(startOfWeek(dayTick.value)))

// ---------------------------------------------------------------- 同步
const SYNC_TIMEOUT_MS = 10000
const MIN_RETRY_MS = 2000
const MAX_RETRY_MS = 60000
let syncing = false
let channel: BroadcastChannel | null = null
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

/** 跨标签同步选主：同一时刻只让一个标签页真正发起 sync，其余标签靠 storage 事件更新，避免重复提交 */
export async function syncNow(): Promise<void> {
  const locks = (
    navigator as Navigator & {
      locks?: { request: (n: string, o: { ifAvailable: boolean }, cb: (l: unknown) => Promise<void>) => Promise<void> }
    }
  ).locks
  if (locks?.request) {
    try {
      await locks.request('lulu-sync', { ifAvailable: true }, async (lock) => {
        if (!lock) return // 已有其它标签在同步
        await doSync()
      })
      return
    } catch {
      /* locks 不可用/被拒：回退直接同步 */
    }
  }
  await doSync()
}

async function doSync(): Promise<void> {
  if (syncing) return
  if (retryTimer !== undefined) {
    window.clearTimeout(retryTimer)
    retryTimer = undefined
  }
  syncing = true
  // 分批提交，匹配服务端 MAX_OPS / MAX_DELETES_PER_BATCH 上限，避免离线积压过多时整包 400 导致 outbox 永久卡死
  const CHUNK_MAX_OPS = 200
  const CHUNK_MAX_DELETES = 80
  const sent: Op[] = []
  let delCount = 0
  for (const op of outbox.value) {
    if (sent.length >= CHUNK_MAX_OPS) break
    if (op.op === 'delete') {
      if (delCount >= CHUNK_MAX_DELETES) continue
      delCount++
    }
    sent.push(op)
  }
  const sentKeys = new Set(sent.map(opKey))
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
      signal: ctrl.signal,
    })
    if (!res.ok) throw new Error('http ' + res.status)
    const data = (await res.json()) as {
      ok: boolean
      serverTime?: number
      sessions: Session[]
      deletedIds?: string[]
    }
    if (!data || !data.ok || !Array.isArray(data.sessions)) throw new Error('bad response')
    if (typeof data.serverTime === 'number' && Number.isFinite(data.serverTime)) {
      const off = data.serverTime - Date.now()
      if (Math.abs(off) < 24 * 3600 * 1000) clockOffset = off
    }
    // 合并而非直接替换：即使服务端有分页/截断，也不丢本地已缓存的历史；
    // 同时依据服务端墓碑集合剔除在其它设备上被删除的记录，保证删除能跨端传播。
    serverSessions.value = mergeServerSessions(
      serverSessions.value,
      data.sessions,
      Array.isArray(data.deletedIds) ? data.deletedIds : [],
    )
    // 请求期间可能又产生了新操作或合并了其它标签页的 outbox：只按操作指纹移除本次已成功提交的项
    outbox.value = outbox.value.filter((op) => !sentKeys.has(opKey(op)))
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
  if (typeof BroadcastChannel !== 'undefined') channel?.postMessage('changed')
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

export async function acquireWakeLock(): Promise<void> {
  const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<WakeSentinel> } }
  if (!nav.wakeLock) {
    wakeLockSupported.value = false
    wakeLockActive.value = false
    return
  }
  wakeLockSupported.value = true
  if (wakeLock || wakeBusy) return
  wakeBusy = true
  try {
    const lock = await nav.wakeLock.request('screen')
    wakeLock = lock
    wakeLockActive.value = true
    lock.addEventListener?.('release', () => {
      if (wakeLock === lock) {
        wakeLock = null
        wakeLockActive.value = false
      }
      // 若计时仍在进行（非主动暂停/结束），自动重新申请屏幕常亮
      const a = active.value
      if (a && !a.paused) window.setTimeout(() => void acquireWakeLock(), 1500)
    })
  } catch {
    // 被系统拒绝（省电模式、页面隐藏等）：标记未生效，UI 提示用户可点击重试
    wakeLockActive.value = false
  } finally {
    wakeBusy = false
  }
}

function releaseWakeLock(): void {
  const l = wakeLock
  wakeLock = null
  wakeLockActive.value = false
  if (!l) return
  try {
    void l.release().catch(() => undefined)
  } catch {
    /* ignore */
  }
}

export function remainingMsOf(a: ActiveTimer): number {
  return a.paused ? a.remainingMs : Math.max(0, a.endAt - nowTick.value)
}

// ---- 到点精确触发 + 系统通知兜底（提升后台/隐藏态提醒及时性） ----
let endTimer: number | undefined

function clearEndTimeout(): void {
  if (endTimer !== undefined) {
    window.clearTimeout(endTimer)
    endTimer = undefined
  }
}

/** 为当前计时挂一个精确到 endAt 的定时器；隐藏时虽被节流，但恢复/到点即触发，比 250ms 轮询更准 */
function armEndTimeout(): void {
  clearEndTimeout()
  const a = active.value
  if (!a || a.paused) return
  const delay = Math.max(0, a.endAt - Date.now())
  endTimer = window.setTimeout(() => {
    endTimer = undefined
    const cur = active.value
    if (cur && !cur.paused && Date.now() >= cur.endAt) completeTimer()
  }, delay)
}

function requestNotifyPermission(): void {
  try {
    if (typeof Notification === 'undefined') return
    if (Notification.permission === 'default') void Notification.requestPermission().catch(() => undefined)
  } catch {
    /* 不支持/被拒：忽略 */
  }
}

/** 页面隐藏时到点：用系统通知兜底提醒（需用户已授权） */
function maybeNotify(title: string, body: string): void {
  try {
    if (typeof Notification === 'undefined') return
    if (Notification.permission !== 'granted') return
    if (!document.hidden) return
    new Notification(title, { body, tag: 'lulu-timer', icon: '/icons/icon-192.png' })
  } catch {
    /* ignore */
  }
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
    source,
  }
  nowTick.value = t0
  lastTickSec = Math.floor(t0 / 1000)
  void acquireWakeLock()
  armEndTimeout()
  requestNotifyPermission()
}

export function pauseTimer(): void {
  const a = active.value
  if (!a || a.paused) return
  const now = Date.now()
  nowTick.value = now
  lastTickSec = Math.floor(now / 1000)
  a.remainingMs = remainingMsOf(a)
  a.endAt = now + a.remainingMs
  a.paused = true
  clearEndTimeout()
  releaseWakeLock()
}

export function resumeTimer(): void {
  const a = active.value
  if (!a || !a.paused) return
  unlockAudio()
  const now = Date.now()
  a.endAt = now + a.remainingMs
  a.paused = false
  nowTick.value = now
  lastTickSec = Math.floor(now / 1000)
  void acquireWakeLock()
  armEndTimeout()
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
    updatedAt: serverNow(),
  }
  enqueue({ op: 'upsert', data: s })
}

/** 自然走完：完成 */
function completeTimer(): void {
  const a = active.value
  if (!a) return
  clearEndTimeout()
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
    encouragement: pickEncouragement('done'),
  }
  ensureRecorded()
  if (soundOn.value) void playChime('done')
  vibrate([220, 120, 220])
  maybeNotify('叮咚！完成啦！', '专注结束，回来看看收获吧～')
}

/** 提前结束（调用方必须先让用户二次确认） */
export function endEarly(): void {
  const a = active.value
  if (!a) return
  nowTick.value = Date.now()
  lastTickSec = Math.floor(nowTick.value / 1000)
  const remain = remainingMsOf(a)
  const elapsedMs = Math.max(0, a.plannedSec * 1000 - remain)
  const actualSec = Math.min(a.plannedSec, Math.max(1, Math.round(elapsedMs / 1000)))
  clearEndTimeout()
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
    encouragement: pickEncouragement('rest'),
  }
  ensureRecorded()
  if (soundOn.value) void playChime('rest')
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
    void playChime('tap')
  }
}

export function toggleZenMode(): void {
  zenMode.value = !zenMode.value
}

// ---------------------------------------------------------------- 启动与跨标签同步
let started = false
let lastTickSec = -1

function opKey(op: Op): string {
  return op.op === 'upsert' ? `u:${op.data.id}:${op.data.updatedAt}` : `d:${op.id}:${op.deletedAt}`
}

/** 合并服务端会话缓存：按 updatedAt 取新、保留本地独有项，并依墓碑集合剔除已删项；供 sync 与跨标签 storage 共用，避免整表替换丢数据 */
function mergeServerSessions(local: Session[], incoming: Session[], deletedIds?: string[]): Session[] {
  const deletedSet = new Set(deletedIds ?? [])
  const map = new Map<string, Session>()
  for (const s of local) {
    if (!deletedSet.has(s.id)) map.set(s.id, s)
  }
  for (const s of incoming) {
    if (deletedSet.has(s.id)) continue
    const cur = map.get(s.id)
    if (!cur || s.updatedAt >= cur.updatedAt) map.set(s.id, s)
  }
  let out = [...map.values()]
  // 本地缓存只保留最近 N 条，防止 localStorage 配额被长期累积撑满（outbox 不受此限制）
  if (out.length > MAX_LOCAL_SESSIONS) {
    out.sort((a, b) => b.startedAt - a.startedAt)
    out = out.slice(0, MAX_LOCAL_SESSIONS)
  }
  return out
}

/** 合并两个 outbox：按操作指纹去重后按时间戳排序，避免标签页 A 覆盖掉标签页 B 刚写入的待同步操作 */
function mergeOutboxes(local: Op[], incoming: Op[]): Op[] {
  const seen = new Set<string>()
  const merged: Array<{ k: string; ts: number; op: Op }> = []
  for (const op of [...local, ...incoming]) {
    const k = opKey(op)
    if (seen.has(k)) continue
    seen.add(k)
    merged.push({ k, ts: op.op === 'upsert' ? op.data.updatedAt : op.deletedAt, op })
  }
  merged.sort((a, b) => a.ts - b.ts)
  return merged.map((m) => m.op)
}

function onStorage(e: StorageEvent): void {
  if (e.key === KEY.outbox) {
    const incoming = readListLS<Op>(KEY.outbox, isOp)
    const merged = mergeOutboxes(outbox.value, incoming)
    if (JSON.stringify(merged) !== JSON.stringify(outbox.value)) {
      outbox.value = merged
      void syncNow()
    }
  } else if (e.key === KEY.sessions) {
    // 合并而非整表替换：另一标签页较贫乏/较旧的缓存不会抹掉本页更丰富的历史
    const incoming = readListLS<Session>(KEY.sessions, isSession)
    const merged = mergeServerSessions(serverSessions.value, incoming)
    if (JSON.stringify(merged) !== JSON.stringify(serverSessions.value)) serverSessions.value = merged
  } else if (e.key === KEY.active) {
    const incoming = readLS<ActiveTimer | null>(KEY.active, null, isActiveTimer)
    if (JSON.stringify(incoming) !== JSON.stringify(active.value)) {
      active.value = incoming
      if (incoming && !incoming.paused) {
        void acquireWakeLock()
        armEndTimeout()
      } else {
        clearEndTimeout()
        releaseWakeLock()
      }
    }
  } else if (e.key === KEY.done) {
    const incoming = readLS<PendingDone | null>(KEY.done, null, isPendingDone)
    if (JSON.stringify(incoming) !== JSON.stringify(pendingDone.value)) pendingDone.value = incoming
  } else if (e.key === KEY.prefs) {
    const v = readLS(KEY.prefs, { soundOn: true }, (x) => isRecord(x)).soundOn !== false
    if (v !== soundOn.value) soundOn.value = v
  } else if (e.key === KEY.custom) {
    const v = clampMin(readLS(KEY.custom, 25))
    if (v !== customMin.value) customMin.value = v
  } else if (e.key === KEY.zen) {
    const v = readLS(KEY.zen, false, (x) => typeof x === 'boolean')
    if (v !== zenMode.value) zenMode.value = v
  }
}

function loop(): void {
  const now = Date.now()
  const sec = Math.floor(now / 1000)
  if (sec !== lastTickSec) {
    lastTickSec = sec
    nowTick.value = now
  }
  const day = startOfDay(now)
  if (day !== dayTick.value) dayTick.value = day
  const a = active.value
  if (a && !a.paused && now >= a.endAt) completeTimer()
}

export function initStore(): void {
  if (started) return
  started = true

  // 上次退出时若正在计时：已暂停则保持；已到点则直接进入完成流程
  const a = active.value
  if (a && !a.paused && Date.now() >= a.endAt) {
    completeTimer()
  } else if (a && !a.paused) {
    void acquireWakeLock()
    armEndTimeout()
  }
  if (pendingDone.value && !pendingDone.value.recorded) ensureRecorded()

  window.setInterval(loop, 250)
  window.setInterval(() => {
    if (pendingCount.value > 0) void syncNow()
  }, 20000)

  window.addEventListener('storage', onStorage)
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('lulu-store')
      channel.addEventListener('message', (ev: MessageEvent) => {
        if (ev.data === 'changed') {
          // 另一标签页写入新操作：重新读取合并 outbox（storage 事件也会触发，双保险且幂等）
          const incoming = readListLS<Op>(KEY.outbox, isOp)
          const merged = mergeOutboxes(outbox.value, incoming)
          if (JSON.stringify(merged) !== JSON.stringify(outbox.value)) outbox.value = merged
          void syncNow()
        }
      })
    }
  } catch {
    channel = null
  }

  // 首次触摸即尝试解锁 Web Audio，提升后台唤醒/定时结束时铃声可播概率
  window.addEventListener(
    'pointerdown',
    () => {
      if (soundOn.value) unlockAudio()
    },
    { capture: true, passive: true },
  )

  window.addEventListener('online', () => void syncNow())
  window.addEventListener('offline', () => {
    if (syncState.value === 'idle') syncState.value = 'offline'
  })
  // 回到前台/获得焦点/页面恢复时立即补判到点（隐藏期间定时器被节流，靠这里及时结算）
  const onResume = (): void => {
    nowTick.value = Date.now()
    lastTickSec = Math.floor(nowTick.value / 1000)
    const cur = active.value
    if (cur && !cur.paused) {
      if (Date.now() >= cur.endAt) completeTimer()
      else {
        void acquireWakeLock()
        armEndTimeout()
      }
    }
    void syncNow()
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) onResume()
  })
  window.addEventListener('focus', onResume)
  window.addEventListener('pageshow', onResume)

  void syncNow()
}
