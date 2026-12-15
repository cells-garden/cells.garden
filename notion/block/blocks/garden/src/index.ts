import { initCustomBlock } from '@notionhq/custom-blocks';
import { NotionDataSource } from '@notionhq/custom-blocks/data-sources';
import { openPage } from '@notionhq/custom-blocks/navigation';
import { watchPages, type GardenEntry } from './pages';
import { gardenView } from './view';

const view = gardenView<GardenEntry>(async entry => {
    const result = await openPage(entry.page, { mode: 'side_peek' });
    if (result.status === 'error') throw new Error(result.error.message);
});

async function start() {
    await initCustomBlock();
    const watcher = watchPages(NotionDataSource.fromKey('garden'), view.render);
    view.more.onclick = () => watcher.more();
    window.addEventListener('pagehide', event => {
        if (event.persisted) return;
        watcher.destroy();
        view.destroy();
    });
}

void start().catch(() => {
    view.status.textContent = 'Open this block in Notion or the local preview to connect your garden.';
});
