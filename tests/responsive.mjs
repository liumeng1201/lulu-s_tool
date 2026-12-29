// 多尺寸一屏自适应走查：用无头 Edge + CDP 实测首页与倒计时页是否无滚动、无遮挡
// 用法: node tests/responsive.mjs [baseUrl] [outDir]
// 公网实测可设 E2E_HOST_IP=104.18.0.106（走真实 Cloudflare 边缘）
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import path from 'node:path'

const BASE = process.argv[2] || 'https://lulu.altare.bhawk.de5.net'
const OUT = process.argv[3] || 'D:/tools-for-lulu/.tmpdata/responsive'
const HOST_MAP_IP = process.env.E2E_HOST_IP ?? '127.0.0.1'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const PORT = 9334
const PROFILE = 'D:/tools-for-lulu/.tmpdata/edge-responsive-profile'

const SIZES = [
  { name: '360x640', w: 360, h: 640, mustFit: true },
  { name: '375x667', w: 375, h: 667, mustFit: true },
  { name: '390x680', w: 390, h: 680, mustFit: true },
  { name: '390x844', w: 390, h: 844, mustFit: true },
  { name: '430x932', w: 430, h: 932, mustFit: true },
  { name: '768x1024', w: 768, h: 1024, mustFit: true },
  { name: '1280x800', w: 1280, h: 800, mustFit: true },
  { name: '390x480', w: 390, h: 480, mustFit: false } // 极矮屏兜底，仅记录
]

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
    } catch { /* retry */ }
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

async function evalIn(sessionId, expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
  if (r.exceptionDetails) throw new Error('eval error: ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text))
  return r.result.value
}

async function shot(sessionId, name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId)
  writeFileSync(path.join(OUT, name + '.png'), Buffer.from(data, 'base64'))
}

const MEASURE = `(() => {
  const nav = document.querySelector('.nav');
  const navTop = nav ? nav.getBoundingClientRect().top : window.innerHeight;
  const main = document.querySelector('.main');
  const last = document.querySelector('.foot-tip') || document.querySelector('.t-end');
  const buttons = [...document.querySelectorAll('button')].filter(b => b.offsetParent !== null && !b.closest('.nav') && !b.closest('.dlg-mask'));
  const out = buttons.filter(b => {
    const r = b.getBoundingClientRect();
    return r.right > window.innerWidth + 1 || r.left < -1 || r.bottom > navTop + 1 || r.top < -1;
  }).map(b => b.innerText.replace(/\\s+/g, ' ').slice(0, 18));
  return {
    w: window.innerWidth,
    h: window.innerHeight,
    scrollH: document.documentElement.scrollHeight,
    scrollW: document.documentElement.scrollWidth,
    mainScrollH: main ? main.scrollHeight : 0,
    mainClientH: main ? main.clientHeight : 0,
    navTop: Math.round(navTop),
    lastBottom: last ? Math.round(last.getBoundingClientRect().bottom) : 0,
    outOfBounds: out,
    page: last && last.classList.contains('foot-tip') ? 'home' : 'timer'
  };
})()`

try {
  await connect()
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true })
  await send('Page.enable', {}, s)
  await send('Runtime.enable', {}, s)
  await send('Emulation.setTouchEmulationEnabled', { enabled: true }, s)

  for (const sz of SIZES) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: sz.w, height: sz.h, deviceScaleFactor: 2, mobile: sz.w < 700
    }, s)
    await send('Page.navigate', { url: BASE + '/' }, s)
    await sleep(1200)
    await waitFor(async () => (await evalIn(s, `document.body.innerText`)).includes('快速开始'), 6000)

    // 首页测量
    const home = await evalIn(s, MEASURE)
    await shot(s, `${sz.name}-home`)
    const homeOk = home.scrollH <= home.h + 1 && home.mainScrollH <= home.mainClientH + 1 &&
      home.lastBottom <= home.navTop + 1 && home.scrollW <= home.w + 1 && home.outOfBounds.length === 0
    if (sz.mustFit) check(`${sz.name} home fits one screen`, homeOk, JSON.stringify(home))
    else {
      console.log(`INFO  ${sz.name} home (fallback) mainScrollH=${home.mainScrollH} mainClientH=${home.mainClientH}`)
      check(`${sz.name} home fallback scrollable`, home.mainScrollH > home.mainClientH + 10, JSON.stringify(home))
    }

    // 开始 25 分钟计时，测量倒计时页
    await evalIn(s, `document.querySelector('button[aria-label="开始 25 分钟计时"]').click()`)
    await sleep(700)
    const timer = await evalIn(s, MEASURE)
    await shot(s, `${sz.name}-timer`)
    const timerOk = timer.scrollH <= timer.h + 1 && timer.mainScrollH <= timer.mainClientH + 1 &&
      timer.lastBottom <= timer.navTop + 1 && timer.scrollW <= timer.w + 1 && timer.outOfBounds.length === 0
    if (sz.mustFit) check(`${sz.name} timer fits one screen`, timerOk, JSON.stringify(timer))
    else {
      console.log(`INFO  ${sz.name} timer (fallback) mainScrollH=${timer.mainScrollH} mainClientH=${timer.mainClientH}`)
      check(`${sz.name} timer fallback scrollable`, timer.mainScrollH > timer.mainClientH + 10, JSON.stringify(timer))
    }

    // 清除本机 active 状态，避免影响下一个尺寸
    await evalIn(s, `localStorage.removeItem('lulu.active.v1')`)
  }

  console.log(`\nRESULT pass=${pass} fail=${fail}`)
  process.exitCode = fail ? 1 : 0
} catch (e) {
  console.error('RESPONSIVE ERROR:', e)
  process.exitCode = 2
} finally {
  try { await send('Browser.close') } catch { /* ignore */ }
  await sleep(500)
  try { edge.kill() } catch { /* ignore */ }
  setTimeout(() => process.exit(process.exitCode || 0), 300)
}
