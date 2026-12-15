import { currentDocument } from '../../../../../src/core/host-document';
import type { GardenTask } from './scene';
import { gardenView } from './view';

type Snapshot = { tasks: GardenTask[]; hasMore: boolean; databaseId?: string };
const scheme = window.matchMedia('(prefers-color-scheme: dark)');
const doc = currentDocument();
doc.documentElement.classList.add('nds');
function applyScheme() {
    const mode = scheme.matches ? 'dark' : 'light';
    doc.documentElement.dataset.displayMode = mode;
    doc.documentElement.style.colorScheme = mode;
}
applyScheme();
scheme.addEventListener('change', applyScheme);

const view = gardenView<GardenTask>(task => {
    window.open('https://app.notion.com/p/' + task.id.replaceAll('-', ''), '_blank', 'noopener,noreferrer');
});

const menu = doc.querySelector<HTMLDetailsElement>('.garden-options')!;
menu.hidden = false;
const header = doc.querySelector<HTMLElement>('.garden-options nav')!;
const link = header.createEl('a', { text: 'Open in Notion' });
link.target = '_blank';
link.rel = 'noopener noreferrer';
link.hidden = true;
const reload = header.createEl('button', { type: 'button', text: 'Refresh' });
reload.onclick = () => { menu.open = false; void refresh(); };
doc.title = 'Cells.garden for Notion';

let current: Snapshot = { tasks: [], hasMore: false };
let limit = 100;
let reading = false;
let generation = 0;

/** This standalone browser companion only talks to its own local server. */
async function readGarden(data: object): Promise<unknown> {
    const response = await window.fetch(new URL('tasks', window.location.href), {
        method: 'POST', mode: 'same-origin', referrerPolicy: 'strict-origin', redirect: 'error', credentials: 'omit',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    if (!response.ok) throw new Error(response.status === 409
        ? 'The task changed in Notion. Refresh and try again.' : 'Check your Notion connection.');
    const payload: unknown = await response.json();
    return payload;
}

function isTask(value: unknown): value is GardenTask {
    return typeof value === 'object' && value !== null
        && 'id' in value && typeof value.id === 'string'
        && 'title' in value && typeof value.title === 'string'
        && 'isComplete' in value && typeof value.isComplete === 'boolean';
}

function isSnapshot(value: unknown): value is Snapshot {
    return typeof value === 'object' && value !== null
        && 'tasks' in value && Array.isArray(value.tasks) && value.tasks.every(isTask)
        && 'hasMore' in value && typeof value.hasMore === 'boolean'
        && (!('databaseId' in value) || typeof value.databaseId === 'string');
}

function render() {
    link.hidden = !current.databaseId;
    if (current.databaseId) link.href = 'https://app.notion.com/p/' + current.databaseId.replaceAll('-', '');
    const message = current.tasks.length ? '' : 'Add a page in Notion to start growing.';
    view.render({ ...current, source: 'cells.garden', message, hasMore: current.hasMore && limit < 999 });
}

async function refresh() {
    if (reading) {
        generation++;
        return;
    }
    const request = ++generation;
    reading = reload.disabled = true;
    try {
        const next = await readGarden({ limit });
        if (generation !== request) return;
        if (!isSnapshot(next)) throw new Error('Invalid task list.');
        current = next;
        render();
    } catch {
        view.status.textContent = 'Could not refresh tasks. Check your connection or reopen cells.garden for Notion.';
    } finally {
        reading = reload.disabled = false;
        if (request !== generation) void refresh();
    }
}

view.more.onclick = () => { limit = Math.min(999, limit + 100); void refresh(); };
window.addEventListener('focus', () => void refresh());
doc.addEventListener('visibilitychange', () => { if (!doc.hidden) void refresh(); });
window.setInterval(() => { if (!doc.hidden && !reading) void refresh(); }, 20_000);
void refresh();
