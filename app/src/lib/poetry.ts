/** 古诗文模块状态与同步：学段列表/篇目缓存、背诵进度（跨设备 LWW 同步 + 离线 outbox）。
 * 数据来源：后端只读内容库接口 /api/poetry/*（见 docs/古诗文模块开发计划.md 第四节契约）。 */
import { computed, ref } from 'vue'
import { adjustClockOffset, authHeaders, DEVICE, readListLS, readRecordLS, serverNow, writeLS } from './local'

export interface PoetryPieceBrief {
  id: number
  pieceKey: string
  title: string
  disambiguation: string
  author: string
  authorKind: string
  dynasty: string
  genre: string
  firstLine: string
}

export interface PoetryPieceDetail {
  id: number
  pieceKey: string
  title: string
  disambiguation: string
  stage: string
  genre: string
  dynasty: string
  firstLine: string
  content: string
  translation: string
  isExcerpt: boolean
  excerptScope: string
  versionNote: string
  author: {
    name: string
    kind: string
    dynasty: string
    alias: string
    bio: string
    representativeWorks: string
  }
}

export interface PoetryProgressEntry {
  pieceKey: string
  marked: boolean
  updatedAt: number
  device: string | null
}

interface ProgressOutboxItem {
  pieceKey: string
  marked: 0 | 1
  updatedAt: number
  device: string
}

export type PoetryState = 'idle' | 'loading' | 'syncing' | 'offline' | 'error' | 'auth'

const KEY = {
  stages: 'lulu.poetry.stages.v1',
  stageLists: 'lulu.poetry.stageLists.v1',
  progress: 'lulu.poetry.progress.v1',
  outbox: 'lulu.poetry.outbox.v1',
}

const SYNC_TIMEOUT_MS = 10000
const MIN_RETRY_MS = 2000
const MAX_RETRY_MS = 60000
const MAX_ITEMS_PER_POST = 280 // 匹配服务端 MAX_PROGRESS_ITEMS=300，留出余量

export const STAGES = ['小学', '初中', '高中'] as const

function isStageTotal(v: unknown): v is { stage: string; total: number } {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as { stage?: unknown }).stage === 'string' &&
    STAGES.includes((v as { stage: string }).stage as never) &&
    typeof (v as { total?: unknown }).total === 'number' &&
    Number.isFinite((v as { total: number }).total)
  )
}

function isStageList(v: unknown): v is PoetryPieceBrief[] {
  return (
    Array.isArray(v) &&
    v.every(
      (x) =>
        typeof x === 'object' &&
        x !== null &&
        typeof (x as { id?: unknown }).id === 'number' &&
        Number.isFinite((x as { id: number }).id) &&
        typeof (x as { pieceKey?: unknown }).pieceKey === 'string' &&
        typeof (x as { title?: unknown }).title === 'string',
    )
  )
}

function isProgressEntry(v: unknown): v is PoetryProgressEntry {
  if (typeof v !== 'object' || v === null) return false
  const x = v as Record<string, unknown>
  return (
    typeof x.pieceKey === 'string' &&
    typeof x.marked === 'boolean' &&
    typeof x.updatedAt === 'number' &&
    Number.isFinite(x.updatedAt)
  )
}

function isOutboxItem(v: unknown): v is ProgressOutboxItem {
  if (typeof v !== 'object' || v === null) return false
  const x = v as Record<string, unknown>
  return (
    typeof x.pieceKey === 'string' &&
    (x.marked === 0 || x.marked === 1) &&
    typeof x.updatedAt === 'number' &&
    Number.isFinite(x.updatedAt)
  )
}

// ---------------------------------------------------------------- 状态
/** 学段总篇数（来自 /api/poetry/stages，本地缓存供离线展示） */
export const stageTotals = ref<Array<{ stage: string; total: number }>>(readListLS(KEY.stages, isStageTotal))
/** 各学段篇目简表（id/pieceKey/标题/作者…，本地缓存；进入首页时按需拉取全部三个学段） */
export const stageLists = ref<Record<string, PoetryPieceBrief[]>>(
  readRecordLS<PoetryPieceBrief[]>(KEY.stageLists, isStageList),
)
/** 背诵进度：pieceKey -> 最新条目（LWW） */
export const progressMap = ref<Record<string, PoetryProgressEntry>>(
  readRecordLS<PoetryProgressEntry>(KEY.progress, isProgressEntry),
)
const outbox = ref<ProgressOutboxItem[]>(readListLS<ProgressOutboxItem>(KEY.outbox, isOutboxItem))
/** 首页（学段列表）拉取状态 */
export const poetryState = ref<PoetryState>('idle')
/** 各学段列表拉取状态 */
export const stageState = ref<Record<string, PoetryState>>({})
/** 进度同步状态 */
export const poetrySyncState = ref<PoetryState>('idle')
export const poetryPendingCount = computed(() => outbox.value.length)

let started = false
let loadingHome = false
let syncing = false
let retryTimer: number | undefined
let retryDelay = MIN_RETRY_MS
let homeRetryTimer: number | undefined
let homeRetryDelay = MIN_RETRY_MS
let channel: BroadcastChannel | null = null

// ---------------------------------------------------------------- 持久化
function persistStages(): void {
  writeLS(KEY.stages, stageTotals.value)
}
function persistStageLists(): void {
  writeLS(KEY.stageLists, stageLists.value)
}
function persistProgress(): void {
  writeLS(KEY.progress, progressMap.value)
}
function persistOutbox(): void {
  writeLS(KEY.outbox, outbox.value)
}

function outboxKey(item: ProgressOutboxItem): string {
  return `${item.pieceKey}:${item.marked}:${item.updatedAt}`
}

/** 合并两份 outbox：按指纹去重、按 updatedAt 排序（避免标签页互相覆盖，防 R1 回归） */
function mergeOutboxes(local: ProgressOutboxItem[], incoming: ProgressOutboxItem[]): ProgressOutboxItem[] {
  const seen = new Set<string>()
  const merged = [...local, ...incoming]
    .filter((x) => {
      const k = outboxKey(x)
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    .sort((a, b) => a.updatedAt - b.updatedAt)
  return merged
}

/** 按 updatedAt LWW 合并服务端进度到本地（进度永不删除，只翻转 marked） */
function mergeServerProgress(serverItems: PoetryProgressEntry[]): void {
  const map = { ...progressMap.value }
  let changed = false
  for (const s of serverItems) {
    if (!isProgressEntry(s)) continue
    const cur = map[s.pieceKey]
    if (!cur || s.updatedAt >= cur.updatedAt) {
      map[s.pieceKey] = s
      changed = true
    }
  }
  if (changed) {
    progressMap.value = map
    persistProgress()
  }
}

// ---------------------------------------------------------------- 拉取
async function fetchJson<T>(path: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  const ctrl = new AbortController()
  const timeoutId = window.setTimeout(() => ctrl.abort(), SYNC_TIMEOUT_MS)
  try {
    const res = await fetch(path, { ...init, headers: authHeaders(), signal: ctrl.signal })
    if (!res.ok) return { status: res.status, data: null as T }
    return { status: res.status, data: (await res.json()) as T }
  } finally {
    window.clearTimeout(timeoutId)
  }
}

function stateFromStatus(status: number): PoetryState {
  if (status === 401) return 'auth'
  if (navigator.onLine === false) return 'offline'
  return 'error'
}

function scheduleHomeRetry(): void {
  if (homeRetryTimer !== undefined) return
  homeRetryTimer = window.setTimeout(() => {
    homeRetryTimer = undefined
    void loadHome(true)
  }, homeRetryDelay)
  homeRetryDelay = Math.min(MAX_RETRY_MS, homeRetryDelay * 2)
}

function clearHomeRetry(): void {
  if (homeRetryTimer !== undefined) {
    window.clearTimeout(homeRetryTimer)
    homeRetryTimer = undefined
  }
  homeRetryDelay = MIN_RETRY_MS
}

/** 首页数据：stale-while-revalidate——有本地缓存先秒开展示，后台仍发起校验让 HTTP ETag/304 生效（替换 poetry.db 后可自动更新） */
export async function loadHome(force = false): Promise<void> {
  if (loadingHome) return
  const hasCache = stageTotals.value.length > 0 && STAGES.every((s) => stageLists.value[s]?.length)
  if (!hasCache) poetryState.value = 'loading'
  else if (poetryState.value !== 'idle') poetryState.value = 'idle'
  loadingHome = true
  try {
    const r = await fetchJson<{ ok: boolean; stages: Array<{ stage: string; total: number }> }>('/api/poetry/stages')
    if (r.status !== 200 || !r.data?.ok) {
      const st = stateFromStatus(r.status)
      if (!hasCache || force) poetryState.value = st
      if (st !== 'auth') scheduleHomeRetry()
      return
    }
    if (Array.isArray(r.data.stages)) {
      stageTotals.value = r.data.stages.filter(isStageTotal)
      persistStages()
    }
    const results = await Promise.all(
      STAGES.map((s) =>
        fetchJson<{ ok: boolean; pieces: PoetryPieceBrief[] }>(
          `/api/poetry/pieces?stage=${encodeURIComponent(s)}`,
        ).then((res) => ({ stage: s, res })),
      ),
    )
    const lists: Record<string, PoetryPieceBrief[]> = { ...stageLists.value }
    for (const { stage, res } of results) {
      if (res.status !== 200 || !res.data?.ok || !Array.isArray(res.data.pieces)) {
        const st = stateFromStatus(res.status)
        if (!hasCache || force) poetryState.value = st
        if (st !== 'auth') scheduleHomeRetry()
        return
      }
      lists[stage] = res.data.pieces
    }
    stageLists.value = lists
    persistStageLists()
    poetryState.value = 'idle'
    clearHomeRetry()
    void syncProgress()
  } catch {
    if (!hasCache || force) poetryState.value = navigator.onLine === false ? 'offline' : 'error'
    scheduleHomeRetry()
  } finally {
    loadingHome = false
  }
}

/** 进入某学段详情页前确保简表就绪（通常已在 loadHome 拉取过） */
export async function ensureStageList(stage: string): Promise<boolean> {
  if (stageLists.value[stage]?.length) return true
  stageState.value = { ...stageState.value, [stage]: 'loading' }
  try {
    const r = await fetchJson<{ ok: boolean; pieces: PoetryPieceBrief[] }>(
      `/api/poetry/pieces?stage=${encodeURIComponent(stage)}`,
    )
    if (r.status !== 200 || !r.data?.ok) {
      stageState.value = { ...stageState.value, [stage]: stateFromStatus(r.status) }
      return false
    }
    stageLists.value = { ...stageLists.value, [stage]: r.data.pieces }
    persistStageLists()
    stageState.value = { ...stageState.value, [stage]: 'idle' }
    return true
  } catch {
    stageState.value = { ...stageState.value, [stage]: navigator.onLine === false ? 'offline' : 'error' }
    return false
  }
}

const detailCache = new Map<number, PoetryPieceDetail>()

/** 单篇详情（内存缓存；区分 ok / auth / offline / error 以便页面给出准确提示） */
export async function fetchPiece(
  id: number,
): Promise<{ status: 'ok'; piece: PoetryPieceDetail } | { status: 'auth' | 'offline' | 'error' }> {
  const cached = detailCache.get(id)
  if (cached) return { status: 'ok', piece: cached }
  try {
    const r = await fetchJson<{ ok: boolean; piece: PoetryPieceDetail }>(`/api/poetry/piece/${id}`)
    if (r.status !== 200 || !r.data?.ok || !r.data.piece) {
      return { status: stateFromStatus(r.status) as 'auth' | 'offline' | 'error' }
    }
    detailCache.set(id, r.data.piece)
    return { status: 'ok', piece: r.data.piece }
  } catch {
    return { status: navigator.onLine === false ? 'offline' : 'error' }
  }
}

// ---------------------------------------------------------------- 进度读写
/** 某学段已背篇数：只统计该学段简表里真实存在的 pieceKey（进度中残留的失效键不计入） */
export function markedCountOf(stage: string): number {
  const list = stageLists.value[stage]
  if (!list) return 0
  let n = 0
  for (const p of list) {
    const e = progressMap.value[p.pieceKey]
    if (e?.marked) n += 1
  }
  return n
}

export function isMarked(pieceKey: string): boolean {
  return progressMap.value[pieceKey]?.marked === true
}

/** 标记/取消标记：乐观更新本机并入 outbox，联网后 LWW 同步（离线/失败不回滚） */
export function setMarked(pieceKey: string, marked: boolean): void {
  const prev = progressMap.value[pieceKey]?.updatedAt ?? 0
  const ts = Math.max(serverNow(), prev + 1)
  progressMap.value = {
    ...progressMap.value,
    [pieceKey]: { pieceKey, marked, updatedAt: ts, device: DEVICE },
  }
  persistProgress()
  outbox.value = mergeOutboxes(outbox.value, [{ pieceKey, marked: marked ? 1 : 0, updatedAt: ts, device: DEVICE }])
  persistOutbox()
  channel?.postMessage('changed')
  void syncProgress()
}

function scheduleRetry(): void {
  if (retryTimer !== undefined) return
  retryTimer = window.setTimeout(() => {
    retryTimer = undefined
    void syncProgress()
  }, retryDelay)
  retryDelay = Math.min(MAX_RETRY_MS, retryDelay * 2)
}

/** 进度同步：navigator.locks 选主防多标签重复提交；分批 ≤280 条；invalidIds 中的键从 outbox 剔除 */
export async function syncProgress(): Promise<void> {
  const locks = (
    navigator as Navigator & {
      locks?: { request: (n: string, o: { ifAvailable: boolean }, cb: (l: unknown) => Promise<void>) => Promise<void> }
    }
  ).locks
  if (locks?.request) {
    try {
      await locks.request('lulu-poetry-sync', { ifAvailable: true }, async (lock) => {
        if (!lock) return
        await doSyncProgress()
      })
      return
    } catch {
      /* locks 不可用：回退直接同步 */
    }
  }
  await doSyncProgress()
}

async function doSyncProgress(): Promise<void> {
  if (syncing) return
  if (retryTimer !== undefined) {
    window.clearTimeout(retryTimer)
    retryTimer = undefined
  }
  syncing = true
  poetrySyncState.value = 'syncing'
  const sent = outbox.value.slice(0, MAX_ITEMS_PER_POST)
  const sentKeys = new Set(sent.map(outboxKey))
  try {
    const r = await fetchJson<{
      ok: boolean
      serverTime?: number
      result?: { applied: number; skipped: number; invalidIds: string[] }
      progress?: PoetryProgressEntry[]
    }>('/api/poetry/progress', { method: 'POST', body: JSON.stringify({ items: sent }) })
    if (r.status !== 200 || !r.data?.ok) {
      const st = stateFromStatus(r.status)
      poetrySyncState.value = st
      if (st !== 'auth') scheduleRetry()
      return
    }
    if (typeof r.data.serverTime === 'number') adjustClockOffset(r.data.serverTime)
    const invalid = new Set(Array.isArray(r.data.result?.invalidIds) ? r.data.result.invalidIds : [])
    if (Array.isArray(r.data.progress)) mergeServerProgress(r.data.progress)
    // 按指纹移除已提交项；被服务端明确拒绝（invalidIds）的键也剔除，避免 outbox 永久重试卡死
    outbox.value = outbox.value.filter((x) => !sentKeys.has(outboxKey(x)) && !invalid.has(x.pieceKey))
    persistOutbox()
    poetrySyncState.value = 'idle'
    retryDelay = MIN_RETRY_MS
    if (outbox.value.length) queueMicrotask(() => void syncProgress())
  } catch {
    poetrySyncState.value = navigator.onLine === false ? 'offline' : 'error'
    scheduleRetry()
  } finally {
    syncing = false
  }
}

// ---------------------------------------------------------------- 启动与跨标签
function onStorage(e: StorageEvent): void {
  if (e.key === KEY.progress) {
    const incoming = readRecordLS<PoetryProgressEntry>(KEY.progress, isProgressEntry)
    // LWW 合并，不整表覆盖
    const map = { ...progressMap.value }
    for (const [k, v] of Object.entries(incoming)) {
      const cur = map[k]
      if (!cur || v.updatedAt >= cur.updatedAt) map[k] = v
    }
    progressMap.value = map
  } else if (e.key === KEY.outbox) {
    const incoming = readListLS<ProgressOutboxItem>(KEY.outbox, isOutboxItem)
    const merged = mergeOutboxes(outbox.value, incoming)
    if (merged.length !== outbox.value.length) {
      outbox.value = merged
      void syncProgress()
    }
  }
}

export function initPoetry(): void {
  if (started) return
  started = true
  window.addEventListener('storage', onStorage)
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('lulu-poetry')
      channel.addEventListener('message', (ev: MessageEvent) => {
        if (ev.data === 'changed') {
          const incoming = readListLS<ProgressOutboxItem>(KEY.outbox, isOutboxItem)
          const merged = mergeOutboxes(outbox.value, incoming)
          if (merged.length !== outbox.value.length) outbox.value = merged
          void syncProgress()
        }
      })
    }
  } catch {
    channel = null
  }
  window.addEventListener('online', () => {
    void syncProgress()
    if (!stageTotals.value.length || !STAGES.every((s) => stageLists.value[s]?.length)) void loadHome()
  })
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      void syncProgress()
      void loadHome()
    }
  })
  void syncProgress()
}
