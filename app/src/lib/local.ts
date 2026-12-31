/** 前端公共工具层：localStorage 安全读写、时钟偏移、API Key、设备识别。
 * 供 store.ts（番茄钟）与 poetry.ts（古诗文）共用，避免两套复制逻辑。 */
import { ref } from 'vue'

/** 本机存储异常（配额满/隐私模式）：内存态仍可用，但 UI 提示条告知用户 */
export const storageError = ref(false)

export function readLS<T>(key: string, fallback: T, isValid?: (v: unknown) => boolean): T {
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
export function readListLS<T>(key: string, itemValid: (v: unknown) => boolean): T[] {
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

export function readRecordLS<T>(key: string, valueValid: (v: unknown) => boolean): Record<string, T> {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, T> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (valueValid(v)) out[k] = v as T
    }
    return out
  } catch {
    return {}
  }
}

export function writeLS(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val))
    if (storageError.value) storageError.value = false
  } catch {
    // 存储满/隐私模式：内存态仍可用，但明确提示用户
    storageError.value = true
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

/** 会话/记录 id 规则（与服务端 ID_RE 一致） */
export function isValidId(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v)
}

// ---- 时钟偏移：由各模块的同步响应（serverTime）校准，写入新记录时使用 ----
let clockOffset = 0

export function adjustClockOffset(serverTime: number): void {
  if (typeof serverTime === 'number' && Number.isFinite(serverTime)) {
    const off = serverTime - Date.now()
    if (Math.abs(off) < 24 * 3600 * 1000) clockOffset = off
  }
}

export function serverNow(): number {
  return Date.now() + clockOffset
}

export function getApiKey(): string {
  try {
    const v = localStorage.getItem('lulu.apiKey') || (import.meta.env.VITE_LULU_API_KEY as string | undefined) || ''
    return v.trim()
  } catch {
    return ''
  }
}

export function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const key = getApiKey()
  if (key) headers['X-Lulu-Key'] = key
  return headers
}

export function detectDevice(): string {
  const ua = navigator.userAgent || ''
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad'
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/Android/.test(ua)) return 'Android'
  if (/Windows/.test(ua)) return 'Windows'
  if (/Macintosh/.test(ua)) return 'Mac'
  return 'Web'
}

/** 当前设备标签（本会话固定，用于记录来源） */
export const DEVICE = detectDevice()
