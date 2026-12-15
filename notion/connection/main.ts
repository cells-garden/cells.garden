import { currentDocument } from '../../src/core/host-document';
import { gardenView } from '../block/blocks/garden/src/view';
import type { GardenPage } from '../block/blocks/garden/src/scene';
import sample from '../fixtures/worker_garden.json';
import './main.css';

type Choice = { id: string; name: string };
type Binding = Choice & { database: string | null };
const doc = currentDocument();
const el = <T extends HTMLElement = HTMLElement>(id: string) => doc.getElementById(id) as T;
const source = el<HTMLSelectElement>('source');
const notice = el('notice'), menu = doc.querySelector<HTMLDetailsElement>('.garden-options')!;
const openButton = el<HTMLButtonElement>('open'), refresh = el<HTMLButtonElement>('refresh');
const database = el<HTMLAnchorElement>('notion');
const confirmation = el<HTMLDialogElement>('confirm');
// Sample sprites have no destination. Only real pages get a link and a tooltip.
const example: GardenPage[] = sample.rows.map(row => ({ id: row.id, title: '' }));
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
    schema: 'The database changed. Choose your garden again.',
    switched: 'The database changed in another tab. Reload this page.',
    incomplete: 'Notion returned an incomplete list. Choose a smaller database.',
    placement: 'Could not load the saved garden layout. Retrying shortly.',
    unavailable: 'This preview is offline. You can still try the sample.',
    failed: 'Notion could not finish connecting. Please try again.',
    cancelled: 'Connection cancelled.',
};
const describe = (e: unknown) => e instanceof Error && Object.hasOwn(errors, e.message)
    ? errors[e.message] : 'Could not reach Notion. Try again.';
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isPage = (value: unknown): value is GardenPage => record(value) && typeof value.id === 'string' && typeof value.title === 'string'
    && typeof value.slot === 'number' && Number.isSafeInteger(value.slot) && value.slot >= 0;
const choice = (value: unknown): value is Choice => record(value) && typeof value.id === 'string' && typeof value.name === 'string';
const binding = (value: unknown): value is Binding => record(value)
    && (value.database === null || typeof value.database === 'string') && choice(value);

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
let rows: GardenPage[] = [];
let hasMore = false;
let limit = 100;
let reading = false;
let generation = 0;
let stage: 'sample' | 'garden' | 'setup' = 'sample';
const notionUrl = (id: string) => 'https://app.notion.com/p/' + id.replaceAll('-', '');

function screen(next: typeof stage) {
    generation++;
    stage = next;
    menu.open = false;
    el('root').classList.toggle('in-sample', next === 'sample');
    el('connect').hidden = next !== 'sample';
    el('setup').hidden = next !== 'setup';
    el('disconnect').hidden = next === 'sample';
    el('change').hidden = refresh.hidden = next !== 'garden';
    el('retry').hidden = true;
    notice.textContent = '';
    el('garden-error').textContent = '';
    if (next !== 'garden') {
        database.removeAttribute('href');
        database.hidden = true;
    }
}

const view = gardenView<GardenPage>(row => {
    if (stage === 'garden') window.open(notionUrl(row.id), '_blank', 'noopener,noreferrer');
});

function render() {
    const demo = stage === 'sample';
    const pages = demo ? example : rows;
    const message = !pages.length ? 'Add a page in Notion to start growing.' : '';
    view.render({
        pages, source: demo ? 'Sample garden' : selected?.name ?? 'Garden',
        databaseId: selected?.database ?? selected?.id, message, hasMore: hasMore && limit < 999,
    });
}

function clearPages() {
    rows = [];
    hasMore = false;
    limit = 100;
    view.render({ source: 'cells.garden', pages: [], message: '', hasMore: false });
}

function showSample() {
    selected = null;
    clearPages();
    source.replaceChildren();
    screen('sample');
    render();
}

async function reload() {
    if (!selected || stage !== 'garden') return;
    if (reading) { generation++; return; }
    reading = refresh.disabled = true;
    const run = ++generation;
    try {
        const result = await send('pages', { source: selected.id, limit });
        if (run !== generation) return;
        if (!Array.isArray(result.pages) || !result.pages.every(isPage) || typeof result.hasMore !== 'boolean'
            || new Set(result.pages.map(p => p.slot)).size !== result.pages.length) throw new Error();
        rows = result.pages;
        hasMore = result.hasMore;
        render();
        notice.textContent = '';
    } catch (error) {
        if (run !== generation && !(error instanceof Error && error.message === 'expired')) return;
        if (error instanceof Error && ['access', 'switched', 'schema'].includes(error.message)) clearPages();
        view.status.textContent = '';
        notice.textContent = describe(error);
    } finally {
        reading = refresh.disabled = false;
        if (run !== generation) void reload();
    }
}

async function showGarden(next: Binding) {
    selected = next;
    clearPages();
    screen('garden');
    database.hidden = !next.database;
    if (next.database) database.href = notionUrl(next.database);
    view.status.textContent = 'Opening garden…';
    await reload();
}

function option(select: HTMLSelectElement, value: string, name: string) {
    select.createEl('option', { value, text: name });
}

let cursor: string | undefined;
async function setup(more = false) {
    if (!more) {
        clearPages();
        screen('setup');
        cursor = undefined;
        source.replaceChildren();
        openButton.disabled = true;
        el('cancel').hidden = !selected;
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
        openButton.disabled = !source.value;
    } catch (error) {
        notice.textContent = describe(error);
    } finally {
        source.disabled = source.options.length < 2;
    }
}

el<HTMLFormElement>('choose').onsubmit = async event => {
    event.preventDefault();
    if (!source.value || openButton.disabled) return;
    openButton.disabled = source.disabled = true;
    try {
        const data = await send('select', { source: source.value });
        if (!binding(data.binding)) throw new Error();
        await showGarden(data.binding);
    } catch (error) {
        notice.textContent = describe(error);
    } finally {
        openButton.disabled = source.disabled = false;
    }
};
source.onchange = () => { openButton.disabled = !source.value; };
el('reload').onclick = () => void setup();
el('change').onclick = () => void setup();
el('more-sources').onclick = () => void setup(true);
el('cancel').onclick = () => { if (selected) void showGarden(selected); };
refresh.onclick = () => void reload();
view.more.onclick = () => { limit = Math.min(999, limit + 100); void reload(); };
doc.addEventListener('pointerdown', event => {
    if (menu.open && !event.composedPath().includes(menu)) menu.open = false;
});
menu.querySelector('nav')?.addEventListener('click', () => { menu.open = false; });
menu.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
        menu.open = false;
        menu.querySelector('summary')?.focus();
    }
});
el('help').onclick = () => el<HTMLDialogElement>('instructions').showModal();
el('disconnect').onclick = () => { confirmation.returnValue = ''; confirmation.showModal(); };
confirmation.onclose = async () => {
    if (confirmation.returnValue !== 'disconnect') return;
    try {
        await send('disconnect');
        showSample();
        el('connect').focus({ preventScroll: true });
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
