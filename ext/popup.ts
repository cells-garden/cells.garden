/**
 * The toolbar popup: one plant at a time, a square cutout of the same garden
 * the other pages show. Left and right cycle through the plants; the garden
 * itself is the same GardenView, aimed by focusProject(). A compact, collapsible
 * copy of the current plant's kanban card sits below the scene.
 */
import { currentDocument } from '../src/core/host-document';
import { local } from '../src/core/local';
import { setIcon } from '../src/core/icons';
import type { ProjectData } from '../src/core/model';
import { LOCAL_KEY } from '../src/core/store';
import { isHidden } from '../src/core/tags';
import { taskCapture } from './capture';
import { desktop, inExtension, notice, ready } from './main';

/** Which plant the popup showed last. Per device, like the camera. */
const INDEX_KEY = 'cells.garden/popup/index';
const KANBAN_KEY = 'cells.garden/popup/kanban-open';

function readIndex(): number {
    const n = Number(local.get(INDEX_KEY));
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function readKanbanOpen(): boolean {
    return local.get(KANBAN_KEY) === '1';
}

void ready.then((app) => {
    const doc = currentDocument();
    const scene = doc.querySelector<HTMLElement>('#app')!;
    const footer = doc.body.createDiv('popup-footer');
    const capture = taskCapture(footer, app, notice);
    const row = scene.createDiv('popup-row');
    const prev = row.createEl('button', { cls: 'popup-arrow', text: '‹', attr: { 'aria-label': 'Previous plant', title: 'Previous plant' } });
    const label = row.createDiv('popup-label');
    label.setAttribute('aria-live', 'polite');
    const next = row.createEl('button', { cls: 'popup-arrow', text: '›', attr: { 'aria-label': 'Next plant', title: 'Next plant' } });

    const kanban = footer.createEl('details', { cls: 'popup-kanban' });
    const kanbanSummary = kanban.createEl('summary', { cls: 'popup-kanban-summary' });
    kanbanSummary.createSpan({ text: 'Kanban' });
    kanbanSummary.createSpan({ cls: 'popup-kanban-chevron', text: '›' });
    const kanbanBody = kanban.createDiv('popup-kanban-body');

    const actions = scene.createDiv('popup-actions');
    const openPanel = actions.createEl('button', { cls: 'popup-action', attr: { 'aria-label': 'Open side panel', title: 'Open side panel' } });
    const openGarden = actions.createEl('button', { cls: 'popup-action', attr: { 'aria-label': 'Open garden in new tab', title: 'Open garden in new tab' } });
    const svg = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
    setIcon(openPanel, `<svg ${svg}><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></svg>`);
    setIcon(openGarden, `<svg ${svg}><path d="M14 3h7v7M21 3l-11 11M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5"/></svg>`);

    const selectionKey = () => 'cells.garden/popup/plant/' + app.store.key;
    let selected: string | null = null;
    let garden = '';

    const syncKanbanOpenClass = () => {
        doc.documentElement.classList.toggle('popup-kanban-open', kanban.open);
        kanbanSummary.setAttribute('aria-label', kanban.open ? 'Hide Kanban' : 'Show Kanban');
        local.set(KANBAN_KEY, kanban.open ? '1' : '0');
    };

    const renderKanban = (project?: ProjectData) => {
        kanbanBody.empty();
        if (!project) {
            kanbanBody.createDiv({ cls: 'popup-kanban-empty', text: 'No plant selected' });
            return;
        }
        app.view?.createProjectColumn(kanbanBody, project);
    };

    const show = (step = 0) => {
        const plants = app.gardenData.filter(p => !isHidden(p, app.hiddenTags, app.soloTag));
        const count = plants.length;
        if (garden !== app.store.key) {
            garden = app.store.key;
            selected = local.get(selectionKey());
        }
        if (count === 0) {
            label.setText('No plants yet');
            row.setAttribute('aria-label', 'No plants yet');
            prev.disabled = next.disabled = true;
            capture();
            renderKanban();
            return;
        }

        // A plant can move between two renders. Keep its identity rather than its old slot.
        const previous = selected ? plants.findIndex(p => p.id === selected)
            : garden === LOCAL_KEY ? readIndex() : 0;
        const index = (Math.max(0, previous) + step + count) % count;
        prev.disabled = next.disabled = count < 2;

        const project = plants[index];
        selected = project.id;
        local.set(selectionKey(), selected);
        if (garden === LOCAL_KEY) local.set(INDEX_KEY, String(index));
        label.setText(project.seed || project.name || 'Untitled plant');
        row.setAttribute('aria-label', `Plant ${index + 1} of ${count}`);
        capture(project);
        renderKanban(project);

        app.view?.focusProject(app.gardenData.indexOf(project));
        // The first aim jumps; every later one glides (ext.css keys the transition on this class).
        if (!doc.documentElement.classList.contains('popup-aimed')) {
            void doc.body.offsetWidth;
            doc.documentElement.classList.add('popup-aimed');
        }
    };

    kanban.open = readKanbanOpen();
    syncKanbanOpenClass();
    kanbanSummary.addEventListener('click', (e) => {
        e.preventDefault();
        kanban.open = !kanban.open;
        // Persist in the click itself: a toolbar popup can close immediately.
        syncKanbanOpenClass();
    });
    kanban.addEventListener('toggle', syncKanbanOpenClass);

    prev.onclick = () => show(-1);
    next.onclick = () => show(1);
    doc.addEventListener('keydown', (e) => {
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        if (e.target instanceof (doc.defaultView ?? window).Element && e.target.closest('input, textarea, select, [contenteditable="true"], .modal, .garden-context-menu')) return;
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        show(e.key === 'ArrowLeft' ? -1 : 1);
    });

    if (inExtension) {
        // Resolve the window before the click, so sidePanel.open keeps the user gesture.
        openPanel.disabled = true;
        void chrome.windows.getCurrent().then(({ id }) => {
            if (id === undefined || !chrome.sidePanel?.open) return;
            openPanel.disabled = false;
            openPanel.onclick = () => {
                void chrome.sidePanel.open({ windowId: id }).then(() => window.close())
                    .catch(() => notice('Could not open the side panel. Try again.'));
            };
        }).catch(() => notice('The side panel is unavailable.'));
        openGarden.onclick = () => {
            void chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html') }).then(() => window.close())
                .catch(() => notice('Could not open a new tab. Try again.'));
        };
    } else if (desktop) {
        const host = desktop;
        doc.documentElement.classList.add('desktop-popup');
        openPanel.remove();
        openGarden.title = 'Open full garden';
        openGarden.setAttribute('aria-label', openGarden.title);
        openGarden.onclick = () => host.openGarden();
        const resize = new ResizeObserver(() => host.resize(doc.body.offsetHeight));
        resize.observe(doc.body);
        // The taskbar can reopen the same window with a layer menu or a
        // board button still focused. Make the saved draft ready for typing.
        host.onCapture(() => {
            if (doc.querySelector('.modal, .garden-context-menu')) return;
            footer.querySelector<HTMLInputElement>('.popup-capture input')?.focus({ preventScroll: true });
        });
        window.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !event.defaultPrevented && !doc.querySelector('.modal, .garden-context-menu')) {
                host.dismiss();
            }
        });
    } else {
        // Opened from disk while debugging: no chrome.* APIs.
        actions.remove();
    }

    // The view re-renders on every data change (a new plant, a sync). Aim and
    // rebuild the compact card again each time.
    if (app.view) app.view.onRendered = () => show();
    // First aim: after the view's own centring, which runs in a double rAF.
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => show()));
});
