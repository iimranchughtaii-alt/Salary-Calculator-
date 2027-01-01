import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const rootDirPath = path.dirname(fileURLToPath(import.meta.url));

function disabledHmrGuardPlugin(): Plugin {
  return {
    name: 'disabled-hmr-guard',
    apply: 'serve',
    transform(code, id) {
      if (process.env.DISABLE_HMR !== 'true') return null;

      if (id.includes('vite/dist/client/client.mjs') || id.includes('/@vite/client')) {
        if (code.includes('ws.send(JSON.stringify(data));')) {
          return {
            code: code.replace(
              'ws.send(JSON.stringify(data));',
              'if (ws && ws.readyState === 1) { ws.send(JSON.stringify(data)); }'
            ),
            map: null,
          };
        }
      }

      if (id.includes('pwa-entry-point-loaded') && code.includes('import.meta.hot.send(')) {
        return {
          code: 'export default function registerDevSW() {}',
          map: null,
        };
      }

      return null;
    },
    transformIndexHtml(html) {
      if (process.env.DISABLE_HMR !== 'true') return html;
      const cleanupScript = `<script>if('serviceWorker'in navigator){navigator.serviceWorker.getRegistrations().then(function(r){r.forEach(function(reg){var sw=reg.active||reg.waiting||reg.installing;if(sw&&sw.scriptURL&&sw.scriptURL.indexOf('dev-sw.js')!==-1){reg.unregister();}});}).catch(function(){});}</script>`;
      return html.replace('</head>', `${cleanupScript}\n  </head>`);
    },
  };
}

function unwrapCssLayers(css: string): string {
  let out = '';
  const stack: ('unwrap' | 'keep')[] = [];
  let i = 0;
  const len = css.length;

  while (i < len) {
    const ch = css[i];

    // Preserve comments
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) {
        out += css.slice(i);
        break;
      }
      out += css.slice(i, end + 2);
      i = end + 2;
      continue;
    }

    // Preserve strings
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < len) {
        if (css[j] === '\\') {
          j += 2;
          continue;
        }
        if (css[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      out += css.slice(i, j);
      i = j;
      continue;
    }

    // Unwrap @layer statements and blocks so pre-Chrome 99 Android WebViews apply all rules
    if (ch === '@' && css.startsWith('@layer', i)) {
      const nextCh = css[i + 6];
      if (nextCh === ' ' || nextCh === '\t' || nextCh === '\n' || nextCh === '{') {
        let j = i + 6;
        while (j < len && css[j] !== '{' && css[j] !== ';') {
          j += 1;
        }
        if (css[j] === ';') {
          i = j + 1;
          continue;
        }
        if (css[j] === '{') {
          stack.push('unwrap');
          i = j + 1;
          continue;
        }
      }
    }

    if (ch === '{') {
      stack.push('keep');
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '}') {
      const top = stack.pop();
      if (top !== 'unwrap') {
        out += ch;
      }
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function downlevelCssForLegacyAndroidWebView(css: string): string {
  let result = unwrapCssLayers(css);
  // Strip modern oklab/oklch gradient color-space modifiers so Chrome < 111 renders gradients
  result = result.replace(
    /(--tw-gradient-position:\s*[^;}]*?)\s+in\s+(?:oklab|oklch|lab|lch)(?:\s+(?:shorter|longer|increasing|decreasing)\s+hue)?/g,
    '$1'
  );
  // Convert 4-digit #rgba and 8-digit #rrggbbaa hex colors to rgba() for Chrome < 62
  result = result.replace(/#([0-9a-fA-F]{8})\b/g, (_m, hex: string) => {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const a = Number((parseInt(hex.slice(6, 8), 16) / 255).toFixed(3));
    return `rgba(${r},${g},${b},${a})`;
  });
  result = result.replace(/#0000\b/g, 'rgba(0,0,0,0)');
  return result;
}

function legacyWebViewCssPlugin(): Plugin {
  return {
    name: 'legacy-android-webview-css',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const asset of Object.values(bundle)) {
        if (
          asset.type === 'asset' &&
          asset.fileName.endsWith('.css') &&
          typeof asset.source === 'string'
        ) {
          asset.source = downlevelCssForLegacyAndroidWebView(asset.source);
        }
      }
    },
  };
}

function versionJsonPlugin(
  version: string,
  buildNumber: string,
  buildTime: string,
  githubRepo: string
): Plugin {
  return {
    name: 'emit-version-json',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify(
          {
            version,
            buildNumber: buildNumber || null,
            buildTime,
            githubRepo: githubRepo || null,
          },
          null,
          2
        ),
      });
    },
  };
}

export default defineConfig(() => {
  const pkgJsonPath = path.resolve(rootDirPath, 'package.json');
  const pkgVersion = fs.existsSync(pkgJsonPath)
    ? (JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8')) as { version?: string }).version || '1.0.0'
    : '1.0.0';
  const buildNumber = (process.env.VITE_APP_BUILD_NUMBER || '').trim();
  const baseParts = pkgVersion.split('.');
  const effectiveVersion = buildNumber
    ? `${baseParts[0] || '1'}.${baseParts[1] || '0'}.${buildNumber}`
    : pkgVersion;
  const githubRepo = (process.env.VITE_GITHUB_REPO || '').trim();
  const buildTime = new Date().toISOString();

  return {
    define: {
      __APP_VERSION__: JSON.stringify(effectiveVersion),
      __APP_BUILD__: JSON.stringify(buildNumber),
      __BUILD_TIME__: JSON.stringify(buildTime),
      __GITHUB_REPO__: JSON.stringify(githubRepo),
    },
    plugins: [
      react(),
      tailwindcss(),
      disabledHmrGuardPlugin(),
      legacyWebViewCssPlugin(),
      versionJsonPlugin(effectiveVersion, buildNumber, buildTime, githubRepo),
      VitePWA({
        registerType: 'prompt',
        includeAssets: [
          'apple-touch-icon.png',
          'icon.svg',
          'icon-1024x1024.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'splash-hd.png',
        ],
        manifest: {
          id: '/',
          name: 'Payroll',
          short_name: 'Payroll',
          description:
            '15-day biweekly salary, overtime, loan ledger, and offline PDF salary slip generator.',
          theme_color: '#0F766E',
          background_color: '#061814',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          categories: ['finance', 'business', 'productivity'],
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
          shortcuts: [
            {
              name: 'Time Entry',
              short_name: 'Entry',
              description: 'Open 15-day attendance and overtime entry',
              url: '/?tab=attendance',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'PaySlip',
              short_name: 'PaySlip',
              description: 'View and save HD salary slip JPG',
              url: '/?tab=slip',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'Settings',
              short_name: 'Settings',
              description: 'Salary rates, allowances, and backups',
              url: '/?tab=settings',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 15 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,jpg,svg,woff,woff2}'],
          globIgnores: ['assets/aistudio/**'],
          navigateFallbackDenylist: [/^\/privacy\.html$/, /^\/version\.json$/],
        },
        devOptions: {
          enabled: process.env.DISABLE_HMR !== 'true',
          type: 'module',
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
          const distDir = path.resolve(rootDirPath, 'dist');
          const srcAssets = path.resolve(rootDirPath, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': rootDirPath,
      },
      dedupe: ['react', 'react-dom'],
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'jspdf',
        '@capacitor/core',
        '@capacitor/filesystem',
        '@capacitor/share',
      ],
    },
    build: {
      target: 'es2018',
      cssTarget: 'chrome61',
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/jspdf')) return 'vendor-pdf';
            if (id.includes('node_modules/lucide-react')) return 'vendor-icons';
            if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) {
              return 'vendor-react';
            }
            return undefined;
          },
        },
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
