import type { GardenApp } from './app';
import { keptLine, openPip } from './pip';
import { EXTRAS } from './extras';
import { openHarvest, openLogbook, pressFlower } from './logbook';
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
        if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey || target.closest('button')
            || (!event.shiftKey && target.matches('.pip-chat textarea'))))) {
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
        { label: 'Review', onClick: () => openReview(app) },
        {
            label: 'Logbook', onClick: () => openLogbook(app),
            actionsLabel: 'More logbook options',
            actions: [
                { label: 'Pip', sub: 'Private journal', onClick: () => openPip(app) },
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
            { label: 'Review', onClick: () => openReview(app, project) },
            { label: 'Private journal', onClick: () => openPip(app, project) },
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
    private stopLanding?: () => void;
    private pip?: HTMLImageElement;
    private count = 0;
    private status!: HTMLElement;

    constructor(private readonly app: GardenApp) {
        super(app);
        this.modalEl.addClass('garden-review');
        this.modalEl.addEventListener('keydown', event => {
            if (!reflectionKey(event, this.containerEl) || event.metaKey || event.ctrlKey || event.shiftKey) return;
            const choices = Array.from(this.contentEl.querySelectorAll<HTMLButtonElement>('.review-choices button'));
            if (!choices.length || !(event.target instanceof HTMLElement)
                || !event.target.closest('.review-head, .review-choices')) return;
            if (/^[1-4]$/.test(event.key)) {
                event.preventDefault();
                choices[Number(event.key) - 1]?.click();
                return;
            }
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
            event.preventDefault();
            const backwards = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
            const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
            const stride = vertical && choices[2].offsetTop !== choices[0].offsetTop ? 2 : 1;
            const index = choices.findIndex(button => button === event.target);
            const first = backwards ? choices.length - 1 : 0;
            const next = index + (backwards ? -stride : stride);
            choices[index < 0 ? first : (next + choices.length) % choices.length].focus();
        });
    }

    close() {
        this.stopLanding?.();
        super.close();
    }

    /** Perch once when entering Review. Keep Pip in place as the gardener makes a decision. */
    private perch(show: boolean) {
        if (show === !!this.pip) return;
        this.stopLanding?.();
        this.containerEl.toggleClass('review-perch', show);
        if (!show) {
            this.pip?.remove();
            this.pip = undefined;
            return;
        }
        const img = this.modalEl.createEl('img', {
            cls: 'review-pip', attr: { alt: 'Pip the crow', draggable: 'false', width: '208', height: '168' },
        });
        this.pip = img;
        this.stopLanding = landPip(img);
    }

    private head(title: string, subtitle: string, withPip = false) {
        this.perch(withPip);
        const el = this.contentEl;
        el.empty();
        this.modalEl.setAttribute('aria-label', title);
        this.modalEl.scrollTop = 0;
        el.scrollTop = 0;
        const label = el.createDiv('review-head');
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
            const row = el.createDiv('review-actions');
            action(row, 'Project archive', () => this.archive());
            action(row, 'Back to garden', () => this.close(), true);
            return;
        }
        const next = () => this.next(remaining.slice(1));
        const el = this.head(nameOf(p), 'Review with Pip · ' + (this.count - remaining.length + 1) + ' / ' + this.count, true);
        const line = app.decision(p)?.note || keptLine(app, p) || p.roots.find(r => r.content)?.content || p.description;
        if (line) el.createEl('blockquote', { text: line });
        el.createEl('h3', { text: app.isResting(p) ? 'Ready to return?' : 'Keep working on this?' });
        const choices = el.createDiv('review-choices');
        action(choices, 'Keep', () => {
            const page = this.head(nameOf(p), 'Choose a focus', true);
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
        action(choices, 'Rest', () => {
            const page = this.head(nameOf(p), 'Rest · Private to this device', true);
            const note = page.createEl('textarea', { attr: { placeholder: 'Where would you start again?', 'aria-label': 'Return note', rows: '4' } });
            note.value = app.decision(p)?.note ?? '';
            note.focus();
            const row = page.createDiv('review-actions');
            action(row, 'Back', () => this.next(remaining));
            action(row, 'Rest project', () => { if (this.saved(app.decide(p, 'rest', note.value.trim()))) next(); }, true);
        });
        action(choices, 'Compost', () => {
            const page = this.head(nameOf(p), 'Compost', true);
            page.createEl('p', { text: 'Archive on this device? You can restore the plant, tasks and notes anytime.' });
            const row = page.createDiv('review-actions');
            action(row, 'Back', () => this.next(remaining));
            action(row, 'Press flower', () => pressFlower(app, p));
            action(row, 'Archive project', () => { if (this.saved(app.decide(p, 'compost'))) next(); }, true);
        });
        action(choices, 'Skip', next);
        choices.querySelectorAll('button').forEach((button, index) => {
            button.setAttribute('aria-keyshortcuts', String(index + 1));
            button.title = button.textContent + ' (' + (index + 1) + ')';
        });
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
        action(row, 'Press flower', () => pressFlower(app, p));
        const more = el.createEl('details');
        more.createEl('summary', { text: 'More options' });
        const tools = more.createDiv('review-list');
        action(tools, 'Private journal', () => openPip(app, p));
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
