import { defineConfig } from 'vite';

export default defineConfig({
    base: './',
    envDir: false,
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
});
