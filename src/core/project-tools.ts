import type { GardenApp } from './app';
import { clip } from './assign';
import { PLANT_TYPES } from './assets';
import { MAX_DESCRIPTION_LENGTH } from './description';
import type { LayerItem, ProjectData } from './model';
import { PrivateModal, readPrivate, writePrivate } from './private-garden';
import { ideaText, readIdea, seedFrom, yearsOf } from './project-tools-data';
import { reflectionKey } from './reflections';
import { snapshot } from './store';
import { Setting } from './ui';
import './project-tools.css';

type Review = { at: string; note: string };
type Draft = { id: string; text: string; name: string; goal: string; source?: string };

const artwork = import.meta.glob<string>('../assets/reflections/glass-*.png', { eager: true, import: 'default' });
function art(frame: number) {
    return artwork['../assets/reflections/glass-0' + frame + '.png'];
}

function disclosure(parent: HTMLElement, title: string) {
    const details = parent.createEl('details', { cls: 'tools-more' });
    details.createEl('summary', { text: title });
    return details;
}

function reviews(app: GardenApp, project: ProjectData) {
    const records = readPrivate<Review[]>(app, 'water/' + project.id, []);
    return Array.isArray(records) ? records.filter(r => r && typeof r.note === 'string' && Number.isFinite(Date.parse(r.at))) : [];
}

export function lastWatered(app: GardenApp, project: ProjectData): string | undefined {
    return reviews(app, project)[0]?.at;
}

export function ringYears(app: GardenApp, project: ProjectData) {
    return yearsOf(readPrivate(app, 'rings/' + project.id, []));
}

export function sourceId(app: GardenApp, project: ProjectData): string | undefined {
    const source = readPrivate<unknown>(app, 'source/' + project.id, null);
    if (typeof source === 'string' && source !== project.id) return source;
}

export function openIdea(app: GardenApp) {
    const tools = new SeedDrafts(app);
    tools.open();
    tools.seed();
}

export function saveSeed(app: GardenApp, project: ProjectData, item: LayerItem) {
    const tools = new SeedDrafts(app);
    tools.open();
    tools.seed({ project, item });
}

function button(row: HTMLElement, text: string, run: () => void, cls = '') {
    const el = row.createEl('button', { type: 'button', text, cls });
    el.addEventListener('click', run);
    return el;
}

function field(parent: HTMLElement, title: string) {
    const label = parent.createEl('label', { cls: 'tools-field' });
    label.createSpan({ text: title });
    return label.createDiv('setting-item-control');
}

class SeedDrafts extends PrivateModal {
    constructor(private readonly garden: GardenApp) {
        super(garden);
        this.modalEl.addClass('garden-seed-drafts');
        this.modalEl.addEventListener('keydown', event => {
            if (!reflectionKey(event, this.containerEl) || event.shiftKey || !(event.target instanceof HTMLElement)) return;
            if (event.ctrlKey || event.metaKey) {
                if (event.key !== 'Enter' || !event.target.matches('textarea, input[type=text]')) return;
                // Only private writes are eligible. A shared change always needs its own button.
                const save = this.contentEl.querySelector<HTMLButtonElement>('[aria-keyshortcuts]');
                if (save) {
                    event.preventDefault();
                    save.click();
                }
                return;
            }
        });
    }

    private page(title: string, description: string, icon?: string) {
        const el = this.contentEl;
        el.empty();
        this.modalEl.setAttribute('aria-label', title);
        const head = el.createDiv('tools-head');
        if (icon) head.createEl('img', { attr: { src: icon, alt: '' } });
        const label = head.createDiv();
        label.createEl('h2', { text: title, attr: { tabindex: '-1' } }).focus({ preventScroll: true });
        label.createEl('p', { text: description });
        this.modalEl.scrollTop = 0;
        return el;
    }

    private status(message: string, top = false) {
        const el = this.contentEl.querySelector('[role="status"]') ?? this.contentEl.createEl('p', { attr: { role: 'status' } });
        el.setText(message);
        if (top) this.contentEl.querySelector('.tools-head')?.after(el);
        else el.scrollIntoView({ block: 'nearest' });
    }

    private store(key: string, value: unknown) {
        if (writePrivate(this.garden, key, value)) return true;
        this.status('Could not save on this device. Check your storage and try again.');
        return false;
    }

    private actions() {
        const row = this.contentEl.createDiv('setting-item-control tools-actions');
        button(row, 'Cancel', () => this.close());
        return row;
    }

    /** An account's own garden can have other members, even when a plant has no sharing id. */
    private audience(el: HTMLElement, project?: ProjectData) {
        if (!this.garden.account && !project?.sharedPlantId) return () => true;
        const label = el.createEl('label', { cls: 'tools-audience' });
        const consent = label.createEl('input', { type: 'checkbox' });
        label.createSpan({ text: 'Anyone with access to this garden or project can see this change.' });
        return () => {
            if (consent.checked) return true;
            consent.focus();
            this.status('Confirm who can see this change first.');
            return false;
        };
    }

    private current(id: string) {
        return this.garden.gardenData.find(p => p.id === id);
    }

    private stale() {
        this.status('The garden changed. Close this window and select the cell again.');
    }

    private save() {
        this.garden.view?.scheduleRender();
        void this.garden.saveGardenData();
    }

    private drafts() {
        const drafts = readPrivate<Draft[]>(this.garden, 'idea-drafts', []);
        return Array.isArray(drafts) ? drafts.filter(d => d && typeof d.id === 'string' && typeof d.text === 'string') : [];
    }

    seed(from?: { project: ProjectData; item: LayerItem }, draft?: Draft) {
        const title = from ? 'Save seeds' : draft ? 'Private draft' : 'Seeds and drafts';
        const source = from?.project.id ?? draft?.source;
        const hint = draft ? 'Plant a copy and keep this draft private.'
            : source ? 'Drafts and source links stay private on this device.' : 'Drafts stay private on this device.';
        const el = this.page(title, hint, art(1));
        const original = from ? snapshot(from.item) : null;
        const text = field(el, 'Idea').createEl('textarea');
        text.placeholder = 'Title on the first line, then a note…';
        text.value = original ? ideaText(original) : draft?.text ?? '';
        const target = !from ? field(el, 'Destination').createEl('select', { attr: { 'aria-label': 'Destination' } }) : null;
        const details = el.createDiv();
        const name = field(details, 'Project name').createEl('input', { type: 'text' });
        name.placeholder = 'Use the first line';
        name.value = original?.content ?? draft?.name ?? '';
        const goal = field(details, 'Goal').createEl('input', { type: 'text' });
        goal.maxLength = MAX_DESCRIPTION_LENGTH;
        goal.value = draft?.goal ?? '';
        const allowed = this.audience(el, from?.project);
        const row = this.actions();
        const otherDrafts = () => this.drafts().filter(d => d.id !== draft?.id);
        button(row, 'Save draft', () => {
            if (!text.value.trim()) return this.status('Write an idea first.');
            const next: Draft = { id: draft?.id ?? crypto.randomUUID(), text: text.value, name: name.value, goal: goal.value, source };
            if (this.store('idea-drafts', [next, ...otherDrafts()])) {
                this.seed();
                this.status('Draft saved.', true);
            }
        }).setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
        const plant = button(row, 'Plant seed', () => {
            const idea = readIdea(text.value);
            if (!idea) return this.status('Write an idea first.');
            if (!allowed()) return;
            if (target?.value) {
                const live = this.current(target.value);
                if (!live || this.garden.isArchived(live)) return this.stale();
                idea.imagePath = this.garden.assetManager.ownSprite(idea.id, 'minerals', live.plantType) ?? undefined;
                live.minerals.unshift(idea);
                this.save();
            } else {
                if (this.garden.requirePlantSignIn?.()) return;
                const task = original && text.value === ideaText(original) ? original : idea;
                const next = seedFrom(name.value.trim() || idea.content, goal.value, task);
                next.plantType = PLANT_TYPES[Math.floor(Math.random() * PLANT_TYPES.length)];
                next.hue = Math.floor(Math.random() * 360);
                next.seedImagePath = this.garden.assetManager.assignRandomImage('seeds') ?? undefined;
                const live = source ? this.current(source) : undefined;
                if (live && !this.store('source/' + next.id, live.id)) return;
                void this.garden.addProject(next);
            }
            this.close();
        }, 'mod-cta');
        const lid = el.querySelector<HTMLImageElement>('.tools-head img');
        if (lid && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            for (const event of ['pointerenter', 'focus']) plant.addEventListener(event, () => { lid.src = art(2); });
            for (const event of ['pointerleave', 'blur']) plant.addEventListener(event, () => { lid.src = art(1); });
        }
        if (target) {
            target.createEl('option', { text: 'New project', attr: { value: '' } });
            for (const p of this.garden.gardenData) {
                if (!this.garden.isArchived(p)) target.createEl('option', { text: p.seed, attr: { value: p.id } });
            }
            target.addEventListener('change', () => {
                details.hidden = !!target.value;
                plant.setText(target.value ? 'Add to minerals' : 'Plant seed');
            });
        }
        if (!from && !draft) {
            const drafts = this.drafts();
            if (!drafts.length) return;
            const list = disclosure(el, 'Private drafts (' + drafts.length + ')');
            list.open = drafts.length === 1;
            for (const saved of drafts) {
                new Setting(list).setName(clip(saved.name || saved.text, 65))
                    .addButton(b => b.setButtonText('Edit').onClick(() => this.seed(undefined, saved)))
                    .addButton(b => b.setButtonText('Delete').onClick(() => {
                        this.page('Delete draft?', clip(saved.text, 120));
                        const actions = this.contentEl.createDiv('setting-item-control tools-actions');
                        button(actions, 'Cancel', () => this.seed());
                        button(actions, 'Delete draft', () => {
                            if (this.store('idea-drafts', this.drafts().filter(d => d.id !== saved.id))) this.seed();
                        }, 'mod-warning');
                    }));
            }
        }
    }
}
