import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import publicSupabase from './config/public-supabase.json';
import { changelogPlugin } from './scripts/changelog.mjs';

/**
 * The public Supabase values from .env* at the repo root plus the real
 * environment, VITE_ prefix optional, so the same env works in dev, Vercel and
 * CI. RLS protects the data. The secret key is never read. Every build uses this.
 */
export function supabaseEnv(mode: string) {
    const env = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), '');
    const url = env.VITE_SUPABASE_URL ?? env.SUPABASE_URL ?? publicSupabase.url;
    const key = env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.SUPABASE_PUBLISHABLE_KEY ?? publicSupabase.publishableKey;
    return {
        url,
        define: {
            'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(url),
            'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(key),
        },
    };
}

/**
 * Whether a build carries the garden's items and pets (src/core/extras.ts),
 * which stay out of production until Max approves them. The dev server has
 * them, and so does Vercel's build of the dev branch when `fromDevBranch`
 * allows it (only the web app is deployed from there). CELLS_EXTRAS=1 turns
 * them on for any build, for tests, and CELLS_EXTRAS=0 off. Only the real
 * environment is read, never an .env file, so a local file can never slip
 * them into a release.
 */
export function extrasFlag(command: string, fromDevBranch: boolean): string {
    const forced = process.env.CELLS_EXTRAS;
    if (forced === '1' || forced === 'true') return 'true';
    if (forced === '0' || forced === 'false') return 'false';
    const on = command === 'serve' || (fromDevBranch && process.env.VERCEL_GIT_COMMIT_REF === 'dev');
    return JSON.stringify(on);
}

// The web app is the core build.
export default defineConfig(({ command, mode }) => {
    const devInstall = command === 'serve' || process.env.VERCEL_GIT_COMMIT_REF === 'dev';
    const installName = 'Garden:DEV';
    return {
        root: 'src/web',
        publicDir: '../../public',
        define: {
            ...supabaseEnv(mode).define,
            __CELLS_BROWSER_STORAGE__: 'true',
            __CELLS_SYSTEM_CLIPBOARD__: 'true',
            __CELLS_EXTRAS__: extrasFlag(command, true),
            // Only the web app has a service worker to receive a push.
            __CELLS_WEB_PUSH__: 'true',
        },
        plugins: [
            devInstall && {
                name: 'dev-install',
                transformIndexHtml(html) {
                    return html
                        .replace(/<title>.*?<\/title>/, `<title>${installName}</title>`)
                        .replace('name="apple-mobile-web-app-title" content="Garden"', `name="apple-mobile-web-app-title" content="${installName}"`)
                        .replace('href="/icon.svg" type="image/svg+xml"', 'href="/dev-icon-192.png" type="image/png"')
                        .replace('href="/icon-180.png"', 'href="/dev-icon-180.png"');
                },
            },
            // Serve guide links like /guide/ before Vite falls back to the garden.
            {
                name: 'public-directory-index',
                configureServer(server) {
                    server.middlewares.use((request, _response, next) => {
                        const url = request.url ?? '';
                        const path = url.split('?')[0];
                        if (/^\/(?:[a-z0-9_-]+\/)+$/.test(path) && existsSync(join(server.config.publicDir, path, 'index.html'))) {
                            request.url = path + 'index.html' + url.slice(path.length);
                        }
                        next();
                    });
                },
            },
            // Email clients need a stable URL. Serve the original artwork unchanged.
            {
                name: 'sign-in-forest',
                apply: 'build',
                generateBundle() {
                    this.emitFile({
                        type: 'asset',
                        fileName: 'mail/forest.png',
                        source: readFileSync(new URL('./src/assets/bg_image.png', import.meta.url)),
                    });
                },
            },
            // "What's new": the commits of the branch being built (scripts/changelog.mjs).
            changelogPlugin({ cwd: fileURLToPath(new URL('.', import.meta.url)) }),
            // PWA: web manifest + Workbox service worker, so the garden installs on
            // a phone and opens offline. The manifest is generated here rather than
            // kept in public/, so the plugin precaches it and injects the <link>
            // into dist/index.html itself. Nothing of this runs in dev (devOptions
            // off): "virtual:pwa-register" is a no-op there.
            VitePWA({
                // A new build waits until the page applies it (src/web/main.ts does
                // that as soon as no modal or inline edit is open), then the page
                // reloads once. Registration lives in src/web/main.ts.
                registerType: 'autoUpdate',
                injectRegister: false,
                // public/ files to precache on top of the manifest icons.
                includeAssets: [devInstall ? 'dev-icon-180.png' : 'icon-180.png'],
                manifest: {
                    name: devInstall ? installName : 'cells.garden',
                    short_name: devInstall ? installName : 'Garden',
                    description: 'A free visual project planner where tasks grow into a pixel-art garden.',
                    start_url: './',
                    scope: './',
                    display: 'standalone',
                    orientation: 'any',
                    background_color: '#1e1e1e',
                    theme_color: '#1e1e1e',
                    icons: devInstall ? [
                        { src: 'dev-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
                        { src: 'dev-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
                    ] : [
                        { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
                        { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
                        { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
                        { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
                    ],
                },
                workbox: {
                    // Everything Vite emits: index.html plus the hashed assets/ files.
                    // The sprites are inlined into the JS (assetsInlineLimit below), so
                    // there are no other image files; the public/ icons and the manifest
                    // are added by the plugin (includeAssets + manifest icons) and must
                    // not be globbed a second time. Extend this if an asset ever gets
                    // emitted as a file (scripts/test-web.mjs fails offline if one is
                    // missing from the precache).
                    globPatterns: ['**/*.{html,js,css}'],
                    globIgnores: ['desktop/return/**'],
                    // Only application routes get the shell. Public guides and
                    // unknown URLs must keep their own content or 404 response.
                    // Magic links on "/?code=..." still reach index.html.
                    navigateFallback: 'index.html',
                    navigateFallbackAllowlist: [
                        /^\/(?:index\.html)?(?:\?|$)/,
                        /^\/(?:tutorial\/?|(?:garden|user|invite)(?:\/[^?]*)?)(?:\?|$)/,
                    ],
                    // Plain pages next to the app, such as the privacy policy, load as themselves.
                    navigateFallbackDenylist: [/^\/privacy/],
                    // No runtimeCaching on purpose: only precached same-origin URLs are
                    // ever served from the worker. Cross-origin requests (Supabase auth
                    // and data) pass straight through and are never cached.
                    cleanupOutdatedCaches: true,
                    // Spelled out because registration is explicit (injectRegister false).
                    // skipWaiting stays off: the page sends SKIP_WAITING itself when it is
                    // safe to reload (see onNeedRefresh in src/web/main.ts).
                    skipWaiting: true,
                    clientsClaim: true,
                    // The sprites are inlined into the single JS chunk (assetsInlineLimit
                    // below), so it grows with the asset pack. Workbox's 2 MiB default
                    // would silently drop it from the precache and break offline start.
                    maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
                    // One self-contained sw.js instead of sw.js + workbox-<hash>.js.
                    inlineWorkboxRuntime: true,
                    // Web Push: showing a push and opening its cell (public/push-sw.js).
                    // Loaded by the worker itself, beside the precache, which it leaves alone.
                    importScripts: ['push-sw.js'],
                },
            }),
        ],
        build: {
            outDir: '../../dist',
            emptyOutDir: true,
            // Match the old esbuild `dataurl` loader: every sprite ends up inlined,
            // so the garden works offline and inside an extension without asset paths.
            assetsInlineLimit: 256 * 1024,
            target: 'es2020',
            chunkSizeWarningLimit: 1024,
        },
        server: {
            host: '127.0.0.1',
            // Vite's CLI does not read PORT on its own. Honouring it lets a
            // harness (or a second checkout) hand this server a free port
            // instead of colliding on the default.
            port: Number(process.env.PORT) || 5173,
            strictPort: true,
            fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.design-staging/**'] },
        },
    };
});
