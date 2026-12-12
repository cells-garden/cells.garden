import type { GardenApp } from './app';
import { clip } from './assign';
import { PLANT_TYPES } from './assets';
import { MAX_DESCRIPTION_LENGTH } from './description';
import { sameData } from './merge';
import type { LayerItem, LayerName, ProjectData } from './model';
import { PrivateModal, readPrivate, writePrivate } from './private-garden';
import { ideaText, layers, mergedNote, putAside, readIdea, restoreCell, seedFrom, yearsOf } from './project-tools-data';
import { openProjectHistory, reflectionKey, restoreProject } from './reflections';
import { snapshot } from './store';
import { Setting } from './ui';
import './project-tools.css';

type Choice = { layer: LayerName; item: LayerItem };
type Review = { at: string; note: string };
type Draft = { id: string; text: string; name: string; goal: string; source?: string };

declare const __CELLS_SYSTEM_CLIPBOARD__: boolean;
const systemClipboard =
    typeof __CELLS_SYSTEM_CLIPBOARD__ === 'boolean' ? __CELLS_SYSTEM_CLIPBOARD__ : true;

const artwork = import.meta.glob<string>('../assets/reflections/{tool,glass,ring}-*.png', { eager: true, import: 'default' });
function art(kind: 'tool' | 'glass' | 'ring', frame: number) {
    return artwork['../assets/reflections/' + kind + '-0' + frame + '.png'];
}

function tool(row: HTMLElement, frame: number, title: string, detail: string, run: () => void) {
    const el = button(row, '', run);
    el.title = detail;
    el.setAttribute('aria-description', detail);
    const icon = el.createEl('img', { attr: { src: art('tool', frame), alt: '' } });
    el.createEl('strong', { text: title });
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const event of ['pointerenter', 'focus']) el.addEventListener(event, () => { icon.src = art('tool', frame + 1); });
    for (const event of ['pointerleave', 'blur']) el.addEventListener(event, () => { icon.src = art('tool', frame); });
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

export function openProjectTools(app: GardenApp, project: ProjectData, item?: LayerItem) {
    const tools = new ProjectTools(app);
    tools.open();
    tools.home(project, item);
}

export function openIdea(app: GardenApp) {
    const tools = new ProjectTools(app);
    tools.open();
    tools.seed();
}

export function saveSeed(app: GardenApp, project: ProjectData, item: LayerItem) {
    const tools = new ProjectTools(app);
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

function choiceLabel({ layer, item }: Choice) {
    return layer[0].toUpperCase() + layer.slice(1) + ' · ' + clip(item.content, 60);
}

function chooseCell(parent: HTMLElement, title: string, choices: Choice[], preferred?: LayerItem, compact = false) {
    const control = compact ? parent.createDiv('tools-field') : field(parent, title);
    const picker = control.createEl('select', { attr: { 'aria-label': title } });
    for (const choice of choices) {
        const option = picker.createEl('option', { text: choiceLabel(choice) });
        if (choice.item === preferred) option.selected = true;
    }
    return picker;
}

function choicesOf(project: ProjectData) {
    return layers.flatMap(layer => project[layer].map(item => ({ layer, item })));
}

/** Recheck the live cell before any edit. A sync may have replaced it while the modal was open. */
function unchanged(project: ProjectData, choice: Choice) {
    return project[choice.layer].find(item => item.id === choice.item.id && sameData(item, choice.item));
}

class ProjectTools extends PrivateModal {
    constructor(private readonly garden: GardenApp) {
        super(garden);
        this.modalEl.addClass('garden-project-tools');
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
            if (!event.target.closest('.tools-head, .tools-choices') || !event.key.startsWith('Arrow')) return;
            const tools = Array.from(this.contentEl.querySelectorAll<HTMLButtonElement>('.tools-choices button'));
            if (!tools.length) return;
            event.preventDefault();
            const index = tools.findIndex(button => button === event.target);
            const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
            const first = back ? tools.length - 1 : 0;
            tools[index < 0 ? first : (index + (back ? -1 : 1) + tools.length) % tools.length].focus();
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

    private actions(project?: ProjectData) {
        const row = this.contentEl.createDiv('setting-item-control tools-actions');
        button(row, project ? 'Back' : 'Cancel', () => project ? this.home(project) : this.close());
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

    home(selected: ProjectData, item?: LayerItem) {
        const project = this.current(selected.id);
        if (!project) return this.stale();
        const el = this.page('Project tools', project.seed);
        const last = lastWatered(this.garden, project);
        const years = ringYears(this.garden, project);
        const cells = choicesOf(project);
        const selectedCell = cells.find(c => c.item === item) ?? cells.find(c => c.item.id === item?.id);
        const picker = cells.length ? chooseCell(el, 'Task or note', cells, selectedCell?.item, true) : null;
        const tools = el.createDiv('tools-choices');
        tool(tools, 1, 'Water', last ? 'Reviewed ' + new Date(last).toLocaleDateString('en-GB') : 'Record a review', () => this.water(project));
        if (!this.garden.isArchived(project)) {
            if (picker || project.setAside?.length) {
                tool(tools, 4, 'Weed', 'Merge or set aside',
                    () => this.weed(project, picker ? cells[picker.selectedIndex] : undefined));
            }
            if (picker) tool(tools, 7, 'Prune', 'Split a project',
                () => this.seed({ project, ...cells[picker.selectedIndex] }, true));
        }
        const more = disclosure(el, 'More options');
        if (picker) {
            button(more, 'Save seeds', () => this.seed({ project, ...cells[picker.selectedIndex] }));
            button(more, 'Send one idea', () => this.send(project, cells[picker.selectedIndex].item));
        }
        const annual = button(more, 'Add a ring', () => this.year(project));
        if (years.length) {
            annual.setAttribute('aria-label', 'Add a ring');
            annual.setAttribute('aria-description', years.join(', '));
            annual.createSpan({ text: years.join(' · ') });
            annual.createEl('img', { cls: 'tools-ring', attr: { src: art('ring', Math.min(3, years.length)), alt: '' } });
        }
        const source = this.current(sourceId(this.garden, project) ?? '');
        const children = this.garden.gardenData.filter(child => sourceId(this.garden, child) === project.id);
        if (!source && !children.length) return;
        const links = disclosure(el, 'Linked projects');
        const visit = (target: ProjectData) => { this.close(); openProjectHistory(this.garden, target); };
        if (source) button(links, 'Source · ' + source.seed, () => visit(source));
        for (const child of children) button(links, child.seed, () => visit(child));
    }

    private water(project: ProjectData) {
        const el = this.page('Water', 'Private on this device.', art('tool', 3));
        const note = field(el, 'What changed?').createEl('textarea');
        const actions = this.actions(project);
        button(actions, 'Record review', () => {
            const record = { at: new Date().toISOString(), note: note.value.trim() };
            if (!this.current(project.id)) return this.stale();
            if (this.store('water/' + project.id, [record, ...reviews(this.garden, project)])) this.home(project);
        }, 'mod-cta').setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
        let history: HTMLElement = el;
        for (const [i, record] of reviews(this.garden, project).entries()) {
            if (i === 1) history = disclosure(el, 'Earlier reviews');
            const entry = history.createDiv('tools-entry');
            entry.createEl('time', { text: new Date(record.at).toLocaleString('en-GB'), attr: { datetime: record.at } });
            if (record.note) entry.createEl('p', { text: record.note });
        }
    }

    private year(project: ProjectData) {
        const year = new Date().getFullYear();
        const years = ringYears(this.garden, project);
        const reopen = this.garden.isArchived(project) || this.garden.isResting(project);
        this.page(project.seed, 'One ring per year on this device.',
            art('ring', Math.min(3, yearsOf([...years, year]).length)));
        const actions = this.actions(project);
        if (years.includes(year) && !reopen) return this.status('This year already has a ring.');
        button(actions, reopen ? 'Reopen for ' + year : 'Add ring for ' + year, () => {
            const live = this.current(project.id);
            if (!live) return this.stale();
            if (!this.store('rings/' + live.id, yearsOf([...ringYears(this.garden, live), year]))) return;
            if (reopen && !restoreProject(this.garden, live)) return this.status('Your ring was saved. Reopen this project from the archive.');
            this.garden.view?.scheduleRender();
            this.home(live);
        }, 'mod-cta');
    }

    private weed(project: ProjectData, selected?: Choice) {
        const el = this.page('Weed', 'You can restore cells you put aside.', art('tool', 6));
        const choices = snapshot(choicesOf(project));
        const initial = choices.find(c => c.layer === selected?.layer && c.item.id === selected.item.id);
        const first = choices.length ? chooseCell(el, 'Selected cell', choices, initial?.item) : null;
        const second = choices.length > 1 ? chooseCell(el, 'Merge with', []) : null;
        const preview = el.createDiv('tools-entry');
        let others: Choice[] = [];
        const update = () => {
            if (!first) return;
            const keep = choices[first.selectedIndex];
            others = choices.filter(choice => choice !== keep);
            if (second) {
                second.empty();
                for (const choice of others) second.createEl('option', { text: choiceLabel(choice) });
            }
            preview.setText(keep.item.note ?? '');
        };
        first?.addEventListener('change', update);
        update();
        const allowed = this.audience(el, project);
        const actions = this.actions(project);
        if (first) {
            button(actions, 'Put aside', () => {
                if (!allowed()) return;
                const live = this.current(project.id);
                const choice = choices[first.selectedIndex];
                const cell = live && unchanged(live, choice);
                if (!live || !cell || !putAside(live, choice.layer, cell)) return this.stale();
                this.save();
                this.weed(live);
            });
            if (second) button(actions, 'Preview merge', () =>
                this.merge(project, choices[first.selectedIndex], others[second.selectedIndex]));
        }
        if (!project.setAside?.length) return;
        const aside = disclosure(el, 'Set aside (' + project.setAside.length + ')');
        aside.open = project.setAside.length === 1 || !first;
        for (const entry of project.setAside) {
            new Setting(aside).setName(entry.content).setDesc(entry.layer).addButton(b => b.setButtonText('Restore').onClick(() => {
                if (!allowed()) return;
                const live = this.current(project.id);
                if (!live || !restoreCell(live, entry.id)) return this.stale();
                const cell = live[entry.layer].find(c => c.id === entry.id);
                const assets = this.garden.assetManager;
                if (cell && !assets.spriteFits(cell.imagePath, entry.layer, live.plantType)) {
                    cell.imagePath = assets.ownSprite(cell.id, entry.layer, live.plantType) ?? undefined;
                }
                this.save();
                this.weed(live);
            }));
        }
    }

    private merge(project: ProjectData, keep: Choice, other: Choice) {
        const el = this.page('Merge notes', 'Keep “' + keep.item.content + '” and put “' + other.item.content + '” aside.');
        const note = field(el, 'Merged note').createEl('textarea');
        note.value = mergedNote(keep.item, other.item);
        const allowed = this.audience(el, project);
        const row = el.createDiv('setting-item-control tools-actions');
        button(row, 'Back', () => this.weed(project, keep));
        button(row, 'Merge notes', () => {
            if (!allowed()) return;
            const live = this.current(project.id);
            const first = live && unchanged(live, keep);
            const second = live && unchanged(live, other);
            if (!live || !first || !second || first === second || !putAside(live, other.layer, second)) return this.stale();
            if (note.value.trim()) first.note = note.value.trim();
            else delete first.note;
            this.save();
            this.weed(live);
        }, 'mod-cta');
    }

    private send(project: ProjectData, item: LayerItem) {
        const el = this.page('Send one idea', 'Share only the text below.', art('glass', 3));
        const text = field(el, 'Text to share').createEl('textarea');
        text.value = ideaText(item);
        const row = this.actions(project);
        button(row, 'Copy idea', () => {
            if (!text.value.trim()) return this.status('Write an idea first.');
            const select = () => { text.focus(); text.select(); this.status('Copy the selected text to send your idea.'); };
            if (systemClipboard && navigator.clipboard?.writeText) {
                void navigator.clipboard.writeText(text.value).then(() => this.status('Copied.'), select);
            } else select();
        }, 'mod-cta');
        if (systemClipboard && navigator.share) button(row, 'Share…', () => {
            if (!text.value.trim()) return this.status('Write an idea first.');
            void navigator.share({ text: text.value }).catch((error: unknown) => {
                if (!(error instanceof DOMException && error.name === 'AbortError')) this.status('Could not share. Try copying the text.');
            });
        });
    }

    private drafts() {
        const drafts = readPrivate<Draft[]>(this.garden, 'idea-drafts', []);
        return Array.isArray(drafts) ? drafts.filter(d => d && typeof d.id === 'string' && typeof d.text === 'string') : [];
    }

    seed(from?: { project: ProjectData; item: LayerItem; layer?: LayerName }, prune = false, draft?: Draft) {
        const title = prune ? 'Prune' : from ? 'Save seeds' : draft ? 'Private draft' : 'Seeds and drafts';
        const source = from?.project.id ?? draft?.source;
        const hint = prune ? 'The original goes to Set aside. Its link stays on this device.'
            : draft ? 'Plant a copy and keep this draft private.'
            : source ? 'Drafts and source links stay private on this device.' : 'Drafts stay private on this device.';
        const el = this.page(title, hint, prune ? art('tool', 9) : art('glass', 1));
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
        const row = this.actions(from?.project);
        const otherDrafts = () => this.drafts().filter(d => d.id !== draft?.id);
        if (!prune) button(row, 'Save draft', () => {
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
                const cell = live && from?.layer && original && unchanged(live, { layer: from.layer, item: original });
                if (prune && (!live || !cell || !from?.layer)) return this.stale();
                if (live && !this.store('source/' + next.id, live.id)) return;
                if (prune && live && cell && from?.layer && !putAside(live, from.layer, cell)) return this.stale();
                void this.garden.addProject(next);
            }
            this.close();
        }, 'mod-cta');
        const lid = el.querySelector<HTMLImageElement>('.tools-head img');
        if (lid && !prune && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            for (const event of ['pointerenter', 'focus']) plant.addEventListener(event, () => { lid.src = art('glass', 2); });
            for (const event of ['pointerleave', 'blur']) plant.addEventListener(event, () => { lid.src = art('glass', 1); });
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
                    .addButton(b => b.setButtonText('Edit').onClick(() => this.seed(undefined, false, saved)))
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
