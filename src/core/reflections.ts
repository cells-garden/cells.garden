import type { GardenApp } from './app';
import { keptLine } from './pip';
import { EXTRAS } from './extras';
import { openHarvest, openLogbook, openNotes, pressFlower } from './logbook';
import type { MenuItem } from './menu';
import type { LayerItem, LayerName, ProjectData } from './model';
import { PrivateModal, privateReady } from './private-garden';
import { lastWatered, openIdea, openProjectTools, ringYears, saveSeed, sourceId } from './project-tools';
import { hasTag, tagsOf } from './tags';
import { isComposing } from './ui';
import './reflections.css';

export { openLogbook };

/** Shortcuts belong to the front dialog. Leave text composition, menus and
 * nested dialogs alone, including when a previous screen still has focus. */
export function reflectionKey(event: KeyboardEvent, container: HTMLElement) {
    if (event.defaultPrevented || isComposing(event) || event.altKey) return false;
    const doc = container.ownerDocument;
    const dialogs = doc.querySelectorAll('.modal-container, dialog[open]');
    if (dialogs[dialogs.length - 1] !== container || doc.querySelector('.garden-context-menu, .garden-notifications-panel')) return false;
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.closest('details, [role="menu"], [contenteditable="true"]')) return false;
    if (event.repeat) {
        // Holding Enter on the primary button must not advance several steps.
        if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey || target.closest('button')))) {
            event.preventDefault();
        }
        return false;
    }
    return true;
}

const frames = import.meta.glob<string>('../assets/reflections/review-*.png', { eager: true, import: 'default' });
const nameOf = (p: ProjectData) => p.seed || p.name;
const dateOf = (value: string) => new Date(value).toLocaleDateString('en-GB', { dateStyle: 'medium' });

/** Play the native landing sequence once, stopping if the host closes. */
export function landPip(img: HTMLImageElement) {
    const urls = Object.keys(frames).sort().map(key => frames[key]);
    let timer: number | undefined;
    const step = (i: number) => {
        img.src = urls[i];
        if (i + 1 < urls.length) timer = window.setTimeout(() => step(i + 1), 150);
    };
    step(window.matchMedia('(prefers-reduced-motion: reduce)').matches ? urls.length - 1 : 0);
    return () => window.clearTimeout(timer);
}

export function reflectionMenu(app: GardenApp): MenuItem[] {
    if (!EXTRAS) return [];
    return [
        {
            label: 'Logbook', onClick: () => openLogbook(app),
            actionsLabel: 'More logbook options',
            actions: [
                { label: 'Private notes', onClick: () => openNotes(app) },
                { label: 'Project archive', onClick: () => openArchive(app) },
                { label: 'Seeds and drafts', onClick: () => openIdea(app) },
            ],
        },
    ];
}

export function projectMenu(app: GardenApp, project: ProjectData): MenuItem[] {
    if (!EXTRAS || !privateReady(app)) return [];
    return [{
        label: 'Project tools', onClick: () => openProjectTools(app, project),
        actionsLabel: 'More project options',
        actions: [
            { label: 'Private notes', onClick: () => openNotes(app, project) },
            { label: 'Press flower', onClick: () => pressFlower(app, project) },
            { label: 'Project history', sub: app.isResting(project) ? 'Resting' : undefined,
                onClick: () => openProjectHistory(app, project) },
        ],
    }];
}

export function ideaMenu(app: GardenApp, project: ProjectData, item: LayerItem, layer: LayerName): MenuItem[] {
    if (!EXTRAS || !privateReady(app)) return [];
    return [
        ...(layer === 'flowers' ? [
            { label: app.pressedPage(project.id, item.id) ? 'View pressed flower' : 'Press flower',
                onClick: () => pressFlower(app, project, item) },
            { label: 'Harvest basket', onClick: () => openHarvest(app, project, item) },
        ] : []),
        {
            label: 'Project tools', onClick: () => openProjectTools(app, project, item),
            actionsLabel: 'More project options',
            actions: [{ label: 'Save seeds', onClick: () => saveSeed(app, project, item) }],
        },
    ];
}

export function openProjectHistory(app: GardenApp, project: ProjectData) {
    if (!EXTRAS || !privateReady(app)) return;
    const dialog = new ProjectHistory(app);
    dialog.open();
    dialog.history(project.id);
}

export function openArchive(app: GardenApp) {
    if (!EXTRAS || !privateReady(app)) return;
    const dialog = new ProjectHistory(app);
    dialog.open();
    dialog.archive();
}

export function restoreProject(app: GardenApp, project: ProjectData) {
    return app.decide(project, 'active');
}

function action(parent: HTMLElement, text: string, run: () => void, primary = false) {
    const btn = parent.createEl('button', { type: 'button', text, cls: primary ? 'mod-cta' : '' });
    btn.onclick = run;
    return btn;
}

function section(parent: HTMLElement, title: string, value: string) {
    const block = parent.createDiv('review-section');
    block.createEl('h3', { text: title });
    block.createEl('p', { text: value });
}

function related(app: GardenApp, p: ProjectData) {
    const origin = sourceId(app, p);
    const tags = tagsOf(p);
    return app.gardenData.filter(other => other !== p && (other.id === origin || sourceId(app, other) === p.id
        || tags.some(tag => hasTag(other, tag))));
}

class ProjectHistory extends PrivateModal {
    private status!: HTMLElement;

    constructor(private readonly app: GardenApp) {
        super(app);
        this.modalEl.addClass('garden-history');
    }

    private head(title: string, subtitle: string) {
        const el = this.contentEl;
        el.empty();
        this.modalEl.setAttribute('aria-label', title);
        this.modalEl.scrollTop = 0;
        el.scrollTop = 0;
        const label = el.createDiv('review-head');
        if (subtitle) label.createSpan({ text: subtitle });
        label.createEl('h2', { text: title, attr: { tabindex: '-1' } }).focus({ preventScroll: true });
        this.status = el.createDiv({ cls: 'review-error', attr: { role: 'alert' } });
        return el;
    }

    private saved(success: boolean) {
        if (!success) this.status.setText('Could not save this decision. Check that the project is still here and this browser has storage space.');
        return success;
    }

    private recall(el: HTMLElement, p: ProjectData) {
        const kept = keptLine(this.app, p);
        const reason = p.roots.map(r => r.content).filter(Boolean).join('\n') || p.description;
        if (kept) section(el, 'Kept close', kept);
        if (reason) section(el, 'Why I started', reason);
        const note = this.app.decision(p)?.note;
        if (note) section(el, 'When I return', note);
    }

    archive() {
        const app = this.app;
        const el = this.head('Project archive', 'Private to this device');
        const list = el.createDiv('review-list');
        for (const status of ['compost', 'rest'] as const) {
            const group = app.gardenData.filter(p => app.decision(p)?.status === status);
            if (!group.length) continue;
            list.createEl('h3', { text: status === 'rest' ? 'Resting' : 'Composted' });
            for (const p of group) {
                const b = action(list, nameOf(p), () => this.history(p.id));
                b.createSpan({ text: dateOf(app.decision(p)!.date) });
            }
        }
        if (!list.childElementCount) el.createEl('p', { text: 'No resting or composted projects.' });
        const row = el.createDiv('review-actions');
        action(row, 'Logbook', () => openLogbook(app));
    }

    history(id: string) {
        const app = this.app;
        const p = app.gardenData.find(project => project.id === id);
        if (!p) return this.archive();
        const archived = app.isArchived(p);
        const resting = app.isResting(p);
        const el = this.head(nameOf(p), archived ? 'Project archive' : resting ? 'Resting' : 'Project history');
        this.recall(el, p);
        const row = el.createDiv('review-actions');
        if (archived || resting) action(row, archived ? 'Restore project' : 'Resume project', () => {
            if (this.saved(restoreProject(app, p))) this.history(id);
        }, true);
        action(row, 'Press flower', () => pressFlower(app, p));
        const more = el.createEl('details');
        more.createEl('summary', { text: 'More options' });
        const tools = more.createDiv('review-list');
        if (!archived) {
            if (!resting) action(tools, 'Rest project', () => {
                if (this.saved(app.decide(p, 'rest'))) this.history(id);
            });
            action(tools, 'Archive project', () => {
                if (this.saved(app.decide(p, 'compost', app.decision(p)?.note))) this.history(id);
            });
        }
        action(tools, 'Private notes', () => openNotes(app, p));
        action(tools, 'Logbook', () => openLogbook(app, p));
        action(tools, 'Harvest basket', () => openHarvest(app, p));
        action(tools, 'Project tools', () => { this.close(); openProjectTools(app, p); });
        action(tools, 'Project archive', () => this.archive());
        const water = lastWatered(app, p);
        if (water) section(more, 'Last watered', dateOf(water));
        const years = ringYears(app, p);
        if (years.length) section(more, 'Annual rings', years.join(' · '));
        const list = (label: string, count: number) => {
            const details = el.createEl('details');
            details.createEl('summary', { text: label + ' · ' + count });
            return details.createDiv('review-list');
        };
        for (const [label, items] of [['Results', p.flowers], ['Completed tasks', p.stem], ['Ideas and tasks', p.minerals],
            ['Roots', p.roots], ['Set aside', p.setAside ?? []]] as const) {
            if (!items.length) continue;
            const group = list(label, items.length);
            for (const item of items) {
                const entry = action(group, item.content, () => saveSeed(app, p, item));
                entry.title = 'Save seeds';
                if (item.note) entry.createSpan({ text: item.note });
            }
        }
        const links = related(app, p);
        if (links.length) {
            const group = list('Related projects', links.length);
            for (const other of links) action(group, nameOf(other), () => this.history(other.id))
                .createSpan({ text: app.isArchived(other) ? 'Archived' : 'Active' });
        }
    }
}
