import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(({command}) => {
  const isBuild = command === 'build';
  if (isBuild) {
    process.env.NODE_ENV = 'production';
  }
  return {
    base: './',
    define: isBuild
      ? {
          'process.env.NODE_ENV': JSON.stringify('production'),
        }
      : undefined,
    build: {
      assetsInlineLimit: 100_000_000,
      cssCodeSplit: false,
      copyPublicDir: true,
      sourcemap: false,
      chunkSizeWarningLimit: 2000,
      rolldownOptions: {
        output: {
          format: 'iife' as const,
          name: 'P2PRoomApp',
          inlineDynamicImports: true,
        },
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: false,
        manifest: {
          id: './',
          name: 'P2P Room',
          short_name: 'P2P Room',
          description:
            'Direct peer-to-peer rooms for video calls, voice notes, file sharing, messaging, and live location maps.',
          theme_color: '#3949AB',
          background_color: '#F4F5FB',
          display: 'standalone',
          start_url: './',
          scope: './',
          icons: [
            {
              src: './pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: './pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: './pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      // Emits external JS/CSS with a strict script-src 'self' CSP in dist/index.html
      // (avoiding brittle SHA-256 hashing over a 1.3 MB inline script on GitHub Pages),
      // and writes a standalone self-contained single-file copy to p2p-room.html.
      {
        name: 'csp-and-standalone-html',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const htmlPath = path.join(distDir, 'index.html');
          if (!fs.existsSync(htmlPath)) {
            return;
          }

          const rawHtml = fs.readFileSync(htmlPath, 'utf8');
          const baseCspDirectives = [
            "default-src 'self'",
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
            "font-src 'self' data: https://fonts.gstatic.com",
            "img-src 'self' data: blob: https://server.arcgisonline.com https://*.tile.openstreetmap.org https://*.tile.opentopomap.org",
            "media-src 'self' data: blob:",
            "worker-src 'self' blob:",
            "child-src 'self' blob:",
            "connect-src 'self' wss://p2p-signal.anupampanigrahisupernova.workers.dev https://p2p-signal.anupampanigrahisupernova.workers.dev wss://broker.emqx.io:8084 wss://broker.hivemq.com:8884 wss://test.mosquitto.org:8081",
            "manifest-src 'self'",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
          ];
          const injectCsp = (doc: string, scriptSrc: string): string => {
            const csp = [
              baseCspDirectives[0],
              `script-src ${scriptSrc}`,
              ...baseCspDirectives.slice(1),
            ].join('; ');
            const cleaned = doc.replace(
              /<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>\s*/gi,
              '',
            );
            return cleaned.replace(
              '<meta name="referrer" content="no-referrer" />',
              `<meta name="referrer" content="no-referrer" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`,
            );
          };

          // 1. Build standalone single-file HTML (for offline file:// and Android WebView)
          let standaloneHtml = rawHtml
            .replace(/<link\b[^>]*rel=["']manifest["'][^>]*>\s*/gi, '')
            .replace(/<link\b[^>]*rel=["'](?:icon|apple-touch-icon)["'][^>]*>\s*/gi, '');
          standaloneHtml = standaloneHtml.replace(
            /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["'](\.?\/[^"']+\.css)["'][^>]*>/gi,
            (match, href: string) => {
              const filePath = path.resolve(distDir, href.replace(/^\.?\//, ''));
              if (!fs.existsSync(filePath)) return match;
              const css = fs
                .readFileSync(filePath, 'utf8')
                .replace(/\/\*\$vite\$:\d+\*\//g, '')
                .replace(/<\/style/gi, '<\\/style')
                .trim();
              return `<style>${css}</style>`;
            },
          );

          const inlinedScripts: string[] = [];
          standaloneHtml = standaloneHtml.replace(
            /<script\b[^>]*src=["'](\.?\/[^"']+\.js)["'][^>]*><\/script>/gi,
            (match, src: string) => {
              const filePath = path.resolve(distDir, src.replace(/^\.?\//, ''));
              if (!fs.existsSync(filePath)) return match;
              const js = fs
                .readFileSync(filePath, 'utf8')
                .replace(/<\/script/gi, '<\\/script')
                .replace(/<!--/g, '<\\!--');
              inlinedScripts.push(`<script>${js}</script>`);
              return '';
            },
          );
          if (inlinedScripts.length > 0) {
            const combined = inlinedScripts.join('\n');
            standaloneHtml = standaloneHtml.replace('</body>', () => `${combined}\n</body>`);
          }

          const scriptHashes = new Set<string>();
          const scriptTagRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
          let sMatch: RegExpExecArray | null;
          while ((sMatch = scriptTagRe.exec(standaloneHtml)) !== null) {
            const content = sMatch[1];
            if (content.length > 0) {
              const hash = crypto.createHash('sha256').update(content, 'utf8').digest('base64');
              scriptHashes.add(`'sha256-${hash}'`);
            }
          }
          standaloneHtml = injectCsp(
            standaloneHtml,
            ["'self'", ...Array.from(scriptHashes)].join(' '),
          );

          const rootHtmlPath = path.resolve(import.meta.dirname, 'p2p-room.html');
          fs.writeFileSync(rootHtmlPath, standaloneHtml, 'utf8');

          // Keep Android WebView bundled asset synced when /android exists
          const androidMainDir = path.resolve(import.meta.dirname, 'android/app/src/main');
          if (fs.existsSync(androidMainDir)) {
            const androidAssetsDir = path.join(androidMainDir, 'assets');
            fs.mkdirSync(androidAssetsDir, { recursive: true });
            fs.copyFileSync(rootHtmlPath, path.join(androidAssetsDir, 'p2p-room.html'));
          }

          // 2. Keep dist/index.html using external ./assets/* files with pure script-src 'self'
          let distHtml = rawHtml
            .replace(/<script\b([^>]*\bsrc=["']\.?\/[^"']+\.js["'][^>]*)><\/script>/gi, (_match, attrs: string) => {
              const cleanedAttrs = attrs
                .replace(/\s*\btype=["']module["']/gi, '')
                .replace(/\s*\bcrossorigin(?:=["'][^"']*["'])?/gi, '')
                .trim();
              return `<script defer ${cleanedAttrs}></script>`;
            })
            .replace(/<link\b([^>]*\brel=["']stylesheet["'][^>]*\bhref=["']\.?\/[^"']+\.css["'][^>]*)>/gi, (_match, attrs: string) => {
              const cleanedAttrs = attrs
                .replace(/\s*\bcrossorigin(?:=["'][^"']*["'])?/gi, '')
                .trim();
              return `<link ${cleanedAttrs}>`;
            });
          distHtml = injectCsp(distHtml, "'self'");
          fs.writeFileSync(htmlPath, distHtml, 'utf8');
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'fflate',
        'jsqr',
        'leaflet',
        'mqtt',
        'qrcode',
      ],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
