import { ref } from 'vue'
import { registerSW } from 'virtual:pwa-register'

export const swUpdateReady = ref(false)
let updateFn: ((reload?: boolean) => Promise<void>) | null = null

/** 手动注册 Service Worker（index.html 不注入 registerSW.js，避免重复注册） */
export function initSwUpdate(): void {
  try {
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        swUpdateReady.value = true
      },
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return
        // 主动检查更新；显式 update() 按规范会绕过 HTTP 缓存拉取 sw.js
        window.setInterval(() => void registration.update(), 30 * 60 * 1000)
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) void registration.update()
        })
      },
    })
    updateFn = (reload?: boolean) => updateSW(reload)
  } catch {
    updateFn = null
  }
}

export function applySwUpdate(): void {
  if (updateFn) void updateFn(true)
}
