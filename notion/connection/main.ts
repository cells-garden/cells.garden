import { currentDocument } from '../../src/core/host-document';
import { taskView } from '../block/blocks/garden/src/view';
import type { GardenTask } from '../block/blocks/garden/src/scene';
import sample from '../fixtures/worker_tasks.json';
import './main.css';

type Choice = { id: string; name: string };
type Binding = Choice & { field: string; label: string; database: string | null };
type Task = GardenTask & { receipt: string };
const doc = currentDocument();
const el = <T extends HTMLElement = HTMLElement>(id: string) => doc.getElementById(id) as T;
const source = el<HTMLSelectElement>('source'), field = el<HTMLSelectElement>('field');
const notice = el('notice'), panel = doc.querySelector<HTMLElement>('.task-panel')!;
const openButton = el<HTMLButtonElement>('open'), refresh = el<HTMLButtonElement>('refresh');
const database = el<HTMLAnchorElement>('notion');
const confirmation = el<HTMLDialogElement>('confirm');
const example: Task[] = sample.rows.map(row => ({ id: row.id, title: row.title, isComplete: row.done, receipt: '' }));
const scheme = window.matchMedia('(prefers-color-scheme: dark)');
function applyScheme() {
    doc.documentElement.dataset.displayMode = scheme.matches ? 'dark' : 'light';
}
applyScheme();
scheme.addEventListener('change', applyScheme);

const errors: Record<string, string> = {
    expired: 'Your sign-in expired. Connect Notion again.',
    access: 'Check your access in Notion or choose another database.',
    retry: 'Notion is busy. Please try again in a moment.',
    schema: 'A task field changed. Choose the database and checkbox again.',
    changed: 'The task changed in Notion. Refresh before trying again.',
    switched: 'The database changed in another tab. Reload this page.',
    incomplete: 'Notion returned an incomplete list. Choose a smaller database.',
    unavailable: 'This preview is offline. You can still try the sample.',
    failed: 'Notion could not finish connecting. Please try again.',
    cancelled: 'Connection cancelled.',
};
const describe = (e: unknown) => e instanceof Error && Object.hasOwn(errors, e.message)
    ? errors[e.message] : 'Could not reach Notion. Try again.';
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const choice = (value: unknown): value is Choice => record(value) && typeof value.id === 'string' && typeof value.name === 'string';
const binding = (value: unknown): value is Binding => record(value) && typeof value.field === 'string'
    && typeof value.label === 'string' && (value.database === null || typeof value.database === 'string') && choice(value);
const task = (value: unknown): value is Task => record(value) && typeof value.id === 'string' && typeof value.title === 'string'
    && typeof value.isComplete === 'boolean' && typeof value.receipt === 'string';

async function send(action: string, input: object = {}) {
    const response = await window.fetch('/api/notion/' + action, {
        method: 'POST', credentials: 'same-origin', mode: 'same-origin', redirect: 'error', cache: 'no-store',
        // WebKit sends Origin: null under the page's no-referrer policy.
        // Send only the origin to our API, never a page path or query.
        referrerPolicy: 'strict-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
    const data: unknown = await response.json();
    if (!record(data)) throw new Error();
    if (!response.ok) {
        if (response.status === 401) showSample();
        throw new Error(typeof data.error === 'string' ? data.error : 'failed');
    }
    return data;
}

let selected: Binding | null = null;
let rows: Task[] = [];
let hasMore = false;
let limit = 100;
let editing = 0;
let reading = false;
let generation = 0;
let stage: 'sample' | 'tasks' | 'setup' = 'sample';
const notionUrl = (id: string) => 'https://app.notion.com/p/' + id.replaceAll('-', '');

function screen(next: typeof stage) {
    generation++;
    stage = next;
    el('intro').hidden = next !== 'sample';
    el('setup').hidden = next !== 'setup';
    el('disconnect').hidden = next === 'sample';
    el('tools').hidden = next !== 'tasks';
    el('retry').hidden = true;
    panel.hidden = next === 'setup';
    doc.querySelector('nav')?.classList.toggle('connected', next !== 'sample');
    doc.querySelector<HTMLElement>('.garden-scene')!.hidden = next === 'setup';
    notice.textContent = '';
    el('task-error').textContent = '';
    if (next !== 'tasks') {
        database.removeAttribute('href');
        database.hidden = true;
    }
}

const view = taskView<Task>(
    row => {
        if (stage === 'sample') {
            row.isComplete = !row.isComplete;
            render();
        } else if (stage === 'tasks') {
            window.open(notionUrl(row.id), '_blank', 'noopener,noreferrer');
        }
    },
    async (row, done) => {
        if (stage === 'sample') {
            row.isComplete = done;
            render();
            return;
        }
        if (!selected || stage !== 'tasks') return;
        const current = selected;
        editing++;
        try {
            const result = await send('done', {
                source: current.id, field: current.field, id: row.id, receipt: row.receipt, done,
            });
            if (typeof result.receipt !== 'string') throw new Error();
            if (current !== selected || stage !== 'tasks') return;
            row.receipt = result.receipt;
            row.isComplete = done;
            render();
        } catch (error) {
            if (stage === 'tasks') throw new Error(describe(error));
            notice.textContent = describe(error);
        } finally {
            if (--editing === 0) void reload();
        }
    },
);

function render() {
    const demo = stage === 'sample';
    const tasks = demo ? example : rows;
    const message = demo ? 'Try checking off a task.' : !tasks.length ? 'Add a row in Notion to start growing.'
        : hasMore ? 'Showing the first ' + tasks.length + ' tasks.' : '';
    view.render({ tasks, source: demo ? 'Sample garden' : selected?.name ?? 'Tasks', message, hasMore: hasMore && limit < 999 });
}

function clearTasks() {
    rows = [];
    hasMore = false;
    limit = 100;
    view.render({ source: 'Tasks', tasks: [], message: '', hasMore: false });
}

function showSample() {
    selected = null;
    clearTasks();
    source.replaceChildren();
    field.replaceChildren();
    screen('sample');
    render();
}

async function reload() {
    if (!selected || stage !== 'tasks' || editing) return;
    if (reading) { generation++; return; }
    reading = refresh.disabled = true;
    const run = ++generation;
    try {
        const result = await send('tasks', { source: selected.id, field: selected.field, limit });
        if (run !== generation || editing) return;
        if (!Array.isArray(result.tasks) || !result.tasks.every(task) || typeof result.hasMore !== 'boolean') throw new Error();
        rows = result.tasks;
        hasMore = result.hasMore;
        render();
        notice.textContent = '';
    } catch (error) {
        if (run !== generation && !(error instanceof Error && error.message === 'expired')) return;
        if (error instanceof Error && ['access', 'switched', 'schema'].includes(error.message)) clearTasks();
        notice.textContent = describe(error);
    } finally {
        reading = refresh.disabled = false;
        if (run !== generation && !editing) void reload();
    }
}

async function showGarden(next: Binding) {
    selected = next;
    clearTasks();
    screen('tasks');
    database.hidden = !next.database;
    if (next.database) database.href = notionUrl(next.database);
    view.status.textContent = 'Loading tasks…';
    await reload();
}

function option(select: HTMLSelectElement, value: string, name: string) {
    select.createEl('option', { value, text: name });
}

async function loadFields() {
    const run = ++generation;
    const help = el('field-help');
    openButton.disabled = field.disabled = true;
    field.replaceChildren();
    help.textContent = '';
    notice.textContent = '';
    if (!source.value) return;
    help.textContent = 'Loading checkboxes…';
    try {
        const data = await send('fields', { source: source.value });
        if (run !== generation) return;
        if (!Array.isArray(data.fields) || !data.fields.every(choice)) throw new Error();
        if (!data.fields.length) {
            help.textContent = 'Add a checkbox property in Notion, then refresh databases.';
            return;
        }
        if (data.fields.length > 1) option(field, '', 'Select a checkbox');
        for (const item of data.fields) option(field, item.id, item.name);
        if (source.value === selected?.id && data.fields.some(c => c.id === selected?.field)) field.value = selected.field;
        field.disabled = false;
        openButton.disabled = !field.value;
        help.textContent = 'Checking a task here updates this checkbox in Notion.';
    } catch (error) {
        help.textContent = '';
        notice.textContent = describe(error);
    }
}

let cursor: string | undefined;
async function setup(more = false) {
    if (!more) {
        clearTasks();
        screen('setup');
        cursor = undefined;
        field.replaceChildren();
        source.replaceChildren();
        openButton.disabled = field.disabled = true;
        el('cancel').hidden = !selected;
        el('field-help').textContent = '';
    }
    const run = ++generation;
    source.disabled = true;
    el('more-sources').hidden = true;
    notice.textContent = 'Finding shared databases…';
    try {
        const data = await send('sources', { cursor });
        if (run !== generation) return;
        if (!Array.isArray(data.sources) || !data.sources.every(choice)) throw new Error();
        cursor = typeof data.cursor === 'string' ? data.cursor : undefined;
        if (!more) option(source, '', 'Select a database');
        for (const item of data.sources) option(source, item.id, item.name);
        el('more-sources').hidden = !cursor;
        notice.textContent = source.options.length === 1 ? 'No databases found. Share a database in Notion, then refresh.' : '';
        if (!more && selected && data.sources.some(s => s.id === selected?.id)) source.value = selected.id;
        else if (!more && data.sources.length === 1 && !cursor) source.selectedIndex = 1;
        if (!more && source.value) await loadFields();
    } catch (error) {
        notice.textContent = describe(error);
    } finally {
        source.disabled = source.options.length < 2;
    }
}

el<HTMLFormElement>('choose').onsubmit = async event => {
    event.preventDefault();
    if (!source.value || !field.value || openButton.disabled) return;
    openButton.disabled = source.disabled = field.disabled = true;
    try {
        const data = await send('select', { source: source.value, field: field.value });
        if (!binding(data.binding)) throw new Error();
        await showGarden(data.binding);
    } catch (error) {
        notice.textContent = describe(error);
    } finally {
        openButton.disabled = source.disabled = field.disabled = false;
    }
};
source.onchange = () => void loadFields();
field.onchange = () => { openButton.disabled = !field.value; };
el('reload').onclick = () => void setup();
el('change').onclick = () => void setup();
el('more-sources').onclick = () => void setup(true);
el('cancel').onclick = () => { if (selected) void showGarden(selected); };
refresh.onclick = () => void reload();
view.more.onclick = () => { limit = Math.min(999, limit + 100); void reload(); };
el('help').onclick = () => el<HTMLDialogElement>('instructions').showModal();
el('disconnect').onclick = () => { confirmation.returnValue = ''; confirmation.showModal(); };
confirmation.onclose = async () => {
    if (confirmation.returnValue !== 'disconnect') return;
    try {
        await send('disconnect');
        showSample();
        notice.textContent = 'Notion disconnected.';
    } catch {
        notice.textContent = 'Could not disconnect. Try again or remove cells.garden from Notion’s connection settings.';
    }
};

async function start() {
    const outcome = new URL(window.location.href).searchParams.get('result');
    if (outcome) window.history.replaceState(null, '', '/notion/');
    try {
        const state = await send('session');
        if (state.connected === false) showSample();
        else if (binding(state.binding)) await showGarden(state.binding);
        else await setup();
        if (outcome && Object.hasOwn(errors, outcome)) notice.textContent = errors[outcome];
    } catch (error) {
        showSample();
        notice.textContent = describe(error);
        el('retry').hidden = false;
        el('connect').hidden = true;
    } finally {
        el('root').setAttribute('aria-busy', 'false');
    }
}
el('retry').onclick = () => window.location.reload();
window.addEventListener('focus', () => void reload());
doc.addEventListener('visibilitychange', () => { if (!doc.hidden) void reload(); });
window.setInterval(() => { if (!doc.hidden && !reading) void reload(); }, 30_000);
void start();
