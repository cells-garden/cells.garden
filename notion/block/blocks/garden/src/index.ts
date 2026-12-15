import { initCustomBlock } from '@notionhq/custom-blocks';
import { NotionDataSource } from '@notionhq/custom-blocks/data-sources';
import { openPage } from '@notionhq/custom-blocks/navigation';
import { watchTasks, type Task } from './tasks';
import { gardenView } from './view';

const view = gardenView<Task>(async task => {
    const result = await openPage(task.page, { mode: 'side_peek' });
    if (result.status === 'error') throw new Error(result.error.message);
});

async function start() {
    await initCustomBlock();
    const watcher = watchTasks(NotionDataSource.fromKey('tasks'), view.render);
    view.more.onclick = () => watcher.more();
    window.addEventListener('pagehide', event => {
        if (event.persisted) return;
        watcher.destroy();
        view.destroy();
    });
}

void start().catch(() => {
    view.status.textContent = 'Open this block in Notion or the local preview to connect your tasks.';
});
