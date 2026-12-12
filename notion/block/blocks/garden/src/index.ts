import { initCustomBlock } from '@notionhq/custom-blocks';
import { NotionDataSource } from '@notionhq/custom-blocks/data-sources';
import { openPage } from '@notionhq/custom-blocks/navigation';
import { setDone, watchTasks, type Task } from './tasks';
import { taskView } from './view';

const view = taskView<Task>(
    async task => {
        const result = await openPage(task.page, { mode: 'side_peek' });
        if (result.status === 'error') throw new Error(result.error.message);
    },
    async (task, done) => {
        const result = await setDone(task, done);
        if (result.status === 'error') throw new Error(result.error.message);
    },
);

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
    view.status.textContent = 'Open this block inside Notion or the local Notion preview to connect Tasks.';
});
