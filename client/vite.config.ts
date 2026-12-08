import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Installable app + offline app shell.
    // Only the app's own files (JS/CSS/HTML/icons) are cached. API responses are
    // never cached: HR, payroll and attendance data must always be live and must
    // not stay on shared office devices after logout.
    VitePWA({
      // Ask before switching to a new version (see PwaUpdatePrompt) so nobody
      // loses a half-filled form to an automatic reload.
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['malogo.png', 'pwa/apple-touch-icon.png'],
      manifest: {
        id: '/',
        name: 'Mark Anthony Ventures HRMS',
        short_name: 'MA HRMS',
        description: 'Attendance, leave, payroll and HR for Mark Anthony Ventures.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        theme_color: '#072b53',
        background_color: '#ffffff',
        icons: [
          { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/pwa/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        // Keep the big induction video and test pages out of the install download.
        globIgnores: ['**/induction/**', '**/__*.html'],
        navigateFallback: '/index.html',
        // Server routes must always hit the network, never the cached app shell.
        navigateFallbackDenylist: [/^\/api/, /^\/uploads/, /^\/socket/, /^\/induction\//, /^\/__/],
        cleanupOutdatedCaches: true,
        // Push + notification-click handlers (public/push-sw.js).
        importScripts: ['/push-sw.js'],
        // The app is currently one ~2.2 MB JS file (≈600 KB gzipped); allow up to 4 MiB.
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        runtimeCaching: [
          {
            // Google Fonts (Plus Jakarta Sans) so text looks right offline.
            urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      // Service worker stays off in `npm run dev`; test with `npm run build && npm run preview`.
      devOptions: { enabled: false },
    }),
  ],
})
