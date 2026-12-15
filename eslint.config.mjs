// Obsidian's review rules, run over everything the community directory scans.
import { defineConfig } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';

export default defineConfig([
    { ignores: ['obsidian-plugin/main.js', 'dist*/', 'dev-dist/', 'scripts/', '*.config.*', 'src/**/*.test.ts'] },
    ...obsidianmd.configs.recommended,
    {
        files: ['**/*.ts'],
        languageOptions: {
            parserOptions: { project: ['tsconfig.obsidian.json', 'tsconfig.ext.json'], tsconfigRootDir: import.meta.dirname },
        },
        // The review reports this one as a warning; it misreads assertions that steer a generic call.
        rules: {
            '@typescript-eslint/no-unnecessary-type-assertion': 'warn',
            'obsidianmd/ui/sentence-case': ['warn', { brands: ['Obsidian', 'Markdown', 'Google', 'GitHub', 'Chrome', 'Notion', 'Max’s Garden Cells', 'Apache-2.0'] }],
        },
    },
    { files: ['ext/**/*.ts'], languageOptions: { globals: { chrome: 'readonly' } } },
    {
        files: ['notion/block/**/*.ts', 'notion/connection/**/*.ts'],
        languageOptions: { parserOptions: { project: ['notion/block/tsconfig.json'] } },
    },
]);
