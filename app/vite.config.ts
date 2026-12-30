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
        name: 'Lulu工具屋',
        short_name: 'Lulu工具屋',
        description: '给小朋友的学习工具集合：番茄钟专注计时与历史记录，持续加入古诗词背诵等学习工具',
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
