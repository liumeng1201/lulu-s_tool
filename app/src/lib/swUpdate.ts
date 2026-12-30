import { ref } from 'vue'

export const swUpdateReady = ref(false)
/** 用户已点击更新、正在切换 Service Worker：用于按钮即时显示“正在更新…” */
export const swUpdating = ref(false)

let registration: ServiceWorkerRegistration | null = null

function trackInstalling(reg: ServiceWorkerRegistration): void {
  const worker = reg.installing
  if (!worker) return
  worker.addEventListener('statechange', () => {
    // 只有进入 waiting（说明已有 active 旧版本在跑，属于“新版本待更新”）才提示
    if (worker.state === 'installed' && reg.waiting) swUpdateReady.value = true
  })
}

function showIfWaiting(reg: ServiceWorkerRegistration): void {
  if (reg.waiting) swUpdateReady.value = true
}

/** 原生手动注册 Service Worker（不依赖 vite-plugin-pwa 的 controlling 事件刷新链，点击后必有明确反馈与刷新） */
export function initSwUpdate(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  try {
    navigator.serviceWorker
      // updateViaCache: 'none' 让包括页面打开时的检查在内的所有更新检查都绕过 HTTP 缓存（应对 Cloudflare 把 sw.js 改成 4h 浏览器缓存）
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        registration = reg
        showIfWaiting(reg)
        trackInstalling(reg)
        reg.addEventListener('updatefound', () => trackInstalling(reg))

        const checkUpdate = () => {
          void reg.update().catch(() => undefined)
          showIfWaiting(reg)
        }
        window.setInterval(checkUpdate, 30 * 60 * 1000)
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) checkUpdate()
        })
      })
      .catch(() => undefined)
  } catch {
    /* SW 不可用：忽略，不影响计时与页面功能 */
  }
}

export function applySwUpdate(): void {
  if (swUpdating.value) return
  swUpdating.value = true

  const reloadNow = (): void => {
    try {
      window.location.reload()
    } catch {
      window.location.replace(window.location.href)
    }
  }

  // 兜底定时器：即使 controllerchange 没触发（如页面未被旧 SW 控制、或已在别的标签页完成激活），
  // 到点也强制刷新一次，保证“点了就一定有反应、拿到新版”。
  const timer = window.setTimeout(reloadNow, 2000)

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener(
      'controllerchange',
      () => {
        window.clearTimeout(timer)
        reloadNow()
      },
      { once: true },
    )
  }

  const proceed = (reg: ServiceWorkerRegistration | null | undefined): void => {
    const waiting = reg?.waiting ?? registration?.waiting ?? null
    if (waiting) {
      waiting.postMessage({ type: 'SKIP_WAITING' })
      // 1s 内若还没激活完成，再发一次防止极端情况下消息丢失（幂等）
      window.setTimeout(() => {
        try {
          waiting.postMessage({ type: 'SKIP_WAITING' })
        } catch {
          /* 已激活则忽略 */
        }
      }, 1000)
    } else {
      // 已无等待中的新版本（比如别的标签页已经把它激活了）：直接刷新拿最新资源
      window.clearTimeout(timer)
      reloadNow()
    }
  }

  if (registration) {
    proceed(registration)
  } else if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistration()
      .then(proceed)
      .catch(() => {
        window.clearTimeout(timer)
        reloadNow()
      })
  } else {
    window.clearTimeout(timer)
    reloadNow()
  }
}
