import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const isLocalOffline = process.env.VITE_APP_MODE === 'local';

export default defineConfig({
  base: isLocalOffline ? './' : '/',
  plugins: [
    react(),
    ...(isLocalOffline
      ? []
      : [
          VitePWA({
            registerType: 'autoUpdate',
            includeAssets: ['icon.svg'],
            workbox: {
              navigateFallbackDenylist: [/^\/api\//, /^\/downloads\//],
              cleanupOutdatedCaches: true,
              skipWaiting: true,
              clientsClaim: true,
            },
            manifest: {
              name: 'To Do — 跨平台待办',
              short_name: 'To Do',
              description: '仿 Microsoft To Do 的跨平台多用户待办应用，支持全平台实时云同步',
              theme_color: '#2564CF',
              background_color: '#F3F3F3',
              display: 'standalone',
              start_url: '/',
              icons: [
                {
                  src: '/icon.svg',
                  sizes: 'any',
                  type: 'image/svg+xml',
                  purpose: 'any maskable',
                },
              ],
            },
          }),
        ]),
  ],
  build: {
    outDir: isLocalOffline ? 'dist-local' : 'dist',
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
    },
  },
});
