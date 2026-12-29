export interface Session {
  id: string
  plannedSec: number
  actualSec: number
  startedAt: number
  endedAt: number
  completed: boolean
  evaluation: number | null
  device: string | null
  createdAt?: number
  updatedAt: number
  /** 服务端单调序号（同步辅助） */
  seq?: number
}

export type Op =
  | { op: 'upsert'; data: Session }
  | { op: 'delete'; id: string; deletedAt: number }

export interface ActiveTimer {
  id: string
  plannedSec: number
  startedAt: number
  endAt: number
  /** 暂停时保存的剩余毫秒数 */
  remainingMs: number
  paused: boolean
  source: 'quick' | 'custom'
}

export interface PendingDone {
  id: string
  plannedSec: number
  actualSec: number
  startedAt: number
  endedAt: number
  completed: boolean
  /** 是否已经写入同步队列 */
  recorded: boolean
  encouragement: string
}

export type SyncState = 'idle' | 'syncing' | 'offline' | 'error'
