/** 古诗文背诵的鼓励语库：短、正向、肯定努力，不做与他人/过去的比较。 */

/** 每背会一篇时的随机鼓励语（大约 15~20 条轮换，避免连续重复） */
export const PRAISE_MARK: string[] = [
  '太棒啦！又背会一篇～',
  '记忆力真厉害！',
  '背得真流利！',
  '积少成多，真了不起！',
  '这一篇拿下啦！🎉',
  '专注的小样子真好看！',
  '又向前迈了一大步！',
  '背得真认真，继续保持～',
  '哇！又收下一颗星星⭐',
  '坚持复习真了不起！',
  '好记性就是这样练出来的！',
  '这一篇也记牢啦，真棒！',
  '认真读、用心记，真厉害！',
  '每天进步一点点，超棒！',
  '你真会学习！',
  '这一篇被你拿下啦！💪',
  '越背越熟练啦～',
  '背诵小达人就是你！',
]

/** 今日已背达到 3 篇 / 5 篇的小目标鼓励语 */
export const PRAISE_TODAY: Record<number, string[]> = {
  3: ['今天已经背会 3 篇啦，真厉害！', '今天背会 3 篇，超棒的坚持！', '今天已经拿下 3 篇，了不起！'],
  5: ['今天已经背会 5 篇啦，太厉害了！', '今天 5 篇到手，真了不起！', '一天背会 5 篇，坚持得真好！'],
}

const lastPickIndex: Record<string, number> = {}

/** 从语池里随机挑一条，尽量避免和上一次重复 */
export function pickRandom(pool: string[], key = 'default'): string {
  if (!pool.length) return ''
  let i = Math.floor(Math.random() * pool.length)
  if (pool.length > 1 && i === lastPickIndex[key]) i = (i + 1) % pool.length
  lastPickIndex[key] = i
  return pool[i] ?? ''
}
