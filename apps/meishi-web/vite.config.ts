import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['icon-180.png', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: '名刺帳',
        short_name: '名刺帳',
        description: '名刺をかざすだけで登録できる、端末内完結の名刺管理',
        lang: 'ja',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#f2f3f6',
        theme_color: '#ffffff',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // アプリ本体・OCR モデル・ONNX Runtime を最初に保存し、以後はオフラインで動く
        globPatterns: ['**/*.{js,mjs,css,html,png,svg,wasm,onnx,txt}'],
        // vite が出力する wasm の複製は使わない（public/ort/ のものを使う）
        globIgnores: ['assets/*.wasm', 'dict/**'],
        maximumFileSizeToCacheInBytes: 40 * 1024 * 1024,
        navigateFallback: 'index.html',
        runtimeCaching: [
          { urlPattern: /\/dict\/.*\.bin$/, handler: 'CacheFirst', options: { cacheName: 'reading-dict' } },
        ],
      },
    }),
  ],
  worker: { format: 'es' },
  resolve: {
    // kuromoji はブラウザ向けにまとめられた版を使う（Node の path モジュールに依存しないため）
    alias: { kuromoji: 'kuromoji/build/kuromoji.js' },
  },
  test: {
    environment: 'node',
    testTimeout: 300000,
  },
});
