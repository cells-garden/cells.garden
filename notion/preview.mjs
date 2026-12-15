import { constants, copyFileSync, mkdirSync } from 'node:fs';

// The Notion dev shell binds worker_garden.json automatically. Preserve even
// an empty local source, since someone may have removed the sample rows.
const dir = new URL('./block/data/', import.meta.url);
mkdirSync(dir, { recursive: true });
try {
    copyFileSync(new URL('./fixtures/worker_garden.json', import.meta.url),
        new URL('worker_garden.json', dir), constants.COPYFILE_EXCL);
} catch (error) {
    if (error.code !== 'EEXIST') throw error;
}
