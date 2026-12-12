import '@notionhq/custom-blocks/nds.css';
import '@notionhq/custom-blocks/scrollbars.css';
import { createScene, type GardenTask } from './scene';
import './style.css';

export function taskView<Task extends GardenTask>(
    open: (task: Task) => void | Promise<void>,
    save: (task: Task, done: boolean) => Promise<void>,
) {
    const host = document.querySelector<HTMLElement>('.garden-scene')!;
    const heading = document.querySelector<HTMLElement>('#task-source')!;
    const count = document.querySelector<HTMLElement>('#task-count')!;
    const status = document.querySelector<HTMLElement>('#task-status')!;
    const error = document.querySelector<HTMLElement>('#task-error')!;
    const list = document.querySelector<HTMLUListElement>('#task-list')!;
    const more = document.querySelector<HTMLButtonElement>('#task-more')!;

    let tasks = new Map<string, Task>();
    let scene: ReturnType<typeof createScene> | undefined;

    async function openTask(id: string) {
        const task = tasks.get(id);
        if (!task) return;
        error.textContent = '';
        try {
            await open(task);
        } catch {
            if (tasks.has(id)) error.textContent = 'Could not open this task in Notion.';
        }
    }

    async function changeDone(id: string, checkbox: HTMLInputElement) {
        const task = tasks.get(id);
        if (!task || checkbox.disabled) return;
        error.textContent = '';
        checkbox.disabled = true;
        try {
            await save(task, checkbox.checked);
        } catch (reason) {
            if (!checkbox.isConnected) return;
            checkbox.checked = tasks.get(id)?.isComplete ?? task.isComplete;
            error.textContent = 'Could not update this task. ' + (reason instanceof Error ? reason.message : 'Check your edit access.');
        } finally {
            checkbox.disabled = false;
        }
    }

    function createRow(id: string) {
        const item = document.createElement('li');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.onchange = () => void changeDone(id, checkbox);
        const button = document.createElement('button');
        button.type = 'button';
        button.onclick = () => void openTask(id);
        item.append(checkbox, button);
        return { item, checkbox, button };
    }

    const rows = new Map<string, ReturnType<typeof createRow>>();

    function render(state: {source: string; tasks: Task[]; message: string; hasMore: boolean}) {
        tasks = new Map(state.tasks.map(task => [task.id, task]));
        heading.textContent = state.source;
        status.textContent = state.message;
        more.hidden = !state.hasMore;
        const complete = state.tasks.filter(task => task.isComplete).length;
        count.textContent = tasks.size ? complete + ' of ' + tasks.size + ' done' : '';
        if (!tasks.size) error.textContent = '';

        // Reuse controls so unrelated changes keep keyboard focus and list position.
        for (const [id, row] of rows) {
            if (!tasks.has(id)) {
                row.item.remove();
                rows.delete(id);
            }
        }
        const cells = state.tasks.map(({ id, title, isComplete }, index) => {
            const row = rows.get(id) ?? createRow(id);
            rows.set(id, row);
            row.button.textContent = title;
            row.checkbox.setAttribute('aria-label', title);
            // A newer snapshot can arrive before a pending write is acknowledged.
            // Keep the checkbox, completion count and plant on the same snapshot.
            row.checkbox.checked = isComplete;
            if (list.children[index] !== row.item) list.insertBefore(row.item, list.children[index] ?? null);
            return { id, title, isComplete };
        });

        host.hidden = !tasks.size;
        if (tasks.size) {
            scene ??= createScene(host, id => void openTask(id));
            scene.update(cells);
        } else {
            scene?.destroy();
            scene = undefined;
            host.replaceChildren();
        }
    }

    return {
        render, status, more,
        destroy() { scene?.destroy(); },
    };
}
