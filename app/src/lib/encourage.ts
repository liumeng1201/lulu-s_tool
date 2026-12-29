/** 计时结束后的随机鼓励语 */

const DONE = [
  '太棒啦！你又完成了一次专注！',
  '坚持就是超能力，你做到了！',
  '哇！专注力满格，叮咚！',
  '小小的坚持，大大的进步！',
  '你认真起来的样子真好看！',
  '又一颗番茄熟啦，收进小篮子！',
  '真厉害！休息一下，再来一颗吧～',
  '今天的你，比昨天又棒了一点点！',
  '专注小达人，说的就是你！',
  '完成啦！给自己一个大大的微笑吧！',
  '每一次专注，都在让大脑变强壮！',
  '你做到了！离小目标又近了一步！',
  '好棒！记得喝口水、看看远处哦～',
  '聚精会神的样子最可爱！',
  '加油！你的努力被看见啦！',
  '了不起！这就是坚持的力量！',
  '你战胜了分心小怪兽！',
  '叮咚～专注的小火车到站啦！',
  '太厉害啦，休息五分钟吧！',
  '专注的小船又前进了一大步！',
]

const REST = [
  '没关系，休息一下也很好～',
  '今天先到这里，下次继续加油！',
  '停一停也没关系，你已经很努力了！',
  '好好休息，下次再来收一颗番茄！',
  '诚实面对自己，也是一种勇敢！',
  '休息好了，随时都可以重新开始～',
  '慢一点也没关系，按自己的节奏来！',
]

const LAST_KEY = 'lulu.lastEncourage.v1'

function pick(list: string[], key: string): string {
  let last = -1
  try {
    const raw = localStorage.getItem(key)
    if (raw !== null) last = parseInt(raw, 10)
  } catch {
    /* ignore */
  }
  let idx = Math.floor(Math.random() * list.length)
  if (list.length > 1 && idx === last) idx = (idx + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length
  try {
    localStorage.setItem(key, String(idx))
  } catch {
    /* ignore */
  }
  return list[idx]
}

export function pickEncouragement(kind: 'done' | 'rest'): string {
  return kind === 'done' ? pick(DONE, LAST_KEY) : pick(REST, LAST_KEY + '.rest')
}
