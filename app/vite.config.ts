import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'

// 构建产物输出到 ../web（服务器上 /opt/lulu/web 即此目录）
export default defineConfig({
  plugins: [
    vue(),
    VitePWA({
      // 改为 prompt + 手动注册：避免计时中或结束页弹出时被自动 reload 打断
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        id: '/',
        name: 'LuLu 番茄钟',
        short_name: 'LuLu番茄钟',
        description: '给小朋友写作业用的专注计时器：快速计时、自定义计时、鼓励与自评、跨设备同步',
        lang: 'zh-CN',
        categories: ['education', 'productivity'],
        theme_color: '#FF6F61',
        background_color: '#FFF7EF',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        clientsClaim: false,
        skipWaiting: false,
      },
    }),
  ],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:12180' },
  },
  build: {
    outDir: '../web',
    emptyOutDir: true,
  },
})
