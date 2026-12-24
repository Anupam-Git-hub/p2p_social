import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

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
      copyPublicDir: false,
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
      // Bundles the built JS and CSS inline into a single self-contained HTML file
      // (dist/index.html) and writes a non-gitignored copy to p2p-room.html.
      {
        name: 'inline-single-html',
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

          let html = fs.readFileSync(htmlPath, 'utf8');
          const inlinedFiles: string[] = [];

          // Inline all local stylesheet links
          html = html.replace(
            /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["'](\.?\/[^"']+\.css)["'][^>]*>/gi,
            (match, href: string) => {
              const filePath = path.resolve(distDir, href.replace(/^\.?\//, ''));
              if (!fs.existsSync(filePath)) return match;
              const css = fs
                .readFileSync(filePath, 'utf8')
                .replace(/\/\*\$vite\$:\d+\*\//g, '')
                .replace(/<\/style/gi, '<\\/style')
                .trim();
              inlinedFiles.push(filePath);
              return `<style>${css}</style>`;
            },
          );

          // Inline all local script tags and place them right before </body>
          // so classic IIFE execution runs after #root is parsed (safe on file://).
          const scripts: string[] = [];
          html = html.replace(
            /<script\b[^>]*src=["'](\.?\/[^"']+\.js)["'][^>]*><\/script>/gi,
            (match, src: string) => {
              const filePath = path.resolve(distDir, src.replace(/^\.?\//, ''));
              if (!fs.existsSync(filePath)) return match;
              const js = fs
                .readFileSync(filePath, 'utf8')
                .replace(/<\/script/gi, '<\\/script')
                .replace(/<!--/g, '<\\!--');
              inlinedFiles.push(filePath);
              scripts.push(`<script>${js}</script>`);
              return '';
            },
          );

          if (scripts.length > 0) {
            const combined = scripts.join('\n');
            html = html.replace('</body>', () => `${combined}\n</body>`);
          }

          // Compute exact SHA-256 hashes of every inline <script> block so we can enforce
          // a strict Content-Security-Policy without 'unsafe-inline' for scripts.
          const scriptHashes = new Set<string>();
          const scriptTagRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
          let sMatch: RegExpExecArray | null;
          while ((sMatch = scriptTagRe.exec(html)) !== null) {
            const content = sMatch[1];
            if (content.length > 0) {
              const hash = crypto.createHash('sha256').update(content, 'utf8').digest('base64');
              scriptHashes.add(`'sha256-${hash}'`);
            }
          }
          const scriptSrc = ["'self'", ...Array.from(scriptHashes)].join(' ');
          const csp = [
            "default-src 'self'",
            `script-src ${scriptSrc}`,
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
            "font-src 'self' data: https://fonts.gstatic.com",
            "img-src 'self' data: blob: https://server.arcgisonline.com https://*.tile.openstreetmap.org https://*.tile.opentopomap.org",
            "media-src 'self' data: blob:",
            "worker-src 'self' blob:",
            "child-src 'self' blob:",
            "connect-src 'self' wss://p2p-signal.anupampanigrahisupernova.workers.dev https://p2p-signal.anupampanigrahisupernova.workers.dev wss://broker.emqx.io:8084 wss://broker.hivemq.com:8884 wss://test.mosquitto.org:8081",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
          ].join('; ');
          html = html.replace(/<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>\s*/gi, '');
          html = html.replace(
            '<meta name="referrer" content="no-referrer" />',
            `<meta name="referrer" content="no-referrer" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`,
          );

          fs.writeFileSync(htmlPath, html, 'utf8');

          // Remove now-inlined chunk files and empty assets folder so dist/ only has index.html
          for (const file of inlinedFiles) {
            if (fs.existsSync(file)) fs.unlinkSync(file);
          }
          const assetsDir = path.join(distDir, 'assets');
          if (fs.existsSync(assetsDir) && fs.readdirSync(assetsDir).length === 0) {
            fs.rmdirSync(assetsDir);
          }

          // Mirror standalone HTML to workspace root (not gitignored) for easy export
          const rootHtmlPath = path.resolve(import.meta.dirname, 'p2p-room.html');
          fs.copyFileSync(htmlPath, rootHtmlPath);

          // Keep Android WebView bundled asset synced when /android exists
          const androidMainDir = path.resolve(import.meta.dirname, 'android/app/src/main');
          if (fs.existsSync(androidMainDir)) {
            const androidAssetsDir = path.join(androidMainDir, 'assets');
            fs.mkdirSync(androidAssetsDir, { recursive: true });
            fs.copyFileSync(htmlPath, path.join(androidAssetsDir, 'p2p-room.html'));
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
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
