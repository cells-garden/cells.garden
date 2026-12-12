import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
    base: './',
    envDir: false,
    // The local companion uses the same scene and task controls. The Worker
    // build always uses the native SDK and has no access to the local API.
    plugins: mode === 'desktop' ? [{
        name: 'desktop-entry',
        transformIndexHtml: {
            order: 'pre',
            handler: html => html.replace('./src/index.ts', './src/desktop.ts'),
        },
    }] : [],
    define: {
        __CELLS_BROWSER_STORAGE__: 'false',
        __CELLS_SYSTEM_CLIPBOARD__: 'false',
        __CELLS_EXTRAS__: 'false',
        __CELLS_WEB_PUSH__: 'false',
    },
    build: {
        assetsInlineLimit: 1024 * 1024,
        target: 'es2022',
        chunkSizeWarningLimit: 1200,
    },
}));
