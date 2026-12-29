const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function pad2(n: number): string {
  return n < 10 ? '0' + n : '' + n
}

/** 秒 → mm:ss（向上取整到秒，超过 99 分钟也正常显示） */
export function fmtClock(totalSec: number): string {
  const s = Math.max(0, Math.ceil(totalSec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${pad2(m)}:${pad2(r)}`
}

/** 秒 → 分钟整数：正数不足 1 分钟记为 1 分钟，非正数记为 0，避免出现“0 分钟”歧义 */
function toWholeMinutes(sec: number): number {
  if (!(sec > 0)) return 0
  return Math.max(1, Math.round(sec / 60))
}

/** 秒 → “25 分钟” / “1 小时 5 分钟”（四舍五入到分钟；正数最小 1 分钟） */
export function fmtMinutes(sec: number): string {
  const totalMin = toWholeMinutes(sec)
  if (totalMin < 60) return `${totalMin} 分钟`
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分钟`
}

/** 秒 → 时长文案（与 fmtMinutes 完全同一套换算规则，保证统计卡片与历史明细一致） */
export function fmtDuration(sec: number): string {
  return fmtMinutes(sec)
}

export function fmtTimeOfDay(ts: number): string {
  const d = new Date(ts)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** 日期分组标题：今天 / 昨天 / 12月27日 周六（按本地日期分量用 UTC 零点求差，不受夏令时 23/25 小时日影响；统一本地时区展示） */
export function fmtDayLabel(ts: number): string {
  const d = new Date(ts)
  const today = new Date()
  const utcDay = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate())
  const diffDays = Math.round((utcDay(today) - utcDay(d)) / 86400000)
  if (diffDays === 0) return '今天'
  if (diffDays === 1) return '昨天'
  const year = d.getFullYear() !== today.getFullYear() ? `${d.getFullYear()}年` : ''
  return `${year}${d.getMonth() + 1}月${d.getDate()}日 ${WEEK[d.getDay()]}`
}

export function startOfDay(ts: number): number {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** 周一为一周开始 */
export function startOfWeek(ts: number): number {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  const day = (d.getDay() + 6) % 7
  d.setDate(d.getDate() - day)
  return d.getTime()
}
