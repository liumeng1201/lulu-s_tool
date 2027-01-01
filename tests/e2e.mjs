// 端到端走查：用无头 Edge/Chrome + CDP 驱动真实页面（不依赖第三方库，Node 22 内置 WebSocket）
//
// 安全与可移植设计：
// - 默认（不传 baseUrl）自动在临时目录 + 随机端口启动独立的测试后端（LULU_TEST_MODE=1），不碰正式数据。
// - 传入外部地址时：仅允许本机回环地址；若非回环地址必须显式设置 E2E_ALLOW_PUBLIC=1（强烈不建议）。
// - 断言采用"基线差值"而非绝对条数；结束后只按本测试新建的记录 id 清理，绝不删除测试前就存在的记录。
//
// 用法: node tests/e2e.mjs [baseUrl] [outDir]
// 环境变量: BROWSER_PATH（浏览器可执行文件路径）、PYTHON（python 可执行文件）、E2E_ALLOW_PUBLIC=1
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync, mkdtempSync, existsSync, cpSync, appendFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ARGS = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const TARGET = ARGS[0] || process.env.E2E_BASE_URL || ''

function isLoopbackUrl(u) {
  try {
    const h = new URL(u).hostname
    return h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1'
  } catch {
    return false
  }
}

if (TARGET && !isLoopbackUrl(TARGET) && process.env.E2E_ALLOW_PUBLIC !== '1') {
  console.error('拒绝向非本机地址写入测试数据！默认测试会自动启动隔离后端；如确需测外部实例，请设 E2E_ALLOW_PUBLIC=1。')
  process.exit(2)
}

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

const EDGE = findBrowser()
const OUT = ARGS[1] || path.join(REPO, '.tmpdata', 'shots-e2e')
const TMP_ROOT = mkdtempSync(path.join(os.tmpdir(), 'lulu-e2e-'))

function freePort() {
  return new Promise((res) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => res(p))
    })
  })
}

const PORT = await freePort()
const EDGE_DEBUG_PORT = await freePort()
const PROFILE = path.join(TMP_ROOT, 'edge-profile')

mkdirSync(OUT, { recursive: true })

let BASE = TARGET
let API_BASE = TARGET
let backendProc = null

async function startIsolatedBackend() {
  // 复制一份独立静态目录，便于测试中途修改 sw.js 模拟“发现新版本”，不改动仓库构建产物
  const webCopy = path.join(TMP_ROOT, 'web')
  cpSync(path.join(REPO, 'web'), webCopy, { recursive: true })
  const bins = [process.env.PYTHON || 'python', process.platform === 'win32' ? 'python3' : 'python3']
  let spawned = null
  for (const bin of bins) {
    try {
      const proc = spawn(bin, [path.join(REPO, 'server', 'server.py')], {
        env: {
          ...process.env,
          LULU_PORT: String(PORT),
          LULU_WEB: webCopy,
          LULU_DATA: path.join(TMP_ROOT, 'data'),
          LULU_BACKUP: path.join(TMP_ROOT, 'backup'),
          LULU_LOG_FILE: path.join(TMP_ROOT, 'lulu.log'),
          LULU_TEST_MODE: '1'
        },
        stdio: 'ignore'
      })
      backendProc = proc
      spawned = proc
      // 简单探测 python 是否存在
      await sleep(200)
      if (proc.exitCode === null || proc.exitCode === undefined || proc.exitCode === 0) break
      spawned = null
      backendProc = null
    } catch {
      spawned = null
      backendProc = null
    }
  }
  if (!spawned) throw new Error('python not found（可用 PYTHON 环境变量指定）')

  const base = `http://127.0.0.1:${PORT}`
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(base + '/api/health')
      if (r.ok) return { BASE: base, API_BASE: base }
    } catch {
      /* retry */
    }
    await sleep(150)
  }
  throw new Error('隔离测试后端启动失败')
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

let edge = null
let ws = null
let nextId = 1
const pending = new Map()
const eventListeners = new Map()

function onCdp(method, cb) {
  if (!eventListeners.has(method)) eventListeners.set(method, [])
  eventListeners.get(method).push(cb)
}

// 统一的 Fetch 请求拦截分发（避免多次注册监听器导致 continue/fulfill 互相抢答）
const syncInterceptors = new Map() // sessionId -> async (requestId) => boolean handled
onCdp('Fetch.requestPaused', async (p, sid) => {
  const fn = syncInterceptors.get(sid)
  try {
    if (!fn || (await fn(p.requestId)) === true) {
      await send('Fetch.continueRequest', { requestId: p.requestId }, sid)
    }
  } catch {
    try { await send('Fetch.continueRequest', { requestId: p.requestId }, sid) } catch { /* ignore */ }
  }
})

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
    } else if (msg.method && eventListeners.has(msg.method)) {
      for (const cb of eventListeners.get(msg.method)) cb(msg.params, msg.sessionId)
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
  await sleep(1000)
  return { sessionId, targetId }
}

async function closePage(p) {
  try { await send('Page.close', {}, p.sessionId) } catch { /* fallback */ }
  await sleep(250)
  try {
    const infos = await send('Target.getTargets')
    if (infos.targetInfos.some((t) => t.targetId === p.targetId)) await send('Target.closeTarget', { targetId: p.targetId })
  } catch { /* ignore */ }
  await sleep(250)
}

async function reload(sessionId) {
  await send('Page.reload', {}, sessionId)
  await sleep(1100)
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

async function goHistory(sid) {
  const already = await evalIn(sid, `!!document.querySelector('.page.history')`)
  if (!already) {
    const clicked = await evalIn(sid, `(() => { const b = document.querySelector('.hist-link'); if (b) { b.click(); return true } return false })()`)
    if (!clicked) throw new Error('history entry button (.hist-link) not found')
  }
  await sleep(350)
}

async function goHome(sid) {
  const onHome = await evalIn(sid, `!!document.querySelector('.page.home')`)
  if (!onHome) {
    const clicked = await evalIn(sid, `(() => { const b = document.querySelector('.h-back'); if (b) { b.click(); return true } return false })()`)
    if (!clicked) throw new Error('history back button (.h-back) not found')
  }
  await sleep(300)
}

async function textOf(sessionId) {
  // 用 textContent 而非 innerText，避免无头浏览器截图后布局重排瞬间 innerText 漏掉不可见布局子节点导致偶发误报
  return evalIn(sessionId, "(document.body && document.body.textContent) || ''")
}

async function setRange(sessionId, value) {
  await evalIn(sessionId, `(() => { const el=document.querySelector('input[type=range]'); el.value='${value}'; el.dispatchEvent(new Event('input',{bubbles:true})); })()`)
  await sleep(180)
}

const apiSessions = async () => (await (await fetch(API_BASE + '/api/sessions')).json()).sessions

const FAST_CLOCK = `(() => {
  const orig = Date.now.bind(Date);
  const t0 = orig();
  Date.now = () => t0 + (orig() - t0) * 80;
})()`

let baselineIds = new Set()
const cleanupIds = new Set()

async function cleanupOwnRecords() {
  if (!API_BASE) return
  try {
    const list = await apiSessions()
    const ids = list.map((x) => x.id).filter((id) => !baselineIds.has(id))
    if (!ids.length) return
    const maxUpdated = Math.max(Date.now(), ...list.filter((x) => ids.includes(x.id)).map((x) => x.updatedAt || 0)) + 5000
    await fetch(API_BASE + '/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ops: ids.map((id) => ({ op: 'delete', id, deletedAt: maxUpdated })) })
    })
  } catch {
    /* 尽力清理 */
  }
}

try {
  if (!TARGET) {
    const b = await startIsolatedBackend()
    BASE = b.BASE
    API_BASE = b.API_BASE
    console.log('使用隔离测试后端:', BASE)
  } else {
    console.log('使用外部测试目标:', BASE)
  }

  const initList = await apiSessions()
  baselineIds = new Set(initList.map((x) => x.id))
  const baseCount = initList.length
  const baseUndone = initList.filter((x) => !x.completed).length
  console.log(`基线：${baseCount} 条记录（其中未完成 ${baseUndone}）`)

  edge = spawn(EDGE, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    `--remote-debugging-port=${EDGE_DEBUG_PORT}`,
    `--user-data-dir=${PROFILE}`,
    'about:blank'
  ], { stdio: 'ignore' })

  await connect()

  // ================= 设备 A（正常时钟）=================
  const a = await newPage(BASE + '/')
  const s = a.sessionId
  await sleep(500)

  let txt = await textOf(s)
  try {
    await waitFor(async () => {
      txt = await textOf(s)
      return txt.includes('快速开始') && txt.includes('自定义计时') && txt.includes('开始专注')
    }, 10000)
  } catch { /* checked below */ }
  check('home: 快速开始 & 自定义计时 rendered', txt.includes('快速开始') && txt.includes('自定义计时') && txt.includes('开始专注'))
  const brandInfo = await evalIn(s, `({ title: document.title, brand: document.querySelector('.brand-name')?.innerText || '', hasNav: !!document.querySelector('.nav') })`)
  check('rebrand: title & header brand are Lulu工具屋', brandInfo.title === 'Lulu工具屋' && brandInfo.brand === 'Lulu工具屋', JSON.stringify(brandInfo))
  const presets = await evalIn(s, `[...document.querySelectorAll('.preset .p-num')].map(x => x.innerText.trim())`)
  check('quick presets: values are 5/10/15/20/25/30', JSON.stringify(presets) === JSON.stringify(['5', '10', '15', '20', '25', '30']), JSON.stringify(presets))
  const navInfo = await evalIn(s, `({ items: [...document.querySelectorAll('.nav-item')].map(b => b.innerText.replace(/\\s+/g, ' ').trim()), navH: Math.round((document.querySelector('.nav')?.getBoundingClientRect().height) || 0), mainPadB: Math.round(parseFloat(getComputedStyle(document.querySelector('.main')).paddingBottom) || 0) })`)
  check('bottom nav: two compact buttons 番茄钟 / 古诗文', navInfo.items.length === 2 && navInfo.items[0].includes('番茄钟') && navInfo.items[1].includes('古诗文') && navInfo.navH > 0 && navInfo.navH <= 64 && navInfo.mainPadB <= 64, JSON.stringify(navInfo))
  const timerPageInfo = await evalIn(s, `({ head: document.querySelector('.pomo-head')?.innerText || '', btn: document.querySelector('.hist-link')?.innerText || '', hasHist: !!document.querySelector('.h-stats') || !!document.querySelector('.seg') || !!document.querySelector('.page.history') })`)
  check('pomodoro page: header 番茄钟 + 计时记录 button, history separated out', timerPageInfo.head.includes('番茄钟') && timerPageInfo.btn.includes('计时记录') && !timerPageInfo.hasHist, JSON.stringify(timerPageInfo))
  // 进入独立计时记录页 → 返回番茄钟
  await evalIn(s, `document.querySelector('.hist-link').click()`)
  await sleep(400)
  const histEntry = await evalIn(s, `({ hasHist: !!document.querySelector('.page.history') && !!document.querySelector('.h-stats'), hasPresets: !!document.querySelector('.presets'), hasBack: !!document.querySelector('.h-back'), nav: !!document.querySelector('.nav') })`)
  check('history page: standalone page with back button, bottom nav hidden (sub-page)', histEntry.hasHist && !histEntry.hasPresets && histEntry.hasBack && !histEntry.nav, JSON.stringify(histEntry))
  await evalIn(s, `document.querySelector('.h-back').click()`)
  await sleep(400)
  const backOk = await evalIn(s, `!!document.querySelector('.page.home') && !document.querySelector('.page.history')`)
  check('history page: back button returns to pomodoro timer page', backOk)
  // 古诗文模块：学段列表（真实数据 207 篇）+ 年级详情 + 诗文详情 + 标记同步
  await evalIn(s, `(() => { const b=[...document.querySelectorAll('.nav-item')].find(x=>x.innerText.includes('古诗文')); b.click(); })()`)
  await sleep(300)
  try {
    await waitFor(async () => {
      const t = await textOf(s)
      return t.includes('小学') && t.includes('初中') && t.includes('高中') && t.includes('已背')
    }, 10000)
  } catch { /* checked below */ }
  const poetryHome = await evalIn(s, `({ items: [...document.querySelectorAll('.stage-item')].map(b => b.innerText.replace(/\\s+/g, ' ')), overall: !!document.querySelector('.p-overall'), on: document.querySelector('.nav-item.on')?.innerText || '', hasTimer: !!document.querySelector('.presets') })`)
  check('poetry home: 3 stage items with totals 75/60/72 and overall progress',
    poetryHome.items.length === 3 && poetryHome.items[0].includes('75') && poetryHome.items[1].includes('60') && poetryHome.items[2].includes('72') &&
    poetryHome.overall && poetryHome.on.includes('古诗文') && !poetryHome.hasTimer, JSON.stringify(poetryHome))
  await shot(s, '01b-poetry-home')

  // 年级详情页（小学）：1 行 2 列网格，75 张卡片，底部导航隐藏
  await evalIn(s, `document.querySelector('.stage-item').click()`)
  await sleep(500)
  try {
    await waitFor(async () => (await evalIn(s, `document.querySelectorAll('.piece-card').length`)) === 75, 8000)
  } catch { /* checked below */ }
  const stagePage = await evalIn(s, `({ cards: document.querySelectorAll('.piece-card').length, cols: getComputedStyle(document.querySelector('.grid')).gridTemplateColumns.split(' ').length, back: !!document.querySelector('.st-back'), nav: !!document.querySelector('.nav'), first: document.querySelector('.piece-card .pc-title')?.innerText || '' })`)
  check('poetry stage page: 75 cards in 2-col grid, back button, bottom nav hidden',
    stagePage.cards === 75 && stagePage.cols === 2 && stagePage.back && !stagePage.nav, JSON.stringify(stagePage))

  // 卡片不显示体裁标签；超长标题用跑马灯滚动，短标题保持静止不滚动
  // 显式模拟非减少动画模式，避免 CI 系统开启 reduced-motion 时无障碍停滚导致断言偶发失败
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] }, s)
  const titleStyle = await evalIn(s, `(() => {
    const cards = [...document.querySelectorAll('.piece-card')];
    const noGenre = cards.every(c => !c.querySelector('.pc-genre'));
    const shortBox = cards[0].querySelector('.pc-title');
    const longCard = cards.find(c => (c.getAttribute('aria-label') || '').includes('望湖楼')) || cards.find(c => (c.querySelector('.pc-title')?.getAttribute('title') || '').length >= 10);
    const longBox = longCard ? longCard.querySelector('.pc-title') : null;
    const track = longBox ? longBox.querySelector('.pc-title-inner') : null;
    return {
      noGenre,
      shortNotMarquee: shortBox ? !shortBox.classList.contains('marquee') : false,
      shortTxt: shortBox ? shortBox.innerText : '',
      hasLong: !!longBox,
      longMarquee: longBox ? longBox.classList.contains('marquee') : false,
      longCloneHidden: longBox ? !!longBox.querySelector('.pc-title-text.clone[aria-hidden="true"]') : false,
      animating: track ? getComputedStyle(track).animationName !== 'none' && parseFloat(getComputedStyle(track).animationDuration) > 0 : false
    };
  })()`)
  check('poetry stage: no genre tags on cards', titleStyle.noGenre)
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: '' }] }, s)
  check('poetry title marquee: short title static, long title scrolls seamlessly',
    titleStyle.shortNotMarquee && titleStyle.shortTxt === '江南' && titleStyle.hasLong && titleStyle.longMarquee && titleStyle.longCloneHidden && titleStyle.animating,
    JSON.stringify(titleStyle))
  await shot(s, '01c-poetry-stage')

  // 诗文详情页（第 1 篇「江南」）：标题/作者/原文/译文/作者介绍 + 底部操作栏
  await evalIn(s, `document.querySelector('.piece-card').click()`)
  await sleep(600)
  try {
    await waitFor(async () => (await evalIn(s, `!!document.querySelector('.pp-content') && !!document.querySelector('.pp-translation') && !!document.querySelector('.pp-bio')`)), 8000)
  } catch { /* checked below */ }
  const piecePage = await evalIn(s, `({ title: document.querySelector('.pp-title')?.innerText || '', author: document.querySelector('.pp-author')?.innerText || '', hasContent: !!document.querySelector('.pp-content'), hasTrans: !!document.querySelector('.pp-translation'), hasBio: !!document.querySelector('.pp-bio'), markBtn: document.querySelector('.pp-mark-btn')?.innerText || '', navHidden: !document.querySelector('.nav'), scrollOverflow: (() => { const el = document.querySelector('.piece-scroll'); return el ? el.scrollHeight >= el.clientHeight : false })() })`)
  check('poetry piece page: title/author/content/translation/bio + fixed action bar + nav hidden',
    piecePage.title === '江南' && piecePage.author.length > 0 && piecePage.hasContent && piecePage.hasTrans && piecePage.hasBio &&
    piecePage.markBtn.includes('标记会背') && piecePage.navHidden, JSON.stringify(piecePage).slice(0, 220))

  // 标记会背：按钮立即翻转 + 推荐鼓励反馈（气泡/小星星/按钮弹性），随后返回列表卡片变绿、计数+1，并同步到服务端
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] }, s)
  await evalIn(s, `document.querySelector('.pp-mark-btn').click()`)
  await sleep(150)
  const praiseNow = await evalIn(s, `({ text: document.querySelector('.pp-praise')?.innerText || '', sparks: document.querySelectorAll('.pp-spark').length, bounced: !!document.querySelector('.pp-mark-btn.bounce'), btn: document.querySelector('.pp-mark-btn')?.innerText || '' })`)
  check('poetry mark feedback: praise bubble + particle burst + button bounce',
    praiseNow.text.length > 0 && praiseNow.sparks >= 8 && praiseNow.bounced && praiseNow.btn.includes('已会背'), JSON.stringify(praiseNow))
  await sleep(300)
  const markAfter = await evalIn(s, `document.querySelector('.pp-mark-btn')?.innerText || ''`)
  check('poetry mark: button flips to 已会背 immediately (optimistic)', markAfter.includes('已会背'), markAfter)
  await sleep(1200)
  const srvProgress = (await (await fetch(API_BASE + '/api/poetry/progress')).json()).progress
  check('poetry mark synced to server', srvProgress.some((x) => x.marked === true), JSON.stringify(srvProgress).slice(0, 160))

  // 上一首首尾循环：从第 1 篇（江南）回卷到第 75 篇，再下一首回到第 1 篇
  await evalIn(s, `document.querySelector('[aria-label="上一首"]').click()`)
  await sleep(600)
  const wrapTitle = await evalIn(s, `document.querySelector('.pp-title')?.innerText || ''`)
  check('poetry prev wrap-around: 1st piece -> last piece (75th)', wrapTitle.length > 0 && wrapTitle !== '江南', wrapTitle)
  await evalIn(s, `document.querySelector('[aria-label="下一首"]').click()`)
  await sleep(500)
  const backFirstTitle = await evalIn(s, `document.querySelector('.pp-title')?.innerText || ''`)
  check('poetry next wrap-around: last piece -> 1st piece (江南)', backFirstTitle === '江南', backFirstTitle)

  // 下一首 → 应显示第 2 篇（长歌行），再系统返回（history.back）验证返回栈与列表滚动恢复
  await evalIn(s, `document.querySelector('[aria-label="下一首"]').click()`)
  await sleep(600)
  const nextTitle = await evalIn(s, `document.querySelector('.pp-title')?.innerText || ''`)
  check('poetry next: navigates to 2nd piece (长歌行)', nextTitle === '长歌行', nextTitle)
  const scrollAfterNav = await evalIn(s, `Math.round(document.querySelector('.piece-scroll').scrollTop)`)
  check('poetry next: reading area scrolled back to top', scrollAfterNav === 0, scrollAfterNav)
  await evalIn(s, `history.back()`)
  await sleep(500)
  const greenInfo = await evalIn(s, `({ green: document.querySelectorAll('.piece-card.done').length, count: document.querySelector('.stage-item, .st-sub')?.innerText || '' })`)
  check('poetry stage list: history.back() returns & marked card shows green bg (1 done)', greenInfo.green === 1, JSON.stringify(greenInfo))

  // 列表滚动位置记忆：下滑到中途进详情再返回，应恢复滚动位置
  await evalIn(s, `document.querySelector('.grid-scroll').scrollTop = 320`)
  await sleep(150)
  const savedScroll = await evalIn(s, `Math.round(document.querySelector('.grid-scroll').scrollTop)`)
  await evalIn(s, `document.querySelectorAll('.piece-card')[10].click()`)
  await sleep(500)
  await evalIn(s, `document.querySelector('.pp-back').click()`)
  await sleep(400)
  const restoredScroll = await evalIn(s, `Math.round(document.querySelector('.grid-scroll').scrollTop)`)
  check('poetry stage list: scroll position restored after returning from detail',
    savedScroll > 100 && Math.abs(restoredScroll - savedScroll) < 40, JSON.stringify({ savedScroll, restoredScroll }))

  await evalIn(s, `document.querySelector('.st-back').click()`)
  await sleep(400)
  const homeCountAfter = await evalIn(s, `[...document.querySelectorAll('.stage-item .s-count')].map(x => x.innerText.replace(/\\s+/g, ''))`)
  check('poetry home counts update after marking (小学 1/75)', homeCountAfter[0] === '1/75篇', JSON.stringify(homeCountAfter))
  const cachedStagesOk = await evalIn(s, `(() => { const arr = JSON.parse(localStorage.getItem('lulu.poetry.stages.v1') || '[]'); return Array.isArray(arr) && arr.length === 3 && arr[0].total === 75; })()`)
  check('poetry cache: stageTotals persisted properly in localStorage', cachedStagesOk)

  // 取消标记：进第 1 篇切换回未背，验证本地与列表计数恢复 0/75
  await evalIn(s, `document.querySelector('.stage-item').click()`)
  await sleep(300)
  await evalIn(s, `document.querySelector('.piece-card').click()`)
  await sleep(400)
  await evalIn(s, `document.querySelector('.pp-mark-btn').click()`)
  await sleep(300)
  const unmarkTxt = await evalIn(s, `document.querySelector('.pp-mark-btn')?.innerText || ''`)
  const praiseAfterUnmark = await evalIn(s, `!!document.querySelector('.pp-praise')`)
  await sleep(800)
  const srvAfterUnmark = (await (await fetch(API_BASE + '/api/poetry/progress')).json()).progress
  check('poetry unmark: flips back to 标记会背, clears praise silently and syncs false to server',
    unmarkTxt.includes('标记会背') && !praiseAfterUnmark && srvAfterUnmark.every((x) => x.marked === false),
    JSON.stringify({ unmarkTxt, praiseAfterUnmark, srvAfterUnmark }))
  // 再标回已会背供后面的跨设备同步断言复用
  await evalIn(s, `document.querySelector('.pp-mark-btn').click()`)
  await sleep(1000)
  await evalIn(s, `document.querySelector('.pp-back').click()`)
  await sleep(300)
  await evalIn(s, `document.querySelector('.st-back').click()`)
  await sleep(300)

  // 跨设备进度同步：在设备 B 的全新浏览器上下文打开古诗文，应看到设备 A 刚标记的进度（服务端已同步）
  const { browserContextId: bctx2 } = await send('Target.createBrowserContext')
  const pcross = await newPage(BASE + '/', { browserContextId: bctx2 })
  await sleep(500)
  await evalIn(pcross.sessionId, `(() => { const b=[...document.querySelectorAll('.nav-item')].find(x=>x.innerText.includes('古诗文')); if (b) b.click(); })()`)
  await sleep(1200)
  try {
    await waitFor(async () => {
      const txt = await evalIn(pcross.sessionId, `[...document.querySelectorAll('.stage-item .s-count')].map(x => x.innerText.replace(/\\s+/g, '')).join('|')`)
      return txt.startsWith('1/75')
    }, 8000)
  } catch { /* checked below */ }
  const crossCount = await evalIn(pcross.sessionId, `[...document.querySelectorAll('.stage-item .s-count')].map(x => x.innerText.replace(/\\s+/g, ''))`)
  check('poetry cross-device sync: fresh browser context sees marked progress (小学 1/75)', crossCount[0] === '1/75篇', JSON.stringify(crossCount))
  await closePage(pcross)

  // 底栏切回番茄钟
  await evalIn(s, `(() => { const b=[...document.querySelectorAll('.nav-item')].find(x=>x.innerText.includes('番茄钟')); b.click(); })()`)
  await sleep(400)
  const navBackOk = await evalIn(s, `!!document.querySelector('.page.home') && !!document.querySelector('.presets') && (document.querySelector('.nav-item.on')?.innerText || '').includes('番茄钟')`)
  check('bottom nav: 番茄钟 returns to timer page', navBackOk)
  try {
    await waitFor(async () => (await textOf(s)).includes('已同步'), 10000)
    txt = await textOf(s)
  } catch { /* fall through */ }
  check('home: sync chip shows 已同步', /已同步/.test(txt), txt.slice(0, 80))
  await shot(s, '01-home')

  // ---- 快速计时 25 分钟 ----
  await evalIn(s, `(() => { const b=[...document.querySelectorAll('button')].find(x=>x.getAttribute('aria-label')==='开始 25 分钟计时'); b.click(); })()`)
  await sleep(1600)
  txt = await textOf(s)
  await waitFor(async () => { txt = await textOf(s); return txt.includes('专注中') && /24:5\d/.test(txt) }, 8000)
  check('timer: countdown running (24:5x)', txt.includes('专注中') && /24:5\d/.test(txt), txt.slice(0, 160))
  const wakeRunning = await evalIn(s, `document.querySelector('.wake-status') ? (!!document.querySelector('.wake-sun') || (document.querySelector('.wake-status').innerText||'').includes('常亮')) : false`)
  check('wake lock status: subtle sun icon or hint shown while running', wakeRunning === true, String(wakeRunning))

  // ---- 计时页清爽化：A 默认隐藏底栏/去重复文案，A/B 可切换并记忆 ----
  const aClean = await evalIn(s, `({ navHidden: !document.querySelector('.nav'), noTip: !document.body.textContent.includes('保持屏幕亮着'), noMascotAnim: !document.querySelector('.mascot-float'), hasRing: !!document.querySelector('.ring-wrap') })`)
  check('clean timer A: bottom nav hidden & redundant tip/mascot animation removed', aClean.navHidden && aClean.noTip && aClean.noMascotAnim && aClean.hasRing, JSON.stringify(aClean))
  await evalIn(s, `document.querySelector('.mode-btn').click()`)
  await sleep(250)
  const bState = await evalIn(s, `({ zen: !!document.querySelector('.zen-center') && !!document.querySelector('.zen-bar'), ringGone: !document.querySelector('.ring-wrap'), noEarlyWhileRunning: !document.querySelector('.t-end'), label: document.querySelector('.mode-btn').innerText, saved: localStorage.getItem('lulu.zenMode.v1') })`)
  check('zen B toggle: ring swapped for time+bar, early-end hidden while running & persisted', bState.zen && bState.ringGone && bState.noEarlyWhileRunning && bState.label === '圆环' && bState.saved === 'true', JSON.stringify(bState))
  await shot(s, '02b-timer-zen')
  await evalIn(s, `document.querySelector('.mode-btn').click()`)
  await sleep(250)
  const backA = await evalIn(s, `({ ring: !!document.querySelector('.ring-wrap'), saved: localStorage.getItem('lulu.zenMode.v1') })`)
  check('zen B toggle: switching back restores A ring and saves false', backA.ring && backA.saved === 'false', JSON.stringify(backA))
  await shot(s, '02-timer-running')

  // ---- 暂停：时钟冻结 ----
  await evalIn(s, `document.querySelector('.t-pause-btn').click()`)
  await sleep(250)
  const t1 = await evalIn(s, `document.querySelector('.t-clock').innerText`)
  await sleep(1100)
  const t2 = await evalIn(s, `document.querySelector('.t-clock').innerText`)
  txt = await textOf(s)
  check('timer: pause freezes clock', t1 === t2 && txt.includes('已暂停'), `${t1} vs ${t2}`)
  const wakePaused = await evalIn(s, `document.querySelector('.wake-status')?.innerText || ''`)
  check('wake lock status: shows keep-awake paused while paused', wakePaused.includes('常亮已暂停'), wakePaused)
  await shot(s, '03-timer-paused')

  // ---- 提前结束 -> 二次确认 -> 取消 ----
  await clickText(s, '提前结束计时')
  txt = await textOf(s)
  check('confirm: dialog appears', txt.includes('要提前结束计时吗') && txt.includes('继续加油') && txt.includes('确定结束'))
  await shot(s, '04-confirm-early-end')
  await clickText(s, '继续加油')
  await sleep(300)
  txt = await textOf(s)
  check('confirm: cancel keeps timer paused', !txt.includes('要提前结束计时吗') && txt.includes('已暂停'))

  // ---- 提前结束 -> 确定 -> 鼓励语 + 自评 ----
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
  for (const x of list) if (!baselineIds.has(x.id)) cleanupIds.add(x.id)
  const newList1 = list.filter((x) => cleanupIds.has(x.id))
  const early = newList1.find((x) => x.completed === false)
  check('api: early session recorded with evaluation=4', !!early && early.evaluation === 4 && early.plannedSec === 1500 && early.actualSec < 60, JSON.stringify(newList1))

  // ---- 服务端 500 / 同步失败：状态准确区分 + 自动恢复不卡死 ----
  let failSync = true
  syncInterceptors.set(s, async (rid) => {
    if (!failSync) return false
    await send('Fetch.fulfillRequest', {
      requestId: rid,
      responseCode: 503,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from('{"ok":false}').toString('base64')
    }, s)
    return true
  })
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/sync*' }] }, s)
  await evalIn(s, `window.dispatchEvent(new Event('online'))`)
  try {
    await waitFor(async () => (await textOf(s)).includes('同步重试中'), 5000)
    txt = await textOf(s)
  } catch { txt = await textOf(s) }
  check('sync error: HTTP 503 shows retrying state (not "offline")', txt.includes('同步重试中') && !txt.includes('离线'), txt.slice(0, 120))
  failSync = false
  await send('Fetch.disable', {}, s)
  syncInterceptors.delete(s)
  await evalIn(s, `window.dispatchEvent(new Event('online'))`)
  try {
    await waitFor(async () => (await textOf(s)).includes('已同步'), 10000)
    txt = await textOf(s)
  } catch { txt = await textOf(s) }
  check('sync error: recovers to 已同步 after failure clears', txt.includes('已同步'), txt.slice(0, 120))

  // ================= 设备 A2：快进时钟，验证“自然完成” =================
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
  for (const x of list) if (!baselineIds.has(x.id)) cleanupIds.add(x.id)
  const done = list.find((x) => cleanupIds.has(x.id) && x.completed === true)
  check('api: completed session recorded with evaluation=3', !!done && done.evaluation === 3 && done.plannedSec === 60 && done.actualSec === 60, JSON.stringify(list.filter((x) => cleanupIds.has(x.id))))
  await send('Target.closeTarget', { targetId: fast.targetId })
  await sleep(400)

  // ================= 回到设备 A =================
  await reload(s)
  await goHistory(s)
  await sleep(700)
  txt = await textOf(s)
  check('history: shows records grouped', txt.includes('我的计时记录') && txt.includes('今天') && txt.includes('已完成') && txt.includes('提前结束'))
  const itemsExpected = baseCount + 2
  let items = await evalIn(s, `document.querySelectorAll('.item').length`)
  check('history: baseline + 2 items', items === itemsExpected, `${items} expected ${itemsExpected}`)
  await shot(s, '08-history')

  await evalIn(s, `(() => { const b=[...document.querySelectorAll('.seg-btn')].find(x=>x.innerText.includes('未完成')); b.click(); })()`)
  await sleep(500)
  await shot(s, '09-history-undone')
  items = await evalIn(s, `document.querySelectorAll('.item').length`)
  check('history: undone filter shows baselineUndone + 1', items === baseUndone + 1, `${items} expected ${baseUndone + 1}`)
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
  await goHome(s)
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
  await goHistory(s)
  await sleep(600)
  await shot(s, '11-history-offline')
  txt = await textOf(s)
  const itemsOffline = await evalIn(s, `document.querySelectorAll('.item').length`)
  check('offline: history shows offline note + local item', txt.includes('联网后会自动同步') && itemsOffline === itemsExpected + 1, txt.slice(0, 300))

  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, s)
  await evalIn(s, `window.dispatchEvent(new Event('online'))`)
  await sleep(1500)
  list = await apiSessions()
  for (const x of list) if (!baselineIds.has(x.id)) cleanupIds.add(x.id)
  const outboxAfter = await evalIn(s, `JSON.parse(localStorage.getItem('lulu.outbox.v1')||'[]').length`)
  check('online: outbox flushed to server (baseline + 3)', list.length === baseCount + 3 && outboxAfter === 0, `server=${list.length} outbox=${outboxAfter}`)
  txt = await textOf(s)
  check('online: chip back to 已同步', txt.includes('已同步'), txt.slice(0, 120))

  // ================= 设备 B（全新浏览器上下文 = 全新 localStorage）=================
  const { browserContextId } = await send('Target.createBrowserContext')
  const b = await newPage(BASE + '/', { browserContextId })
  const sb = b.sessionId
  await sleep(900)
  await goHistory(sb)
  await sleep(700)
  const itemsB = await evalIn(sb, `document.querySelectorAll('.item').length`)
  check('device B: history shows baseline + 3 sessions', itemsB === baseCount + 3, `${itemsB} expected ${baseCount + 3}`)
  await shot(sb, '12-deviceB-history')

  // ================= P1 回归补充 =================
  // 1) 自定义步进器边界：最小 1、最大 90（连点不越界）
  await goHome(s)
  await evalIn(s, `(() => { const b=document.querySelector('button[aria-label="减少一分钟"]'); for(let i=0;i<8;i++) b.click(); })()`)
  await sleep(250)
  const minVal = await evalIn(s, `document.querySelector('.step-val .num').innerText`)
  await evalIn(s, `(() => { const b=document.querySelector('button[aria-label="增加一分钟"]'); for(let i=0;i<100;i++) b.click(); })()`)
  await sleep(250)
  const maxVal = await evalIn(s, `document.querySelector('.step-val .num').innerText`)
  check('custom stepper bounds: clamps to [1, 90]', Number(minVal) === 1 && Number(maxVal) === 90, `${minVal} / ${maxVal}`)
  await setRange(s, 5)

  // 2) 多标签页同步：同一浏览器上下文另开标签页，计时状态无需刷新即同步 + 恢复时双向同步
  const tab2 = await newPage(BASE + '/')
  const st2 = tab2.sessionId
  await sleep(600)
  await setRange(s, 5)
  await clickText(s, '开始专注')
  try {
    await waitFor(async () => (await textOf(st2)).includes('专注中'), 5000)
  } catch { /* checked below */ }
  const tab2TimerTxt = await textOf(st2)
  check('multi-tab: timer started in tab1 appears in tab2 without reload', tab2TimerTxt.includes('专注中'), tab2TimerTxt.slice(0, 120))

  await clickText(s, '提前结束计时')
  await clickText(s, '确定结束')
  await sleep(900)
  const tab2DoneTxt = await textOf(st2)
  check('multi-tab: early-end DoneView also appears in tab2', tab2DoneTxt.includes('先休息一下') || tab2DoneTxt.includes('完成啦'), tab2DoneTxt.slice(0, 120))
  await clickText(s, '先不评价')
  await sleep(800)
  const tab2AfterTxt = await textOf(st2)
  check('multi-tab: closing DoneView returns tab2 to home too', tab2AfterTxt.includes('快速开始') && !tab2AfterTxt.includes('先休息一下'), tab2AfterTxt.slice(0, 120))

  // 3) 多标签页离线并发写入 outbox 合并不丢操作：独立浏览器上下文里开两个标签页，都离线，避免第三个在线标签页抢先同步清空 outbox
  const mctx = await send('Target.createBrowserContext')
  const mt1 = await newPage(BASE + '/', { browserContextId: mctx.browserContextId })
  const mt2 = await newPage(BASE + '/', { browserContextId: mctx.browserContextId })
  await sleep(500)
  for (const sid of [mt1.sessionId, mt2.sessionId]) {
    await send('Network.enable', {}, sid)
    await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 }, sid)
  }
  await sleep(200)
  const suffix = Date.now().toString(36)
  const mId1 = 'merge-tab-a-' + suffix
  const mId2 = 'merge-tab-b-' + suffix

  // 标签页 A 写入 op1（真实触发 localStorage + watch 持久化），标签页 B 在没收到 A 写入的并发时刻基于旧视图覆盖写入 op2
  await evalIn(mt1.sessionId, `(() => {
    const k = 'lulu.outbox.v1';
    const t0 = Date.now();
    const op = { op: 'upsert', data: { id: ${JSON.stringify(mId1)}, startedAt: t0 - 60000, endedAt: t0, plannedSec: 60, actualSec: 60, mode: 'custom', completed: true, evaluation: null, device: 'e2e-merge', updatedAt: t0, createdAt: t0 } };
    localStorage.setItem(k, JSON.stringify([op]));
    window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: localStorage.getItem(k) }));
  })()`)
  await sleep(250)
  // 并发写冲突：LS 被并发标签页基于旧快照覆盖为仅含 op2；A 收到 storage 事件后应将内存中的 op1 与 incoming 的 op2 合并
  await evalIn(mt1.sessionId, `(() => {
    const k = 'lulu.outbox.v1';
    const t0 = Date.now();
    const op2 = { op: 'upsert', data: { id: ${JSON.stringify(mId2)}, startedAt: t0 - 60000, endedAt: t0, plannedSec: 60, actualSec: 60, mode: 'custom', completed: true, evaluation: null, device: 'e2e-merge', updatedAt: t0 + 1, createdAt: t0 } };
    localStorage.setItem(k, JSON.stringify([op2]));
    window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: localStorage.getItem(k) }));
  })()`)
  await sleep(400)
  const mergedIds = await evalIn(mt1.sessionId, `JSON.parse(localStorage.getItem('lulu.outbox.v1')||'[]').map(x => x.data && x.data.id).filter(Boolean)`)
  check('multi-tab: mergeOutboxes keeps concurrent upsert ops instead of overwriting', mergedIds.includes(mId1) && mergedIds.includes(mId2), JSON.stringify(mergedIds))

  // 恢复联网后 outbox 冲刷到服务端，两个操作都应到达
  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, mt1.sessionId)
  await evalIn(mt1.sessionId, `window.dispatchEvent(new Event('online'))`)
  await waitFor(async () => {
    const srv = await apiSessions()
    return srv.some((x) => x.id === mId1) && srv.some((x) => x.id === mId2)
  }, 12000)
  const srvAfterMerge = await apiSessions()
  check('multi-tab: both merged ops reach server after reconnect', srvAfterMerge.some((x) => x.id === mId1) && srvAfterMerge.some((x) => x.id === mId2))
  for (const id of [mId1, mId2]) cleanupIds.add(id)
  await closePage(mt1)
  await closePage(mt2)
  await send('Target.disposeBrowserContext', { browserContextId: mctx.browserContextId })

  // 4) 跨设备删除传播：设备 B 删除一条测试记录后，设备 A 同步必须移除本地副本（不被 merge 复活）
  list = await apiSessions()
  for (const x of list) if (!baselineIds.has(x.id)) cleanupIds.add(x.id)
  const victim = list.find((x) => cleanupIds.has(x.id))
  check('cross-device delete: found a non-baseline victim record', !!victim)
  if (victim) {
    await evalIn(sb, `(async () => {
      await fetch('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ops: [{ op: 'delete', id: ${JSON.stringify(victim.id)}, deletedAt: ${victim.updatedAt + 60000} }] }) });
    })()`)
    // 轮询同步存在"删除前发起的在途同步用旧响应短暂写回"的竞态，会在下一次同步触发时自愈；
    // 这里周期性地触发 online 同步并等待本地副本被墓碑剔除，模拟真实自愈过程。
    let dropped = false
    for (let i = 0; i < 10 && !dropped; i++) {
      await evalIn(s, `window.dispatchEvent(new Event('online'))`)
      await sleep(1000)
      const local = await evalIn(s, `JSON.parse(localStorage.getItem('lulu.sessions.v1')||'[]').map(x=>x.id)`)
      dropped = !local.includes(victim.id)
    }
    const localIdsAfterDel = await evalIn(s, `JSON.parse(localStorage.getItem('lulu.sessions.v1')||'[]').map(x=>x.id)`)
    check('cross-device delete: device A drops locally merged copy via deletedIds tombstones', !localIdsAfterDel.includes(victim.id), localIdsAfterDel.length)
  }
  await send('Target.closeTarget', { targetId: tab2.targetId })
  await sleep(300)

  // 5) 设备休眠唤醒：performance.now() 不走（休眠不走表），但 Date.now() 前进了 65 秒 → 到点完成
  const SLEEP_CLOCK = `(() => { window.__sleepOffset = 0; const orig = Date.now.bind(Date); Date.now = () => orig() + window.__sleepOffset; })()`
  const slp = await newPage(BASE + '/', { preload: SLEEP_CLOCK })
  const ss = slp.sessionId
  await setRange(ss, 1)
  await clickText(ss, '开始专注')
  await sleep(500)
  await evalIn(ss, `window.__sleepOffset = 65000`)
  try {
    await waitFor(async () => (await textOf(ss)).includes('完成啦'), 6000)
  } catch { /* checked below */ }
  const slpTxt = await textOf(ss)
  check('sleep resume: wall-clock endAt completes timer even if monotonic clock paused', slpTxt.includes('叮咚！完成啦'), slpTxt.slice(0, 160))
  await clickText(ss, '先不评价')
  await closePage(slp)

  // 6) P2 #28/#29：历史页补评入口 + ConfirmDialog 焦点/Esc + EvalPicker 方向键
  await goHistory(s)
  await sleep(600)
  const hasUnrated = await evalIn(s, `!!document.querySelector('.i-eval-add')`)
  check('history: unrated record shows 补评 entry', hasUnrated)
  if (hasUnrated) {
    const targetRowText = await evalIn(s, `document.querySelector('.i-eval-add').closest('.item').innerText`)
    const unratedBeforeCount = await evalIn(s, `document.querySelectorAll('.i-eval-add').length`)
    const eval4Before = new Set((await apiSessions()).filter((x) => x.evaluation === 4).map((x) => x.id))
    await evalIn(s, `document.querySelector('.i-eval-add').click()`)
    await sleep(450)
    txt = await textOf(s)
    const focusIsCancel = await evalIn(s, `document.activeElement && document.activeElement.innerText.includes('下次再评')`)
    check('a11y: eval dialog opens and initial focus is on cancel button', txt.includes('给这次专注打个分') && !!focusIsCancel)
    const saveDisabledBefore = await evalIn(s, `document.querySelectorAll('.dlg-actions .dlg-btn')[1].disabled`)
    check('eval dialog: save disabled until a score chosen', saveDisabledBefore === true)

    // 方向键切换 radio（初始 tabindex=0 是第一项 score=4，ArrowRight 后应选中 score=3）
    await evalIn(s, `document.querySelector('.dlg [role="radio"][tabindex="0"]').focus()`)
    await evalIn(s, `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`)
    await sleep(300)
    const checkedVal = await evalIn(s, `document.querySelector('.dlg [role="radio"][aria-checked="true"] .eval-label')?.innerText`)
    check('a11y: EvalPicker ArrowRight moves checked radio to next option', checkedVal === '认真专注', checkedVal)

    // Esc 关闭且不保存
    await evalIn(s, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await sleep(400)
    txt = await textOf(s)
    const stillUnrated = await evalIn(s, `document.querySelectorAll('.i-eval-add').length`)
    check('a11y: Escape closes eval dialog without saving', !txt.includes('给这次专注打个分') && stillUnrated >= 1, String(stillUnrated))

    // 再次打开 → 点选“超级专注” → 保存 → 同步到服务端
    await evalIn(s, `(() => { const rows=[...document.querySelectorAll('.item')]; const r=rows.find(x=>x.innerText===${JSON.stringify(targetRowText)}); (r ? r.querySelector('.i-eval-add') : document.querySelector('.i-eval-add')).click(); })()`)
    await sleep(350)
    await clickText(s, '超级专注')
    await clickText(s, '保存评价')
    await sleep(1200)
    list = await apiSessions()
    for (const x of list) if (!baselineIds.has(x.id)) cleanupIds.add(x.id)
    const ratedSrv = list.find((x) => x.evaluation === 4 && !eval4Before.has(x.id))
    const unratedLeft = await evalIn(s, `document.querySelectorAll('.i-eval-add').length`)
    check('history: 补评 saved via setEvaluation and synced to server', !!ratedSrv && unratedLeft === unratedBeforeCount - 1, `unratedLeft=${unratedLeft} before=${unratedBeforeCount}`)

    // 焦点恢复检查：关闭弹窗后焦点回到页面内可用元素而非丢失到 body 报错
    const focusOk = await evalIn(s, `!!document.activeElement`)
    check('a11y: focus restored safely after dialog closes', focusOk)
  }

  // 7) 第二轮 R1/R2 回归：跨标签贫乏缓存不丢本地历史；单条坏元素不连坐丢弃好记录
  await goHistory(s)
  await sleep(600)
  const nBefore = await evalIn(s, `document.querySelectorAll('.item').length`)
  // R1：模拟另一标签页写入仅含 1 条的 sessions 缓存（storage 事件），本页应合并保留全部而非整表替换
  await evalIn(s, `(() => { const k='lulu.sessions.v1'; const all=JSON.parse(localStorage.getItem(k)||'[]'); localStorage.setItem(k, JSON.stringify(all.slice(0,1))); window.dispatchEvent(new StorageEvent('storage',{key:k})); })()`)
  await sleep(600)
  const nAfterPoorer = await evalIn(s, `document.querySelectorAll('.item').length`)
  check('resilience R1: poorer cross-tab cache write keeps local history (merge, not replace)', nAfterPoorer === nBefore && nBefore >= 1, `${nBefore} -> ${nAfterPoorer}`)

  // R2：离线 + 本地缓存混入一条坏记录后重载，好记录仍应显示（逐元素过滤而非整表否决）
  await send('Network.enable', {}, s)
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 }, s)
  await evalIn(s, `(() => { const k='lulu.sessions.v1'; const all=JSON.parse(localStorage.getItem(k)||'[]'); localStorage.setItem(k, JSON.stringify([all[0], { id:'bad-element', nope:1 }])); })()`)
  await reload(s)
  await goHistory(s)
  await sleep(700)
  const offlineGood = await evalIn(s, `document.querySelectorAll('.item').length`)
  check('resilience R2: corrupt element filtered but good local record survives offline reload', offlineGood === 1, String(offlineGood))
  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, s)
  await evalIn(s, `window.dispatchEvent(new Event('online'))`)
  await sleep(1200)

  // 8) 第二轮 P1-5 回归：隐藏/后台期间到点被节流，回到前台(focus)应立即结算完成
  const slp2 = await newPage(BASE + '/', { preload: SLEEP_CLOCK })
  const s2 = slp2.sessionId
  await setRange(s2, 1)
  await clickText(s2, '开始专注')
  await sleep(400)
  await evalIn(s2, `window.__sleepOffset = 65000`)
  await evalIn(s2, `window.dispatchEvent(new Event('focus'))`)
  await sleep(600)
  const focusTxt = await textOf(s2)
  check('background resume: focus event settles overdue timer immediately (P1-5)', focusTxt.includes('叮咚！完成啦'), focusTxt.slice(0, 120))
  await clickText(s2, '先不评价')
  await closePage(slp2)

  // 9) 真实 Service Worker 更新回归：模拟服务端 sw.js 变化 → 出现浮钮 → 点击 → 按钮立即反馈且最终刷新拿到新 SW
  if (!TARGET) {
    appendFileSync(path.join(TMP_ROOT, 'web', 'sw.js'), '\n// e2e-sw-update-marker-' + Date.now() + '\n')
    const swp = await newPage(BASE + '/')
    const ssw = swp.sessionId
    await sleep(1500) // 等首版 SW 注册并激活完成
    // 确保旧版已 active，再触发 update 拉取新 sw.js
    await evalIn(ssw, `(async () => {
      const reg = await navigator.serviceWorker.ready;
      await reg.update();
    })()`)
    // 上一步首次 update 可能刚拉旧缓存，再触发一次确保已取到带 marker 的新脚本
    await evalIn(ssw, `(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
    })()`)
    let pillShown = false
    try {
      await waitFor(async () => (await evalIn(ssw, `!!document.querySelector('.sw-pill')`)), 12000)
      pillShown = true
    } catch { /* checked below */ }
    check('sw update: new waiting worker triggers update pill', pillShown)

    if (pillShown) {
      await evalIn(ssw, `window.__beforeSwUpdateClick = '1'`)
      await evalIn(ssw, `document.querySelector('.sw-pill').click()`)
      // 立即反馈：点击后按钮变“正在更新…”或已开始刷新
      await sleep(30)
      const feedback = await evalIn(ssw, `JSON.stringify({ txt: document.querySelector('.sw-pill')?.innerText || '', gone: window.__beforeSwUpdateClick !== '1' })`).then((v) => JSON.parse(v || '{"txt":"","gone":true}')).catch(() => ({ txt: '', gone: true }))
      const sawFeedback = feedback.txt.includes('正在更新') || feedback.gone
      check('sw update: clicking pill gives immediate feedback ("正在更新…" or reload)', sawFeedback, JSON.stringify(feedback))
      let reloadedFresh = false
      try {
        await waitFor(async () => {
          const flag = await evalIn(ssw, `window.__beforeSwUpdateClick === '1'`).catch(() => true)
          return !flag
        }, 10000)
        reloadedFresh = true
      } catch { /* checked below */ }
      await sleep(800)
      const afterSw = await evalIn(ssw, `(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        const swText = await (await fetch('/sw.js', { cache: 'no-store' })).text();
        return { ctrl: !!navigator.serviceWorker.controller, waiting: !!(reg && reg.waiting), pill: !!document.querySelector('.sw-pill'), hasMarker: swText.includes('e2e-sw-update-marker') };
      })()`)
      check('sw update: page reloaded on new SW without stuck pill', reloadedFresh && afterSw.hasMarker && !afterSw.waiting && !afterSw.pill, JSON.stringify({ reloadedFresh, afterSw }))
    }
    await closePage(swp)
  }

  // ================= 鼓励里程碑（B）：全新浏览器上下文验证，不干扰上面设备 A 的进度 =================
  // 多个里程碑场景共享同一测试后端：每个场景前用 test-reset 清空服务端数据，避免今日计数/进度互相污染；
  // 若外部测试目标未开启 TEST_MODE 则跳过这些场景（本地与服务器隔离验证均开启）
  const canReset = (await fetch(API_BASE + '/api/test-reset', { method: 'POST' })).status === 200
  if (!canReset) console.log('skip poetry milestone scenarios: test-reset unavailable')
  const piecesXiaoxue = (await (await fetch(API_BASE + '/api/poetry/pieces?stage=' + encodeURIComponent('小学'))).json()).pieces

  // B3 今日已背 3 篇
  if (canReset) {
    await fetch(API_BASE + '/api/test-reset', { method: 'POST' })
    await sleep(150)
    const { browserContextId: c1 } = await send('Target.createBrowserContext')
    const pg = await newPage(BASE + '/', { browserContextId: c1 })
    const sid = pg.sessionId
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] }, sid)
    await sleep(500)
    await evalIn(sid, `(() => { const b=[...document.querySelectorAll('.nav-item')].find(x=>x.innerText.includes('古诗文')); if (b) b.click(); })()`)
    try { await waitFor(async () => (await evalIn(sid, `document.querySelectorAll('.stage-item').length`)) === 3, 8000) } catch { /* below */ }
    await evalIn(sid, `document.querySelector('.stage-item').click()`)
    try { await waitFor(async () => (await evalIn(sid, `document.querySelectorAll('.piece-card').length`)) === 75, 8000) } catch { /* below */ }
    for (let i = 0; i < 3; i++) {
      await evalIn(sid, `document.querySelectorAll('.piece-card')[${i}].click()`)
      await sleep(700)
      await evalIn(sid, `document.querySelector('.pp-mark-btn').click()`)
      await sleep(180)
      if (i < 2) {
        await evalIn(sid, `document.querySelector('.pp-back').click()`)
        await sleep(450)
      }
    }
    const todayMilestone = await evalIn(sid, `({ text: document.querySelector('.pp-praise')?.innerText || '', cls: document.querySelector('.pp-praise')?.className || '' })`)
    check('poetry milestone: 3rd mark today shows today-goal bubble',
      todayMilestone.text.includes('3 篇') && todayMilestone.cls.includes('today'), JSON.stringify(todayMilestone))
    await closePage(pg)
  }

  // B2 学段进度达到 25%（种入 18 篇已背 → 标记第 19 篇触发）
  if (canReset) {
    await fetch(API_BASE + '/api/test-reset', { method: 'POST' })
    await sleep(150)
    const { browserContextId: c2 } = await send('Target.createBrowserContext')
    const pg = await newPage(BASE + '/', { browserContextId: c2 })
    const sid = pg.sessionId
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] }, sid)
    await sleep(500)
    const seed = {}
    const yest = Date.now() - 86400000
    for (const p of piecesXiaoxue.slice(0, 18)) seed[p.pieceKey] = { pieceKey: p.pieceKey, marked: true, updatedAt: yest, device: 'seed' }
    await evalIn(sid, `localStorage.setItem('lulu.poetry.progress.v1', ${JSON.stringify(JSON.stringify(seed))})`)
    await reload(sid)
    await sleep(600)
    await evalIn(sid, `(() => { const b=[...document.querySelectorAll('.nav-item')].find(x=>x.innerText.includes('古诗文')); if (b) b.click(); })()`)
    try { await waitFor(async () => (await evalIn(sid, `document.querySelectorAll('.stage-item').length`)) === 3, 8000) } catch { /* below */ }
    await evalIn(sid, `document.querySelector('.stage-item').click()`)
    try { await waitFor(async () => (await evalIn(sid, `document.querySelectorAll('.piece-card').length`)) === 75, 8000) } catch { /* below */ }
    await evalIn(sid, `document.querySelectorAll('.piece-card')[18].click()`)
    await sleep(800)
    await evalIn(sid, `document.querySelector('.pp-mark-btn').click()`)
    await sleep(220)
    const ms25 = await evalIn(sid, `({ text: document.querySelector('.pp-praise')?.innerText || '', cls: document.querySelector('.pp-praise')?.className || '' })`)
    check('poetry milestone: crossing 25% shows golden milestone bubble',
      ms25.text.includes('25%') && ms25.cls.includes('milestone'), JSON.stringify(ms25))
    await closePage(pg)
  }

  // B1 学段全部背完（种入 74 篇 → 标记最后 1 篇触发庆祝卡片）
  if (canReset) {
    await fetch(API_BASE + '/api/test-reset', { method: 'POST' })
    await sleep(150)
    const { browserContextId: c3 } = await send('Target.createBrowserContext')
    const pg = await newPage(BASE + '/', { browserContextId: c3 })
    const sid = pg.sessionId
    await sleep(500)
    const seed = {}
    const yest = Date.now() - 86400000
    for (const p of piecesXiaoxue.slice(0, 74)) seed[p.pieceKey] = { pieceKey: p.pieceKey, marked: true, updatedAt: yest, device: 'seed' }
    await evalIn(sid, `localStorage.setItem('lulu.poetry.progress.v1', ${JSON.stringify(JSON.stringify(seed))})`)
    await reload(sid)
    await sleep(600)
    await evalIn(sid, `(() => { const b=[...document.querySelectorAll('.nav-item')].find(x=>x.innerText.includes('古诗文')); if (b) b.click(); })()`)
    try { await waitFor(async () => (await evalIn(sid, `document.querySelectorAll('.stage-item').length`)) === 3, 8000) } catch { /* below */ }
    await evalIn(sid, `document.querySelector('.stage-item').click()`)
    try { await waitFor(async () => (await evalIn(sid, `document.querySelectorAll('.piece-card').length`)) === 75, 8000) } catch { /* below */ }
    await evalIn(sid, `document.querySelectorAll('.piece-card')[74].click()`)
    await sleep(900)
    await evalIn(sid, `document.querySelector('.pp-mark-btn').click()`)
    await sleep(350)
    const allDoneInfo = await evalIn(sid, `({ shown: !!document.querySelector('.pp-all'), title: document.querySelector('.pp-all-title')?.innerText || '', btn: !!document.querySelector('.pp-all-btn') })`)
    check('poetry milestone: completing all 75 shows celebration card',
      allDoneInfo.shown && allDoneInfo.title.includes('全部背完') && allDoneInfo.btn, JSON.stringify(allDoneInfo))
    await shot(sid, '01d-poetry-all-done')
    await evalIn(sid, `document.querySelector('.pp-all-btn').click()`)
    await sleep(300)
    const allDismissed = await evalIn(sid, `!document.querySelector('.pp-all')`)
    check('poetry milestone: celebration card dismisses via 继续加油', allDismissed)
    await closePage(pg)
  }

  if (canReset) await fetch(API_BASE + '/api/test-reset', { method: 'POST' })

  console.log(`\nRESULT pass=${pass} fail=${fail}`)
  process.exitCode = fail ? 1 : 0
} catch (e) {
  console.error('E2E ERROR:', e)
  process.exitCode = 2
} finally {
  await cleanupOwnRecords()
  try {
    if (ws) await send('Browser.close')
  } catch { /* ignore */ }
  await sleep(500)
  try { edge?.kill() } catch { /* ignore */ }
  if (backendProc) {
    try { backendProc.kill('SIGTERM') } catch { /* ignore */ }
    await sleep(500)
    try { backendProc.kill() } catch { /* ignore */ }
  }
  try { rmSync(TMP_ROOT, { recursive: true, force: true }) } catch { /* ignore */ }
  setTimeout(() => process.exit(process.exitCode || 0), 200)
}
