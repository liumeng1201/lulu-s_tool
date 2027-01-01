/** 提示音：Web Audio 合成，不依赖音频文件；需要在用户手势里先 unlockAudio() */

let ctx: AudioContext | null = null

type AudioCtor = typeof AudioContext

function getCtx(): AudioContext | null {
  if (ctx) return ctx
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor }
  const Ctor = w.AudioContext || w.webkitAudioContext
  if (!Ctor) return null
  try {
    ctx = new Ctor()
  } catch {
    ctx = null
  }
  return ctx
}

/** 用户点击“开始”或任意触摸时调用，解锁 iOS/Android 的自动播放限制 */
export function unlockAudio(): void {
  const c = getCtx()
  if (c && c.state === 'suspended') {
    void c.resume().catch(() => undefined)
  }
}

function note(c: AudioContext, freq: number, startAt: number, dur: number, gainPeak = 0.22): void {
  const osc = c.createOscillator()
  const g = c.createGain()
  osc.type = 'sine'
  osc.frequency.value = freq
  g.gain.setValueAtTime(0.0001, startAt)
  g.gain.exponentialRampToValueAtTime(gainPeak, startAt + 0.02)
  g.gain.exponentialRampToValueAtTime(0.0001, startAt + dur)
  osc.connect(g)
  g.connect(c.destination)
  osc.start(startAt)
  osc.stop(startAt + dur + 0.05)
}

/** 'done'：叮咚上行小旋律；'rest'：温柔下行两音；'tap'：轻点提示；
 *  'mark'：背会一篇的清脆双音；'milestone'：里程碑/全部背完的明亮小琶音。
 *  先 await resume() 再排程，避免 suspended 状态下音符在恢复前被跳过。 */
export async function playChime(kind: 'done' | 'rest' | 'tap' | 'mark' | 'milestone'): Promise<void> {
  const c = getCtx()
  if (!c) return
  try {
    if (c.state === 'suspended') await c.resume()
  } catch {
    return
  }
  if (c.state !== 'running') return
  const t = c.currentTime + 0.03
  if (kind === 'done') {
    const seq: Array<[number, number]> = [
      [523.25, 0],
      [659.25, 0.14],
      [783.99, 0.28],
      [1046.5, 0.42],
      [1046.5, 0.7],
    ]
    for (const [f, off] of seq) note(c, f, t + off, 0.5, 0.24)
  } else if (kind === 'rest') {
    note(c, 783.99, t, 0.35, 0.2)
    note(c, 587.33, t + 0.22, 0.5, 0.2)
  } else if (kind === 'mark') {
    note(c, 987.77, t, 0.16, 0.16)
    note(c, 1318.51, t + 0.09, 0.26, 0.16)
  } else if (kind === 'milestone') {
    const seq: Array<[number, number]> = [
      [783.99, 0],
      [987.77, 0.1],
      [1174.66, 0.2],
      [1567.98, 0.32],
    ]
    for (const [f, off] of seq) note(c, f, t + off, 0.34, 0.2)
  } else {
    note(c, 880, t, 0.12, 0.12)
  }
}

export function vibrate(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern)
    }
  } catch {
    /* ignore */
  }
}
