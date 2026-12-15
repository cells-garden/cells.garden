import { currentDocument } from '../../../../../src/core/host-document';
import '@notionhq/custom-blocks/nds.css';
import '@notionhq/custom-blocks/scrollbars.css';
import { createScene, type GardenTask } from './scene';
import './style.css';

export function gardenView<Task extends GardenTask>(open: (task: Task) => void | Promise<void>) {
    const doc = currentDocument();
    const host = doc.querySelector<HTMLElement>('.garden-scene')!;
    const heading = doc.querySelector<HTMLElement>('#task-source')!;
    const status = doc.querySelector<HTMLElement>('#task-status')!;
    const error = doc.querySelector<HTMLElement>('#task-error')!;
    const more = doc.querySelector<HTMLButtonElement>('#task-more')!;
    let tasks = new Map<string, Task>();
    let scene: ReturnType<typeof createScene> | undefined;

    async function openPage(id: string) {
        const task = tasks.get(id);
        if (!task) return;
        error.textContent = '';
        try {
            await open(task);
        } catch {
            if (tasks.has(id)) error.textContent = 'Could not open this page in Notion.';
        }
    }

    function render(state: {source: string; tasks: Task[]; message: string; hasMore: boolean}) {
        tasks = new Map(state.tasks.map(task => [task.id, task]));
        heading.textContent = state.source;
        status.textContent = state.message;
        more.hidden = !state.hasMore;
        host.hidden = !tasks.size;
        if (tasks.size) {
            scene ??= createScene(host, id => void openPage(id));
            scene.update(state.tasks);
        } else {
            error.textContent = '';
            scene?.destroy();
            scene = undefined;
            host.replaceChildren();
        }
    }

    return { render, status, more, destroy() { scene?.destroy(); } };
}
