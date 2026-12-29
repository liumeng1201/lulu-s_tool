// 端到端走查：用无头 Edge + CDP 驱动真实页面（不依赖第三方库，Node 22 内置 WebSocket）
// 用法: node tests/e2e.mjs [baseUrl] [outDir]
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import path from 'node:path'

const BASE = process.argv[2] || 'http://127.0.0.1:12183'
const API_BASE = process.env.API_BASE || BASE
const OUT = process.argv[3] || 'D:/tools-for-lulu/.tmpdata/shots'
// 默认把域名映射到本机（测本地/隧道实例）；公网实测时设 E2E_HOST_IP=104.18.0.106（走真实 Cloudflare 边缘）
const HOST_MAP_IP = process.env.E2E_HOST_IP ?? '127.0.0.1'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const PORT = 9333
const PROFILE = 'D:/tools-for-lulu/.tmpdata/edge-e2e-profile'

rmSync(PROFILE, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })

let pass = 0
let fail = 0
function check(name, cond, extra = '') {
  if (cond) {
    pass++
    console.log('PASS  ' + name)
  } else {
    fail++
    console.log('FAIL  ' + name + (extra ? '  -> ' + extra : ''))
  }
}

const edge = spawn(EDGE, [
  '--headless=new',
  '--disable-gpu',
  '--hide-scrollbars',
  '--no-first-run',
  '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`,
  ...(HOST_MAP_IP ? [`--host-resolver-rules=MAP lulu.altare.bhawk.de5.net ${HOST_MAP_IP}`] : []),
  `--user-data-dir=${PROFILE}`,
  'about:blank'
], { stdio: 'ignore' })

async function waitFor(fn, timeout = 15000, step = 150) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    try {
      const v = await fn()
      if (v) return v
    } catch {
      /* retry */
    }
    await sleep(step)
  }
  throw new Error('waitFor timeout')
}

let ws
let nextId = 1
const pending = new Map()

async function connect() {
  const ver = await waitFor(async () => {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`)
    return r.ok ? r.json() : null
  })
  ws = new WebSocket(ver.webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.onopen = res
    ws.onerror = rej
  })
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) rej(new Error(msg.error.message))
      else res(msg.result)
    }
  }
}

function send(method, params = {}, sessionId) {
  const id = nextId++
  const payload = { id, method, params }
  if (sessionId) payload.sessionId = sessionId
  ws.send(JSON.stringify(payload))
  return new Promise((res, rej) => pending.set(id, { res, rej }))
}

async function newPage(url, { browserContextId, preload } = {}) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  await send('Page.enable', {}, sessionId)
  await send('Runtime.enable', {}, sessionId)
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessionId)
  if (preload) await send('Page.addScriptToEvaluateOnNewDocument', { source: preload }, sessionId)
  await send('Page.navigate', { url }, sessionId)
  await sleep(900)
  return { sessionId, targetId }
}

async function reload(sessionId) {
  await send('Page.reload', {}, sessionId)
  await sleep(1000)
}

async function evalIn(sessionId, expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
  if (r.exceptionDetails) throw new Error('eval error: ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text))
  return r.result.value
}

async function shot(sessionId, name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId)
  writeFileSync(path.join(OUT, name + '.png'), Buffer.from(data, 'base64'))
  console.log('shot  ' + name)
}

async function clickText(sessionId, text, idx = 0) {
  const ok = await evalIn(sessionId, `(() => {
    const els = [...document.querySelectorAll('button')].filter(b => b.innerText.replace(/\\s+/g, ' ').includes(${JSON.stringify(text)}));
    if (els[${idx}]) { els[${idx}].click(); return true }
    return false
  })()`)
  if (!ok) throw new Error('button not found: ' + text)
  await sleep(380)
}

async function textOf(sessionId) {
  return evalIn(sessionId, 'document.body.innerText')
}

async function setRange(sessionId, value) {
  await evalIn(sessionId, `(() => { const el=document.querySelector('input[type=range]'); el.value='${value}'; el.dispatchEvent(new Event('input',{bubbles:true})); })()`)
  await sleep(180)
}

const apiSessions = async () => (await (await fetch(API_BASE + '/api/sessions', { headers: { 'X-Forwarded-Host': 'lulu.altare.bhawk.de5.net' } })).json()).sessions

const FAST_CLOCK = `(() => {
  const orig = Date.now.bind(Date);
  const t0 = orig();
  Date.now = () => t0 + (orig() - t0) * 80;
})()`

try {
  await connect()

  // ================= 设备 A（正常时钟）=================
  const a = await newPage(BASE + '/')
  const s = a.sessionId
  await sleep(500)

  // ---- 1. 首页 ----
  let txt = await textOf(s)
  check('home: 快速开始 & 自定义计时 rendered', txt.includes('快速开始') && txt.includes('自定义计时') && txt.includes('开始专注'))
  try {
    await waitFor(async () => (await textOf(s)).includes('已同步'), 4000)
    txt = await textOf(s)
  } catch {
    /* fall through to check */
  }
  check('home: sync chip shows 已同步', /已同步/.test(txt), txt.slice(0, 80))
  await shot(s, '01-home')

  // ---- 2. 快速计时 25 分钟 ----
  await evalIn(s, `(() => { const b=[...document.querySelectorAll('button')].find(x=>x.getAttribute('aria-label')==='开始 25 分钟计时'); b.click(); })()`)
  await sleep(1600)
  txt = await textOf(s)
  check('timer: countdown running (24:5x)', txt.includes('专注中') && /24:5\d/.test(txt), txt.slice(0, 160))
  await shot(s, '02-timer-running')

  // ---- 3. 暂停：时钟冻结 ----
  await clickText(s, '暂停一下')
  const t1 = await evalIn(s, `document.querySelector('.t-clock').innerText`)
  await sleep(1100)
  const t2 = await evalIn(s, `document.querySelector('.t-clock').innerText`)
  txt = await textOf(s)
  check('timer: pause freezes clock', t1 === t2 && txt.includes('已暂停'), `${t1} vs ${t2}`)
  await shot(s, '03-timer-paused')

  // ---- 4. 提前结束 -> 二次确认 -> 取消 ----
  await clickText(s, '提前结束计时')
  txt = await textOf(s)
  check('confirm: dialog appears', txt.includes('要提前结束计时吗') && txt.includes('继续加油') && txt.includes('确定结束'))
  await shot(s, '04-confirm-early-end')
  await clickText(s, '继续加油')
  await sleep(300)
  txt = await textOf(s)
  check('confirm: cancel keeps timer paused', !txt.includes('要提前结束计时吗') && txt.includes('已暂停'))

  // ---- 5. 提前结束 -> 确定 -> 鼓励语 + 自评 ----
  await clickText(s, '提前结束计时')
  await clickText(s, '确定结束')
  await sleep(800)
  txt = await textOf(s)
  check('done(early): shows encouragement + eval', txt.includes('先休息一下') && txt.includes('超级专注') && txt.includes('就选它'), txt.slice(0, 200))
  await shot(s, '05-done-early')
  await clickText(s, '超级专注')
  await sleep(250)
  await shot(s, '06-done-early-selected')
  await clickText(s, '就选它')
  await sleep(800)
  txt = await textOf(s)
  check('done(early): closed and back to home', txt.includes('快速开始'))

  let list = await apiSessions()
  const early = list.find((x) => x.completed === false)
  check('api: early session recorded with evaluation=4', !!early && early.evaluation === 4 && early.plannedSec === 1500 && early.actualSec < 60, JSON.stringify(list))

  // ================= 设备 A2：快进时钟页面，验证“自然完成” =================
  const fast = await newPage(BASE + '/', { preload: FAST_CLOCK })
  const sf = fast.sessionId
  await setRange(sf, 1)
  await clickText(sf, '开始专注')
  await waitFor(async () => (await textOf(sf)).includes('完成啦'), 9000)
  await sleep(600)
  txt = await textOf(sf)
  check('done(completed): celebration shows', txt.includes('叮咚！完成啦') && txt.includes('专注了 1 分钟') && txt.includes('收获番茄'), txt.slice(0, 200))
  await shot(sf, '07-done-completed')
  await clickText(sf, '认真专注')
  await sleep(250)
  await clickText(sf, '就选它')
  await sleep(700)
  list = await apiSessions()
  const done = list.find((x) => x.completed === true)
  check('api: completed session recorded with evaluation=3', !!done && done.evaluation === 3 && done.plannedSec === 60 && done.actualSec === 60, JSON.stringify(list))
  await send('Target.closeTarget', { targetId: fast.targetId })
  await sleep(400)

  // ================= 回到设备 A（重新载入，拿到同步后的状态）=================
  await reload(s)
  await clickText(s, '历史')
  await sleep(700)
  txt = await textOf(s)
  check('history: shows both records grouped', txt.includes('我的计时记录') && txt.includes('今天') && txt.includes('已完成') && txt.includes('提前结束'))
  let items = await evalIn(s, `document.querySelectorAll('.item').length`)
  check('history: 2 items', items === 2, String(items))
  await shot(s, '08-history')

  await evalIn(s, `(() => { const b=[...document.querySelectorAll('.seg-btn')].find(x=>x.innerText.includes('未完成')); b.click(); })()`)
  await sleep(500)
  await shot(s, '09-history-undone')
  items = await evalIn(s, `document.querySelectorAll('.item').length`)
  check('history: undone filter shows 1 item', items === 1, String(items))
  await evalIn(s, `document.querySelector('.i-del').click()`)
  await sleep(450)
  txt = await textOf(s)
  check('history: delete confirm dialog', txt.includes('删除这条记录吗'))
  await shot(s, '10-history-delete-confirm')
  await clickText(s, '不要删')
  await sleep(350)

  // ================= 离线记录 + 恢复同步 =================
  await send('Network.enable', {}, s)
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 }, s)
  await sleep(300)
  await clickText(s, '计时')
  await sleep(400)
  await setRange(s, 2)
  await clickText(s, '开始专注')
  await sleep(1300)
  await clickText(s, '提前结束计时')
  await clickText(s, '确定结束')
  await sleep(900)
  await clickText(s, '先不评价')
  await sleep(700)
  txt = await textOf(s)
  check('offline: chip shows local-saved state', txt.includes('离线'), txt.slice(0, 160))
  const outboxLen = await evalIn(s, `JSON.parse(localStorage.getItem('lulu.outbox.v1')||'[]').length`)
  check('offline: op queued in outbox', outboxLen === 1, String(outboxLen))
  await clickText(s, '历史')
  await sleep(600)
  await shot(s, '11-history-offline')
  txt = await textOf(s)
  check('offline: history shows offline note + local item', txt.includes('联网后会自动同步') && txt.includes('3 次'), txt.slice(0, 300))

  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, s)
  await evalIn(s, `window.dispatchEvent(new Event('online'))`)
  await sleep(1500)
  list = await apiSessions()
  const outboxAfter = await evalIn(s, `JSON.parse(localStorage.getItem('lulu.outbox.v1')||'[]').length`)
  check('online: outbox flushed to server', list.length === 3 && outboxAfter === 0, `server=${list.length} outbox=${outboxAfter}`)
  txt = await textOf(s)
  check('online: chip back to 已同步', txt.includes('已同步'), txt.slice(0, 120))

  // ================= 设备 B（全新浏览器上下文 = 全新 localStorage）=================
  const { browserContextId } = await send('Target.createBrowserContext')
  const b = await newPage(BASE + '/', { browserContextId })
  const sb = b.sessionId
  await sleep(900)
  txt = await textOf(sb)
  check('device B: today stats fetched from server', txt.includes('今天已专注 3 次'), txt.slice(0, 200))
  await clickText(sb, '历史')
  await sleep(700)
  const itemsB = await evalIn(sb, `document.querySelectorAll('.item').length`)
  check('device B: history shows 3 sessions', itemsB === 3, String(itemsB))
  await shot(sb, '12-deviceB-history')

  console.log(`\nRESULT pass=${pass} fail=${fail}`)
  process.exitCode = fail ? 1 : 0
} catch (e) {
  console.error('E2E ERROR:', e)
  process.exitCode = 2
} finally {
  try {
    await send('Browser.close')
  } catch {
    /* ignore */
  }
  await sleep(500)
  try {
    edge.kill()
  } catch {
    /* ignore */
  }
  setTimeout(() => process.exit(process.exitCode || 0), 300)
}
