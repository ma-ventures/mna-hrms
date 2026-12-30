import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import { defineConfig, type ProxyOptions } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

/**
 * Local HTTPS (mkcert). When certs/dev-cert.pem + certs/dev-key.pem exist,
 * `npm run dev` and `npm run preview` serve https, so phones can install the
 * app and use push notifications without Chrome flags. Create them with:
 *   mkcert -install
 *   mkcert -cert-file certs/dev-cert.pem -key-file certs/dev-key.pem localhost 127.0.0.1 <this machine's LAN IP>
 * Override the paths with HTTPS_CERT_FILE / HTTPS_KEY_FILE.
 */
const certFile = process.env.HTTPS_CERT_FILE || 'certs/dev-cert.pem'
const keyFile = process.env.HTTPS_KEY_FILE || 'certs/dev-key.pem'
const https =
  fs.existsSync(certFile) && fs.existsSync(keyFile)
    ? { cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) }
    : undefined

/**
 * Same-origin API: requests to /api/... are forwarded to the Nest server, so an
 * https page never calls an http API (browsers block that) and the sign-in
 * cookie stays first-party. Use VITE_API_BASE_URL=/api to go through it.
 */
const apiProxy: Record<string, ProxyOptions> = {
  '/api': {
    target: process.env.API_PROXY_TARGET || 'http://127.0.0.1:3000',
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/api/, ''),
  },
}

// https://vite.dev/config/
export default defineConfig({
  server: { https, proxy: apiProxy },
  preview: { https, proxy: apiProxy },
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
        display: 'fullscreen',
        // Browsers that don't honour fullscreen fall back to the first supported mode here.
        display_override: ['fullscreen', 'standalone', 'minimal-ui'],
        orientation: 'any',
        theme_color: '#072b53',
        // Android builds the launch screen from this and the icon: the same navy as the
        // icon's background, so the gold logo sits on one solid colour (no white edges).
        background_color: '#072b53',
        icons: [
          { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/pwa/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        // Keep the big induction video and test pages out of the install download.
        // The map drawing code too: maps need the network anyway.
        globIgnores: ['**/induction/**', '**/__*.html', '**/quietBasemap*', '**/maplibre*'],
        navigateFallback: '/index.html',
        // Server routes must always hit the network, never the cached app shell.
        navigateFallbackDenylist: [/^\/api/, /^\/uploads/, /^\/socket/, /^\/induction\//, /^\/__/],
        cleanupOutdatedCaches: true,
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
