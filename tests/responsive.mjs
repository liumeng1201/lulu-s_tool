// 多尺寸与动态视口一屏自适应走查：用无头 Edge/Chrome + CDP 实测首页与倒计时页
//
// - 默认（不传 baseUrl）自动启动隔离本地后端，可离线复现。
// - 除静态尺寸外，额外测试【不刷新页面】动态改变视口高度（模拟手机浏览器地址栏收起/展开）、
//   横屏旋转、系统大字体放大下的表现，以及极端矮屏时单容器兜底滚动可达底栏之上的按钮。
//
// 用法: node tests/responsive.mjs [baseUrl] [outDir]
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync, mkdtempSync, existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ARGS = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const TARGET = ARGS[0] || process.env.RESPONSIVE_BASE_URL || ''
function isLoopbackUrl(u) {
  try {
    const h = new URL(u).hostname
    return h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1'
  } catch {
    return false
  }
}
if (TARGET && !isLoopbackUrl(TARGET) && process.env.E2E_ALLOW_PUBLIC !== '1') {
  console.error('拒绝向非本机地址运行浏览器测试！默认测试会自动启动隔离后端；如确需测外部实例（只读页面+本地计时，不写接口），请设 E2E_ALLOW_PUBLIC=1。')
  process.exit(2)
}
const OUT = ARGS[1] || path.join(REPO, '.tmpdata', 'responsive')
const TMP_ROOT = mkdtempSync(path.join(os.tmpdir(), 'lulu-resp-'))

function findBrowser() {
  if (process.env.BROWSER_PATH) return process.env.BROWSER_PATH
  const candidates = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/microsoft-edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ]
  for (const p of candidates) if (existsSync(p)) return p
  throw new Error('未找到 Edge/Chrome，请通过环境变量 BROWSER_PATH 指定浏览器路径')
}

function freePort() {
  return new Promise((res) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => res(p))
    })
  })
}

const EDGE = findBrowser()
const PORT = await freePort()
const EDGE_DEBUG_PORT = await freePort()
const PROFILE = path.join(TMP_ROOT, 'edge-profile')

const SIZES = [
  { name: '360x640', w: 360, h: 640, mustFit: true },
  { name: '390x640', w: 390, h: 640, mustFit: true },
  { name: '375x667', w: 375, h: 667, mustFit: true },
  { name: '390x680', w: 390, h: 680, mustFit: true },
  { name: '390x844', w: 390, h: 844, mustFit: true },
  { name: '430x932', w: 430, h: 932, mustFit: true },
  { name: '768x1024', w: 768, h: 1024, mustFit: true },
  { name: '1280x800', w: 1280, h: 800, mustFit: true },
  { name: '390x480', w: 390, h: 480, mustFit: false },
  { name: '844x390', w: 844, h: 390, mustFit: false } // 手机横屏极矮
]

mkdirSync(OUT, { recursive: true })

let BASE = TARGET
let backendProc = null

async function startIsolatedBackend() {
  const port = await freePort()
  const py = process.env.PYTHON || 'python'
  backendProc = spawn(py, [path.join(REPO, 'server', 'server.py')], {
    env: {
      ...process.env,
      LULU_PORT: String(port),
      LULU_WEB: path.join(REPO, 'web'),
      LULU_DATA: path.join(TMP_ROOT, 'data'),
      LULU_BACKUP: path.join(TMP_ROOT, 'backup'),
      LULU_LOG_FILE: path.join(TMP_ROOT, 'lulu.log'),
      LULU_TEST_MODE: '1'
    },
    stdio: 'ignore'
  })
  const base = `http://127.0.0.1:${port}`
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(base + '/api/health')
      if (r.ok) return base
    } catch { /* retry */ }
    await sleep(150)
  }
  throw new Error('隔离后端启动失败')
}

let pass = 0
let fail = 0
function check(name, cond, extra = '') {
  if (cond) {
    pass++
    console.log('PASS  ' + name)
  } else {
    fail++
    console.log('FAIL  ' + name + (extra ? '  -> ' + String(extra).slice(0, 400) : ''))
  }
}

let ws
let nextId = 1
const pending = new Map()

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

async function connect() {
  const ver = await waitFor(async () => {
    try {
      const r = await fetch(`http://127.0.0.1:${EDGE_DEBUG_PORT}/json/version`)
      return r.ok ? r.json() : null
    } catch {
      return null
    }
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

async function setViewport(s, w, h, mobile) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile }, s)
}

/** 无头浏览器下 100dvh 在 CDP 视口切换后偶发不重算（环境怪癖，真机无此问题）：校验 .app 实际高度并重试 */
async function setViewportStable(s, w, h, mobile) {
  for (let i = 0; i < 5; i++) {
    await setViewport(s, w, h, mobile)
    await sleep(250)
    const appH = await evalIn(s, `Math.round(document.querySelector('.app')?.getBoundingClientRect().height || 0)`)
    if (Math.abs(appH - h) <= 2) return true
  }
  return false
}

const MEASURE = `(() => {
  const nav = document.querySelector('.nav');
  const navTop = nav ? nav.getBoundingClientRect().top : window.innerHeight;
  const main = document.querySelector('.main');
  const homeEl = document.querySelector('.page.home');
  const timerEl = document.querySelector('.page.timer');
  const page = homeEl || timerEl;
  const last = homeEl ? document.querySelector('.foot-tip') : (document.querySelector('.t-end') || document.querySelector('.t-pause-btn'));
  const mainStyle = main ? getComputedStyle(main) : null;
  const buttons = [...document.querySelectorAll('button')].filter(b => b.offsetParent !== null && !b.closest('.nav') && !b.closest('.dlg-mask') && !b.closest('.done'));
  const out = buttons.filter(b => {
    const r = b.getBoundingClientRect();
    return r.right > window.innerWidth + 1 || r.left < -1 || r.bottom > navTop + 1 || r.top < -1;
  }).map(b => (b.getAttribute('aria-label') || b.innerText || '').replace(/\s+/g, ' ').slice(0, 18));
  return {
    w: window.innerWidth,
    h: window.innerHeight,
    docScrollH: document.documentElement.scrollHeight,
    scrollW: document.documentElement.scrollWidth,
    pageScrollH: page ? page.scrollHeight : 0,
    pageClientH: page ? page.clientHeight : 0,
    mainOverflowY: mainStyle ? mainStyle.overflowY : '',
    navTop: Math.round(navTop),
    navH: Math.round(nav ? nav.getBoundingClientRect().height : 0),
    mainPadB: Math.round(parseFloat(mainStyle ? mainStyle.paddingBottom : '0') || 0),
    lastBottom: last ? Math.round(last.getBoundingClientRect().bottom) : 0,
    outOfBounds: out,
    pageKind: homeEl ? 'home' : 'timer'
  };
})()`

const fits = (m) => {
  return m.docScrollH <= m.h + 1 && m.pageScrollH <= m.pageClientH + 1 &&
    m.lastBottom <= m.navTop + 1 && m.scrollW <= m.w + 1 && m.outOfBounds.length === 0 && m.mainOverflowY === 'hidden'
}

const MEASURE_DONE = `(() => {
  const done = document.querySelector('.done');
  if (!done) return null;
  const skip = document.querySelector('.done-skip');
  return {
    h: window.innerHeight,
    w: window.innerWidth,
    doneClientH: done.clientHeight,
    doneScrollH: done.scrollHeight,
    skipBottom: skip ? Math.round(skip.getBoundingClientRect().bottom) : 0,
    scrollW: document.documentElement.scrollWidth,
    overflowY: getComputedStyle(done).overflowY
  };
})()`

const fitsDone = (m) => !!m && m.doneScrollH <= m.doneClientH + 1 && m.skipBottom <= m.h + 1 && m.scrollW <= m.w + 1

async function checkDoneFallback(s, label, m) {
  const after = await evalIn(s, `(() => {
    const done = document.querySelector('.done');
    if (!done) return null;
    done.scrollTop = done.scrollHeight;
    const skip = document.querySelector('.done-skip');
    return { skipBottom: skip ? Math.round(skip.getBoundingClientRect().bottom) : 0, h: window.innerHeight, overflowY: getComputedStyle(done).overflowY, scrollW: document.documentElement.scrollWidth, w: window.innerWidth };
  })()`)
  check(`${label} done fallback reachable`, !!after && after.overflowY === 'auto' && after.skipBottom <= after.h + 1 && after.scrollW <= after.w + 1,
    JSON.stringify({ m, after }))
}

const SHOW_DONE = `(() => {
  const d = { id: 'resp-done-' + Math.random().toString(36).slice(2, 10), plannedSec: 1500, actualSec: 1500,
    startedAt: Date.now() - 1500000, endedAt: Date.now(), completed: true, recorded: true,
    encouragement: '你认真起来的样子真好看，每一次坚持都了不起！' };
  localStorage.setItem('lulu.done.v1', JSON.stringify(d));
  window.dispatchEvent(new StorageEvent('storage', { key: 'lulu.done.v1' }));
})()`

const HIDE_DONE = `(() => {
  localStorage.setItem('lulu.done.v1', 'null');
  window.dispatchEvent(new StorageEvent('storage', { key: 'lulu.done.v1' }));
})()`

async function checkFallbackReachable(s, label, m) {
  const after = await evalIn(s, `(() => {
    const page = document.querySelector('.page.home, .page.timer');
    page.scrollTop = page.scrollHeight;
    const target = page.classList.contains('home') ? document.querySelector('.foot-tip') : (document.querySelector('.t-end') || document.querySelector('.t-pause-btn'));
    const nav = document.querySelector('.nav');
    const navTop = nav ? nav.getBoundingClientRect().top : window.innerHeight;
    return { lastBottom: target ? Math.round(target.getBoundingClientRect().bottom) : 0, navTop: Math.round(navTop), scrollW: document.documentElement.scrollWidth, w: window.innerWidth, scrolled: Math.round(page.scrollTop) };
  })()`)
  const fitsDirectly = m.pageScrollH <= m.pageClientH + 1
  check(`${label} extreme: fits directly or scrollable to bottom`,
    fitsDirectly
      ? after.lastBottom <= after.navTop + 1 && after.scrollW <= after.w + 1
      : m.pageScrollH > m.pageClientH + 10 && after.scrolled > 0 && after.lastBottom <= after.navTop + 1 && after.scrollW <= after.w + 1,
    JSON.stringify({ m: m.pageScrollH + '/' + m.pageClientH, after }))
}
try {
  if (!BASE) BASE = await startIsolatedBackend()
  const edge = spawn(EDGE, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${EDGE_DEBUG_PORT}`,
    `--user-data-dir=${PROFILE}`,
    'about:blank'
  ], { stdio: 'ignore' })

  try {
    await connect()
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    let { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true })
    await send('Page.enable', {}, s)
    await send('Runtime.enable', {}, s)
    await send('Emulation.setTouchEmulationEnabled', { enabled: true }, s)

    for (const sz of SIZES) {
      await setViewportStable(s, sz.w, sz.h, sz.w < 700)
      await send('Page.navigate', { url: BASE + '/' }, s)
      await sleep(1100)
      await waitFor(async () => (await evalIn(s, `document.body.innerText`)).includes('快速开始'), 6000)
      // 清掉上个尺寸留下的活动计时，确保测的是首页
      await evalIn(s, `if (document.querySelector('.page.timer')) localStorage.setItem('lulu.active.v1', 'null'), location.reload()`)
      await sleep(600)
      await waitFor(async () => (await evalIn(s, `document.body.innerText`)).includes('快速开始'), 6000)

      const home = await evalIn(s, MEASURE)
      await shot(s, `${sz.name}-home`)
      if (sz.mustFit) check(`${sz.name} home fits one screen`, fits(home), JSON.stringify(home))
      else await checkFallbackReachable(s, `${sz.name} home`, home)

      await evalIn(s, `document.querySelector('button[aria-label="开始 25 分钟计时"]').click()`)
      await sleep(700)
      const timer = await evalIn(s, MEASURE)
      await shot(s, `${sz.name}-timer`)
      if (sz.mustFit) check(`${sz.name} timer fits one screen`, fits(timer), JSON.stringify(timer))
      else await checkFallbackReachable(s, `${sz.name} timer`, timer)

      // 计时结束页（取最高的 completed 变体 + 较长鼓励语压力测）：正常尺寸一屏完整、极矮兜底可滚达底部按钮
      await evalIn(s, SHOW_DONE)
      await sleep(650)
      const done = await evalIn(s, MEASURE_DONE)
      await shot(s, `${sz.name}-done`)
      if (sz.mustFit) check(`${sz.name} done fits one screen`, fitsDone(done), JSON.stringify(done))
      else await checkDoneFallback(s, `${sz.name}`, done)
      await evalIn(s, HIDE_DONE)
      await sleep(200)

      // 极简专注 B 视图：切到 B 再测一遍，确认一屏不溢出（底栏在计时态隐藏，按钮都在可视区内）
      await evalIn(s, `document.querySelector('.mode-btn').click()`)
      await sleep(350)
      const timerZen = await evalIn(s, MEASURE)
      await shot(s, `${sz.name}-timer-zen`)
      if (sz.mustFit) check(`${sz.name} timer-zen fits one screen`, fits(timerZen), JSON.stringify(timerZen))
      else await checkFallbackReachable(s, `${sz.name} timer-zen`, timerZen)
      await evalIn(s, `document.querySelector('.mode-btn').click()`)
      await sleep(200)

      await evalIn(s, `localStorage.setItem('lulu.active.v1', 'null')`)
    }

    // 说明：同一标签页经历 mobile:false 的横屏/宽屏模拟后，后续 CDP 覆盖下 vh/dvh 不再重算（无头浏览器怪癖，已最小复现确认）。
    // 动态视口测试改用全新标签页，避免受前面尺寸循环遗留的 emulation 状态影响。
    await evalIn(s, `localStorage.setItem('lulu.active.v1', 'null')`)
    const freshT = await send('Target.createTarget', { url: 'about:blank' })
    const freshS = (await send('Target.attachToTarget', { targetId: freshT.targetId, flatten: true })).sessionId
    await send('Page.enable', {}, freshS)
    await send('Runtime.enable', {}, freshS)
    await send('Emulation.setTouchEmulationEnabled', { enabled: true }, freshS)
    s = freshS
    await setViewportStable(s, 390, 844, true)
    // ================= 动态视口变化（不刷新页面，模拟浏览器地址栏展开/收起与横竖屏切换）=================
    await setViewportStable(s, 390, 844, true)
    await send('Page.navigate', { url: BASE + '/' }, s)
    await sleep(1100)
    await waitFor(async () => (await evalIn(s, `document.body.innerText`)).includes('快速开始'), 6000)

    // 不刷新，连续改高度：844（收起地址栏）→ 640（展开地址栏+工具栏）→ 680 → 844
    const heights = [640, 680, 844]
    for (const hh of heights) {
      await setViewportStable(s, 390, hh, true)
      await sleep(350)
      const m = await evalIn(s, MEASURE)
      check(`dynamic(no-reload) home 390x${hh} fits`, fits(m), JSON.stringify(m))
    }
    // 动态横屏（390×844 → 844×390）：兜底可滚动且不横向溢出
    await setViewportStable(s, 844, 390, true)
    await sleep(350)
    await checkFallbackReachable(s, 'dynamic(no-reload) rotate home 844x390', await evalIn(s, MEASURE))

    // 切回竖屏并开始计时，动态改高度
    await setViewportStable(s, 390, 680, true)
    await sleep(300)
    await evalIn(s, `document.querySelector('button[aria-label="开始 25 分钟计时"]').click()`)
    await sleep(500)
    for (const hh of [640, 844]) {
      await setViewportStable(s, 390, hh, true)
      await sleep(350)
      const m = await evalIn(s, MEASURE)
      check(`dynamic(no-reload) timer 390x${hh} fits`, fits(m), JSON.stringify(m))
    }

    // 大字体（根字号放大 1.2 倍）：横向不溢出，按钮不被裁切（矮屏走兜底滚动，常规屏必须放得下或正常）
    await setViewportStable(s, 390, 844, true)
    await evalIn(s, `document.documentElement.style.fontSize = '19.2px'`)
    await sleep(350)
    const bigFont = await evalIn(s, MEASURE)
    check('large root font (120%): no horizontal overflow & main not nested-scroll', bigFont.scrollW <= bigFont.w + 1 && bigFont.mainOverflowY === 'hidden', JSON.stringify(bigFont))
    await evalIn(s, `document.documentElement.style.fontSize = ''`)

    // 结束页动态视口（不刷新）：390x844 -> 640 -> 844 均一屏放下
    await setViewportStable(s, 390, 844, true)
    await sleep(200)
    await evalIn(s, SHOW_DONE)
    await sleep(650)
    for (const hh of [640, 844]) {
      await setViewportStable(s, 390, hh, true)
      await sleep(350)
      const dm = await evalIn(s, MEASURE_DONE)
      check(`dynamic(no-reload) done 390x${hh} fits`, fitsDone(dm), JSON.stringify(dm))
    }
    await setViewportStable(s, 844, 390, true)
    await sleep(350)
    await checkDoneFallback(s, 'dynamic(no-reload) rotate done 844x390', await evalIn(s, MEASURE_DONE))
    await setViewportStable(s, 390, 844, true)
    await sleep(250)
    await evalIn(s, `document.documentElement.style.fontSize = '19.2px'`)
    await sleep(300)
    const doneBig = await evalIn(s, MEASURE_DONE)
    check('large root font (120%) done: no horizontal overflow & single scroll container', !!doneBig && doneBig.scrollW <= doneBig.w + 1 && doneBig.overflowY === 'auto', JSON.stringify(doneBig))
    await evalIn(s, `document.documentElement.style.fontSize = ''`)
    await evalIn(s, HIDE_DONE)
    await sleep(200)

    await evalIn(s, `localStorage.setItem('lulu.active.v1', 'null'); window.dispatchEvent(new StorageEvent('storage', { key: 'lulu.active.v1' }));`)
    await sleep(300)
    await setViewportStable(s, 390, 844, true)
    await sleep(300)
    // 底部导航：两个紧凑按钮，占用高度明显小于旧版（64px 内）
    const navInfo = await evalIn(s, `(() => {
      const nav = document.querySelector('.nav');
      const main = document.querySelector('.main');
      return {
        title: document.title,
        items: [...document.querySelectorAll('.nav-item')].map(b => b.innerText.replace(/\s+/g, ' ').trim()),
        navH: Math.round(nav ? nav.getBoundingClientRect().height : 0),
        mainPadB: Math.round(parseFloat(getComputedStyle(main).paddingBottom) || 0),
        navTop: Math.round(nav ? nav.getBoundingClientRect().top : 0),
        innerH: window.innerHeight
      };
    })()`)
    check('bottom nav: two compact buttons (height & reserved space ≤ 64px)',
      navInfo.title === 'Lulu工具屋' && navInfo.items.length === 2 && navInfo.items[0].includes('番茄钟') && navInfo.items[1].includes('古诗文') &&
      navInfo.navH > 0 && navInfo.navH <= 64 && navInfo.mainPadB <= 64 && navInfo.navTop + navInfo.navH <= navInfo.innerH + 1,
      JSON.stringify(navInfo))

    // 番茄钟首页：保持一屏不可滑动（390x844 及 640 高度都不产生滚动）
    for (const hh of [844, 640]) {
      await setViewportStable(s, 390, hh, true)
      await sleep(300)
      const hm = await evalIn(s, MEASURE)
      check(`pomodoro home 390x${hh}: one screen, no scroll`, hm.pageKind === 'home' && fits(hm), JSON.stringify(hm))
    }
    await setViewportStable(s, 390, 844, true)
    await sleep(200)

    // 计时记录：独立页面，单一滚动容器且不嵌套；可返回番茄钟
    await evalIn(s, `document.querySelector('.hist-link').click()`)
    await sleep(450)
    const histInfo = await evalIn(s, `(() => {
      const main = document.querySelector('.main');
      const h = document.querySelector('.page.history');
      const nav = document.querySelector('.nav');
      const back = document.querySelector('.h-back');
      const first = document.querySelector('.empty') || document.querySelector('.item');
      const navTop = nav ? nav.getBoundingClientRect().top : window.innerHeight;
      return {
        hasHist: !!h,
        hasHome: !!document.querySelector('.page.home'),
        mainOverflowY: getComputedStyle(main).overflowY,
        histOverflowY: h ? getComputedStyle(h).overflowY : '',
        hHeight: h ? Math.round(h.getBoundingClientRect().height) : 0,
        innerH: window.innerHeight,
        navHidden: !nav,
        backH: back ? Math.round(back.getBoundingClientRect().height) : 0,
        firstBottom: first ? Math.round(first.getBoundingClientRect().bottom) : 0,
        navTop: Math.round(navTop),
        scrollW: document.documentElement.scrollWidth,
        w: window.innerWidth
      };
    })()`)
    check('history page: standalone single scroll container, back button, bottom nav hidden',
      histInfo.hasHist && !histInfo.hasHome && histInfo.mainOverflowY === 'hidden' && histInfo.histOverflowY === 'auto' &&
      histInfo.hHeight <= histInfo.innerH + 1 && histInfo.navHidden && histInfo.backH >= 34 &&
      histInfo.scrollW <= histInfo.w + 1 && (histInfo.firstBottom === 0 || histInfo.firstBottom <= histInfo.navTop + 1),
      JSON.stringify(histInfo))
    await evalIn(s, `document.querySelector('.h-back').click()`)
    await sleep(400)
    const backHome = await evalIn(s, `!!document.querySelector('.page.home') && !document.querySelector('.page.history')`)
    check('history page: 返回番茄钟 button returns to one-screen home', backHome)

    // 古诗文首页：学段列表（3 item + 进度条）不横向溢出；底栏当前为古诗文
    for (let i = 0; i < 3; i++) {
      await evalIn(s, `(() => { const b=[...document.querySelectorAll('.nav-item')].find(x=>x.innerText.includes('古诗文')); if (b) b.click(); })()`)
      try {
        await waitFor(async () => (document.querySelector('.nav-item.on')?.innerText || '').includes('古诗文'), 3000)
        break
      } catch { await sleep(300) }
    }
    const poetryHome = await evalIn(s, `(() => {
      const items = [...document.querySelectorAll('.stage-item')];
      return {
        items: items.length,
        bars: document.querySelectorAll('.s-bar').length,
        overall: !!document.querySelector('.p-overall'),
        scrollW: document.documentElement.scrollWidth,
        w: window.innerWidth,
        on: document.querySelector('.nav-item.on')?.innerText || ''
      };
    })()`)
    check('poetry home: 3 stage items with progress bars, no horizontal overflow',
      poetryHome.items === 3 && poetryHome.bars === 3 && poetryHome.overall && poetryHome.scrollW <= poetryHome.w + 1 && poetryHome.on.includes('古诗文'),
      JSON.stringify(poetryHome))
    await shot(s, 'poetry-home')

    // 年级详情页：2 列网格、卡片不横向溢出、单滚动容器在页内
    await evalIn(s, `document.querySelector('.stage-item').click()`)
    await sleep(600)
    try {
      await waitFor(async () => (await evalIn(s, `document.querySelectorAll('.piece-card').length`)) === 75, 8000)
    } catch { /* checked below */ }
    const stagePage = await evalIn(s, `(() => {
      const gs = document.querySelector('.grid-scroll');
      return {
        cards: document.querySelectorAll('.piece-card').length,
        cols: getComputedStyle(document.querySelector('.grid')).gridTemplateColumns.split(' ').length,
        gsOverflowY: gs ? getComputedStyle(gs).overflowY : '',
        gsScrollH: gs ? gs.scrollHeight : 0,
        gsClientH: gs ? gs.clientHeight : 0,
        scrollW: document.documentElement.scrollWidth,
        w: window.innerWidth,
        cardMinOk: [...document.querySelectorAll('.piece-card')].every(c => c.getBoundingClientRect().left >= -1)
      };
    })()`)
    check('poetry stage page: 2-col grid scrollable in-page, no horizontal overflow',
      stagePage.cards === 75 && stagePage.cols === 2 && stagePage.gsOverflowY === 'auto' && stagePage.gsScrollH > stagePage.gsClientH &&
      stagePage.scrollW <= stagePage.w + 1 && stagePage.cardMinOk, JSON.stringify(stagePage))
    await shot(s, 'poetry-stage')

    // 诗文详情页：flex 阅读 + 固定底部操作栏（不随内容滚动、不被裁切）；长文在内部滚动
    await evalIn(s, `document.querySelector('.piece-card').click()`)
    await sleep(700)
    try {
      await waitFor(async () => (await evalIn(s, `!!document.querySelector('.pp-content')`)), 8000)
    } catch { /* checked below */ }
    const piecePage = await evalIn(s, `(() => {
      const sc = document.querySelector('.piece-scroll');
      const actions = document.querySelector('.pp-actions');
      const ar = actions ? actions.getBoundingClientRect() : null;
      return {
        hasReader: !!document.querySelector('.pp-content') && !!document.querySelector('.pp-translation') && !!document.querySelector('.pp-bio'),
        scOverflowY: sc ? getComputedStyle(sc).overflowY : '',
        scScrollH: sc ? sc.scrollHeight : 0,
        scClientH: sc ? sc.clientHeight : 0,
        actionsFixed: ar ? (ar.bottom <= window.innerHeight + 1 && ar.top < window.innerHeight) : false,
        actionsH: ar ? Math.round(ar.height) : 0,
        scrollW: document.documentElement.scrollWidth,
        w: window.innerWidth,
        selectable: sc ? getComputedStyle(document.querySelector('.pp-content')).userSelect : ''
      };
    })()`)
    check('poetry piece page: reader scrolls internally, action bar pinned at bottom, no overflow',
      piecePage.hasReader && piecePage.scOverflowY === 'auto' && piecePage.scScrollH > piecePage.scClientH &&
      piecePage.actionsFixed && piecePage.actionsH >= 56 && piecePage.actionsH <= 90 &&
      piecePage.scrollW <= piecePage.w + 1 && (piecePage.selectable === 'text' || piecePage.selectable === 'auto'),
      JSON.stringify(piecePage))
    await shot(s, 'poetry-piece')

    // 返回年级列表（滚动位置记忆）→ 返回古诗文首页 → 底栏切回番茄钟
    await evalIn(s, `document.querySelector('.pp-back').click()`)
    await sleep(400)
    await evalIn(s, `document.querySelector('.st-back').click()`)
    await sleep(400)
    await evalIn(s, `(() => { const b=[...document.querySelectorAll('.nav-item')].find(x=>x.innerText.includes('番茄钟')); b.click(); })()`)
    await sleep(400)
    const backPomo = await evalIn(s, `!!document.querySelector('.page.home') && !!document.querySelector('.presets')`)
    check('bottom nav: switching back to 番茄钟 shows one-screen timer home', backPomo)
  } finally {
    try { await send('Browser.close') } catch { /* ignore */ }
    await sleep(400)
    try { edge.kill() } catch { /* ignore */ }
  }

  console.log(`\nRESULT pass=${pass} fail=${fail}`)
  process.exitCode = fail ? 1 : 0
} catch (e) {
  console.error('RESPONSIVE ERROR:', e)
  process.exitCode = 2
} finally {
  if (backendProc) {
    try { backendProc.kill('SIGTERM') } catch { /* ignore */ }
    await sleep(300)
    try { backendProc.kill() } catch { /* ignore */ }
  }
  try { rmSync(TMP_ROOT, { recursive: true, force: true }) } catch { /* ignore */ }
  setTimeout(() => process.exit(process.exitCode || 0), 200)
}
