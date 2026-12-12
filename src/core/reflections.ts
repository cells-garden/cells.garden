import type { GardenApp } from './app';
import { keptLine, openPip } from './pip';
import { EXTRAS } from './extras';
import { openHarvest, openLogbook, pressFlower } from './logbook';
import type { MenuItem } from './menu';
import type { LayerItem, LayerName, ProjectData } from './model';
import { PrivateModal, privateReady } from './private-garden';
import { lastWatered, openIdea, openProjectTools, ringYears, saveSeed, sourceId } from './project-tools';
import { hasTag, tagsOf } from './tags';
import './reflections.css';
import focusUrl from '../assets/reflections/focus.png';
import compostUrl from '../assets/reflections/compost.png';

export { openLogbook };

const frames = import.meta.glob<string>('../assets/reflections/review-*.png', { eager: true, import: 'default' });
const nameOf = (p: ProjectData) => p.seed || p.name;
const dateOf = (value: string) => new Date(value).toLocaleDateString('en-GB', { dateStyle: 'medium' });

export function reflectionMenu(app: GardenApp): MenuItem[] {
    if (!EXTRAS) return [];
    return [
        ...(app.focusId ? [{ label: 'Exit Focus', onClick: () => app.setFocus() }] : []),
        { label: 'Pip', sub: 'Private journal', onClick: () => openPip(app) },
        { label: 'Review', sub: 'With Pip', onClick: () => openReview(app) },
        { label: 'Logbook', sub: 'Pressed flowers', onClick: () => openLogbook(app) },
        { label: 'Project archive', onClick: () => openArchive(app) },
        { label: 'Seeds and drafts', onClick: () => openIdea(app) },
    ];
}

export function projectMenu(app: GardenApp, project: ProjectData): MenuItem[] {
    if (!EXTRAS || !privateReady(app)) return [];
    return [
        { label: 'Project tools', sub: 'Water, Weed, Prune', onClick: () => openProjectTools(app, project) },
        { label: 'Review with Pip', onClick: () => openReview(app, project) },
        { label: 'Private journal', onClick: () => openPip(app, project) },
        { label: 'Press flower', onClick: () => pressFlower(app, project) },
        { label: 'Project history', sub: app.isResting(project) ? 'Resting' : undefined,
            onClick: () => openProjectHistory(app, project) },
    ];
}

export function ideaMenu(app: GardenApp, project: ProjectData, item: LayerItem, layer: LayerName): MenuItem[] {
    if (!EXTRAS || !privateReady(app)) return [];
    return [
        ...(layer === 'flowers' ? [
            { label: 'Harvest basket', onClick: () => openHarvest(app, project, item) },
            { label: 'Press flower', onClick: () => pressFlower(app, project, item) },
        ] : []),
        { label: 'Save seeds', onClick: () => saveSeed(app, project, item) },
        { label: 'Project tools', onClick: () => openProjectTools(app, project, item) },
    ];
}

export function openReview(app: GardenApp, project?: ProjectData) {
    if (!EXTRAS || !privateReady(app)) return;
    const queue = app.gardenData.filter(p => !app.isArchived(p) && p.id !== project?.id);
    if (project && !app.isArchived(project)) queue.unshift(project);
    const dialog = new Review(app);
    dialog.open();
    dialog.next(queue.map(p => p.id));
}

export function openProjectHistory(app: GardenApp, project: ProjectData) {
    if (!EXTRAS || !privateReady(app)) return;
    const dialog = new Review(app);
    dialog.open();
    dialog.history(project.id);
}

export function openArchive(app: GardenApp) {
    if (!EXTRAS || !privateReady(app)) return;
    const dialog = new Review(app);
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

class Review extends PrivateModal {
    private timer?: number;
    private count = 0;
    private status!: HTMLElement;

    constructor(private readonly app: GardenApp) {
        super(app);
        this.modalEl.addClass('garden-review');
    }

    close() {
        window.clearTimeout(this.timer);
        super.close();
    }

    private head(title: string, subtitle: string, animate = false) {
        window.clearTimeout(this.timer);
        const el = this.contentEl;
        el.empty();
        this.modalEl.setAttribute('aria-label', title);
        this.modalEl.scrollTop = 0;
        const top = el.createDiv('review-head');
        if (animate) {
            const urls = Object.keys(frames).sort().map(key => frames[key]);
            const img = top.createEl('img', { attr: { alt: '' } });
            const step = (i: number) => {
                img.src = urls[i];
                if (i + 1 < urls.length) this.timer = window.setTimeout(() => step(i + 1), 150);
            };
            step(window.matchMedia('(prefers-reduced-motion: reduce)').matches ? urls.length - 1 : 0);
        }
        const label = top.createDiv();
        label.createSpan({ text: subtitle });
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

    next(queue: string[]) {
        const app = this.app;
        if (!this.count) this.count = queue.length;
        const remaining = queue.filter(id => app.gardenData.some(p => p.id === id && !app.isArchived(p)));
        const p = app.gardenData.find(p => p.id === remaining[0]);
        if (!p) {
            const el = this.head(this.count ? 'Review complete' : 'No active projects', 'Review with Pip', true);
            el.createEl('p', { text: this.count ? 'You’ve reached the end of your projects.' : 'Plant a seed or restore a project from your archive.' });
            const row = el.createDiv('review-actions');
            action(row, 'Project archive', () => this.archive());
            action(row, 'Back to garden', () => this.close(), true);
            return;
        }
        const next = () => this.next(remaining.slice(1));
        const el = this.head(nameOf(p), 'Review with Pip · ' + (this.count - remaining.length + 1) + ' of ' + this.count, true);
        this.recall(el, p);
        const water = lastWatered(app, p);
        el.createEl('p', { text: [app.isResting(p) ? 'Resting' : '', p.minerals.length + ' to do', p.stem.length + ' finished',
            water ? 'Watered ' + dateOf(water) : ''].filter(Boolean).join(' · ') });
        el.createEl('h3', { text: 'Do you still want to work on this?' });
        const choices = el.createDiv('review-choices');
        const choose = (title: string, detail: string, run: () => void) => {
            const choice = action(choices, title, run);
            if (title === 'Keep' || title === 'Compost') choice.createEl('img', { attr: { src: title === 'Keep' ? focusUrl : compostUrl, alt: '' } });
            choice.createSpan({ text: detail });
        };
        choose('Keep', 'Pick a task for Focus', () => {
            const page = this.head(nameOf(p), 'Keep · Focus', true);
            page.createEl('p', { text: 'Only this project will be visible. Pip stays home while you focus.' });
            const tasks = page.createDiv('review-list');
            const focus = (item?: LayerItem) => {
                const live = app.gardenData.find(project => project.id === p.id);
                if (!live || (item && !live.minerals.some(m => m.id === item.id))) return this.next(remaining);
                if (!this.saved(restoreProject(app, live))) return;
                this.close();
                app.setFocus(live, item);
            };
            for (const task of p.minerals) action(tasks, task.content, () => focus(task));
            const row = page.createDiv('review-actions');
            action(row, 'Back', () => this.next(remaining));
            action(row, 'Focus on project', () => focus(), !p.minerals.length);
        });
        choose('Rest', 'Leave a note for later', () => {
            const page = this.head(nameOf(p), 'Rest');
            page.createEl('p', { text: 'The plant stays in your garden. Your return note is private to this device.' });
            const note = page.createEl('textarea', { attr: { placeholder: 'Where would you start again?', 'aria-label': 'Return note', rows: '4' } });
            note.value = app.decision(p)?.note ?? '';
            note.focus();
            const row = page.createDiv('review-actions');
            action(row, 'Back', () => this.next(remaining));
            action(row, 'Rest project', () => { if (this.saved(app.decide(p, 'rest', note.value.trim()))) next(); }, true);
        });
        choose('Compost', 'Move to your archive', () => {
            const page = this.head(nameOf(p), 'Compost');
            page.createEl('p', { text: 'Hide this plant on this device. Its tasks and notes stay intact. You can restore it or press a flower later. Other people’s gardens won’t change.' });
            const row = page.createDiv('review-actions');
            action(row, 'Back', () => this.next(remaining));
            action(row, 'Press flower', () => pressFlower(app, p));
            action(row, 'Archive project', () => { if (this.saved(app.decide(p, 'compost'))) next(); }, true);
        });
        choose('Skip', 'Decide later', next);
        const links = el.createDiv('review-actions');
        action(links, 'Private journal', () => openPip(app, p));
        action(links, 'Press flower', () => pressFlower(app, p));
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
        if (!list.childElementCount) el.createEl('p', { text: 'Projects you rest or compost during a review will appear here.' });
        const row = el.createDiv('review-actions');
        action(row, 'Logbook', () => openLogbook(app));
        action(row, 'Review with Pip', () => { this.close(); openReview(app); });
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
        action(row, 'Private journal', () => openPip(app, p));
        action(row, 'Press flower', () => pressFlower(app, p));
        action(row, 'Logbook', () => openLogbook(app, p));
        action(row, 'Harvest basket', () => openHarvest(app, p));
        action(row, 'Project tools', () => { this.close(); openProjectTools(app, p); });
        const years = ringYears(app, p);
        if (years.length) section(el, 'Annual rings', years.join(' · '));
        for (const [label, items] of [['Results', p.flowers], ['Completed tasks', p.stem], ['Ideas and tasks', p.minerals],
            ['Roots', p.roots], ['Set aside', p.setAside ?? []]] as const) {
            if (!items.length) continue;
            const group = el.createDiv('review-list');
            group.createEl('h3', { text: label });
            for (const item of items) {
                const entry = action(group, item.content, () => saveSeed(app, p, item));
                entry.title = 'Save seeds';
                if (item.note) entry.createSpan({ text: item.note });
            }
        }
        const links = related(app, p);
        if (links.length) {
            const group = el.createDiv('review-list');
            group.createEl('h3', { text: 'Related projects' });
            for (const other of links) action(group, nameOf(other), () => this.history(other.id))
                .createSpan({ text: app.isArchived(other) ? 'Archived' : 'Active' });
        }
        action(el.createDiv('review-actions'), 'Project archive', () => this.archive());
    }
}
