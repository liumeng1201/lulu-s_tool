// 前端纯函数单测：node --experimental-strip-types tests/test_format.mjs
import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MOD = pathToFileURL(path.join(REPO, 'app', 'src', 'lib', 'format.ts')).href

const { fmtClock, fmtDuration, fmtMinutes, fmtDayLabel, startOfWeek } = await import(MOD)

let pass = 0
function check(name, fn) {
  fn()
  pass++
  console.log('PASS  ' + name)
}

check('fmtDuration and fmtMinutes share identical rules (no "0 分钟" mismatch)', () => {
  for (const sec of [0, 1, 29, 30, 45, 90, 600, 3600, 3900]) {
    assert.equal(fmtDuration(sec), fmtMinutes(sec))
  }
  assert.equal(fmtDuration(45), '1 分钟')
  assert.equal(fmtDuration(0), '0 分钟')
  assert.equal(fmtDuration(3900), '1 小时 5 分钟')
  assert.equal(fmtDuration(3600), '1 小时')
})

check('fmtClock formats mm:ss with ceil and zero floor', () => {
  assert.equal(fmtClock(65), '01:05')
  assert.equal(fmtClock(0), '00:00')
  assert.equal(fmtClock(-5), '00:00')
  assert.equal(fmtClock(6000), '100:00')
})

check('startOfWeek is Monday 00:00', () => {
  // 2026-12-29 是周二 -> 本周一为 2026-12-28
  const mon = startOfWeek(new Date(2026, 11, 29, 15, 0).getTime())
  const d = new Date(mon)
  assert.equal(d.getDay(), 1)
  assert.equal(d.getDate(), 28)
  assert.equal(d.getHours(), 0)
})

// 在指定 TZ 子进程中用固定“当前时间”测试跨夏令时/跨午夜日期标签
for (const [tz, isoNow, tsList] of [
  // 2026-11-01 为美国夏令时结束日（25 小时日），“现在”设为 11-02 早晨，昨天应为 11-01
  ['America/New_York', '2026-11-02T12:00:00Z', [new Date('2026-11-01T17:00:00Z').getTime()]],
  // 2026-03-08 为夏令时开始日（23 小时日），“现在”设为 03-09 早晨，昨天应为 03-08
  ['America/New_York', '2026-03-09T12:00:00Z', [new Date('2026-03-08T17:00:00Z').getTime()]],
  ['Asia/Shanghai', '2026-12-29T16:00:00Z', [new Date('2026-12-28T16:00:00Z').getTime()]]
]) {
  const script = `
    const RealDate = Date;
    const fixed = new RealDate(${JSON.stringify(isoNow)}).getTime();
    class FakeDate extends RealDate {
      constructor(...args) { if (args.length === 0) super(fixed); else super(...args); }
      static now() { return fixed; }
    }
    globalThis.Date = FakeDate;
    const m = await import(${JSON.stringify(MOD)});
    const labels = [${tsList.join(',')}].map((ts) => m.fmtDayLabel(ts));
    if (labels[0] !== '昨天') { console.error('bad label', labels); process.exit(1); }
  `
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', script], {
    env: { ...process.env, TZ: tz },
    encoding: 'utf8'
  })
  check(`fmtDayLabel DST/timezone safe under TZ=${tz} (${isoNow})`, () => {
    assert.equal(r.status, 0, r.stderr)
  })
}

console.log(`\nALL PASS (${pass} checks)`)
