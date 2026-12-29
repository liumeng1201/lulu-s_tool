/** 自我评价四档（4 分最高） */
export const EVAL_OPTIONS = [
  { score: 4, emoji: '🤩', label: '超级专注' },
  { score: 3, emoji: '😊', label: '认真专注' },
  { score: 2, emoji: '😅', label: '有点分心' },
  { score: 1, emoji: '😴', label: '有点累啦' },
] as const

export const EVAL_MAP: Record<number, { score: number; emoji: string; label: string }> = {
  4: EVAL_OPTIONS[0],
  3: EVAL_OPTIONS[1],
  2: EVAL_OPTIONS[2],
  1: EVAL_OPTIONS[3],
}
