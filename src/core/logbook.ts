import type { GardenApp } from './app';
import { clip } from './assign';
import { PLANT_TYPES, plantTypeName } from './assets';
import { EXTRAS } from './extras';
import { localDate, pressing, recordsFrom, replaceRecord, volumes, type Harvest, type Pressing, type Spread } from './logbook-data';
import { FIXED_STACK_STEP, PIXEL_SCALE, type LayerItem, type ProjectData } from './model';
import { PrivateModal, readPrivate, writePrivate } from './private-garden';
import { saveSeed } from './project-tools';
import emptyBasketUrl from '../assets/reflections/basket-01.png';
import fullBasketUrl from '../assets/reflections/basket-02.png';
import bookUrl from '../assets/reflections/book.png';
import ribbonUrl from '../assets/reflections/ribbon.png';
import './logbook.css';

/** Use the same native cutting in the logbook and the practice tour. */
export function drawCutting(page: HTMLElement, garden: GardenApp, cutting: Pressing) {
    const plant = page.createDiv('logbook-specimen');
    for (const [i, path] of cutting.sprites.entries()) {
        const src = garden.assetManager.getImageUrlSync(path);
        if (!src) continue;
        const img = plant.createEl('img', { attr: { src, alt: '' } });
        img.setCssProps({
            '--part-base': String(i * FIXED_STACK_STEP / PIXEL_SCALE),
            '--part-side': i % 2 ? '-1' : '1',
            '--part-index': String(i),
        });
    }
    return plant;
}

export function openLogbook(app: GardenApp, project?: ProjectData) {
    if (!EXTRAS) return;
    const book = new Logbook(app);
    book.open();
    book.browse(project?.id);
}

export function pressFlower(app: GardenApp, project: ProjectData, flower?: LayerItem) {
    if (!EXTRAS) return;
    const book = new Logbook(app);
    book.open();
    book.press(project, flower);
}

export function openHarvest(app: GardenApp, project: ProjectData, flower?: LayerItem) {
    if (!EXTRAS) return;
    const book = new Logbook(app);
    book.open();
    book.basket(project, flower?.id);
}

function button(parent: HTMLElement, text: string, click: () => void, cls = '') {
    const el = parent.createEl('button', { type: 'button', text, cls });
    el.addEventListener('click', click);
    return el;
}

function picker(parent: HTMLElement, label: string, choices: [string, string][], value: string, change: (key: string) => void) {
    const select = parent.createEl('select', { attr: { 'aria-label': label } });
    for (const [key, name] of choices) select.createEl('option', { text: name, attr: { value: key } });
    select.value = value;
    select.addEventListener('change', () => change(select.value));
    return select;
}

function dateField(parent: HTMLElement, label: string, value: string) {
    return parent.createEl('input', { type: 'date', value, attr: { 'aria-label': label, required: '', max: localDate() } });
}

function removeButton(parent: HTMLElement, text: string, remove: () => void) {
    const trigger = button(parent, text, () => {
        trigger.hidden = true;
        const row = parent.createDiv('logbook-row');
        button(row, 'Cancel', () => { row.remove(); trigger.hidden = false; trigger.focus(); }).focus();
        button(row, 'Confirm deletion', remove, 'mod-warning');
    });
}

function menu(parent: HTMLElement) {
    const details = parent.createEl('details', { cls: 'logbook-menu' });
    const summary = details.createEl('summary', { text: 'Menu' });
    details.addEventListener('keydown', e => {
        if (e.key !== 'Escape' || !details.open) return;
        e.preventDefault();
        details.open = false;
        summary.focus();
    });
    return details.createDiv('logbook-menu-items');
}

/** Neither private notes nor feedback is written into a plant, including shared plants. */
class Logbook extends PrivateModal {
    constructor(private readonly garden: GardenApp) {
        super(garden);
        this.modalEl.addClass('garden-logbook');
    }

    private page(title: string, icon?: string) {
        const el = this.contentEl;
        el.empty();
        this.modalEl.setAttribute('aria-label', title);
        const header = el.createEl('header', { cls: 'logbook-row logbook-head' });
        const head = header.createEl('h2', { text: title, attr: { tabindex: '-1' } });
        if (icon) head.prepend(createEl('img', { attr: { src: icon, alt: '' } }));
        header.createEl('small', { text: 'Private on this device' });
        head.focus();
        this.modalEl.scrollTop = 0;
        return el;
    }

    private actions() {
        return this.contentEl.createDiv('setting-item-control logbook-row logbook-actions');
    }

    private entries() {
        return this.garden.logbookEntries();
    }

    private harvest() {
        return recordsFrom(readPrivate(this.garden, 'harvest', []), 'harvest');
    }

    private save(key: 'logbook' | 'harvest', entries: Spread[] | Harvest[]) {
        if (writePrivate(this.garden, key, entries)) {
            if (key === 'logbook') this.garden.refreshLogbook();
            return true;
        }
        const error = this.contentEl.querySelector('[role="alert"]') ?? this.contentEl.createEl('p', { attr: { role: 'alert' } });
        error.setText('Could not save on this device. Check your storage and try again.');
        return false;
    }

    /** Leave the native sprites intact, stacked and alternately flipped just like the garden. */
    private specimen(page: HTMLElement, cutting: Pressing) {
        page.empty();
        drawCutting(page, this.garden, cutting);
        page.createEl('figcaption', { text: plantTypeName(cutting.type) });
    }

    private spread(cutting: Pressing) {
        const stage = this.contentEl.createDiv('logbook-stage');
        const viewport = stage.createDiv('logbook-viewport');
        const spread = viewport.createDiv('logbook-spread');
        spread.createEl('img', { cls: 'logbook-ribbon', attr: { src: ribbonUrl, alt: '' } });
        const left = spread.createDiv('logbook-left');
        left.createEl('h3', { text: cutting.title });
        const right = spread.createEl('figure', { cls: 'logbook-right' });
        this.specimen(right, cutting);
        const tabs = this.contentEl.createDiv('setting-item-control logbook-tabs');
        const showFlower = (show: boolean) => {
            viewport.toggleClass('show-flower', show);
            note.setAttribute('aria-pressed', String(!show));
            flower.setAttribute('aria-pressed', String(show));
        };
        const note = button(tabs, 'Note', () => showFlower(false));
        const flower = button(tabs, 'Flower', () => showFlower(true));
        left.addEventListener('focusin', () => showFlower(false));
        showFlower(false);
        return { left, right, showFlower, stage };
    }

    /** Move a copy from its actual shelf position. The live pages and controls stay usable underneath. */
    private openVolume(stage: HTMLElement, volume: HTMLButtonElement) {
        volume.focus({ preventScroll: true });
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const origin = volume.querySelector('img')!.getBoundingClientRect();
        const cover = stage.createDiv({ cls: 'logbook-cover', attr: { 'aria-hidden': 'true' } });
        cover.createEl('img', { attr: { src: bookUrl, alt: '' } });
        const target = cover.getBoundingClientRect();
        cover.setCssProps({
            '--shelf-x': (origin.left - target.left) + 'px',
            '--shelf-y': (origin.top + origin.height / 2 - target.top - target.height / 2) + 'px',
            '--shelf-scale': String(origin.height / target.height),
        });
        cover.addEventListener('animationend', () => cover.remove(), { once: true });
        stage.addClass('is-opening');
    }

    browse(projectId?: string, year?: string, pageId?: string, motion?: 'open' | 'back' | 'next') {
        const el = this.page('Logbook');
        const entries = this.entries();
        const books = volumes(entries, projectId);
        const selected = year && books.has(year) ? year : [...books.keys()][0];
        const pages = books.get(selected) ?? [];
        const index = Math.max(0, pages.findIndex(page => page.id === pageId));
        const page = pages[index];
        const filters = el.createDiv('logbook-row');
        const projects = this.garden.gardenData;
        const project = projects.find(p => p.id === projectId);
        const options = new Map(projects.map(p => [p.id, clip(p.seed, 55) + (this.garden.isArchived(p) ? ' · Archived' : '')]));
        for (const { cutting } of entries) {
            if (!options.has(cutting.projectId)) options.set(cutting.projectId, clip(cutting.title, 55));
        }
        if (options.size > 1) picker(filters, 'Project', [['', 'All projects'], ...options], projectId ?? '', id => this.browse(id || undefined));
        const shelf = el.createDiv({ cls: 'logbook-shelf', attr: { role: 'group', 'aria-label': 'Years' } });
        let currentVolume: HTMLButtonElement | undefined;
        for (const y of [...books.keys()].reverse()) {
            const yearButton = button(shelf, y, () => this.browse(projectId, y, undefined, 'open'));
            yearButton.setAttribute('aria-pressed', String(y === selected));
            yearButton.prepend(createEl('img', { attr: { src: bookUrl, alt: '' } }));
            yearButton.addEventListener('keydown', event => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                const next = event.key === 'ArrowLeft' ? yearButton.previousElementSibling : yearButton.nextElementSibling;
                if (next instanceof HTMLButtonElement) next.focus();
            });
            if (y === selected) currentVolume = yearButton;
        }
        if (currentVolume) shelf.scrollLeft = currentVolume.offsetLeft - (shelf.clientWidth - currentVolume.offsetWidth) / 2;

        const nav = createDiv('setting-item-control logbook-row logbook-actions');
        const more = menu(nav);
        if (page) {
            const { left, stage } = this.spread(page.cutting);
            const note = left.createDiv({ cls: 'logbook-note', text: page.note, attr: { tabindex: '0', 'aria-label': 'Memory' } });
            const foot = left.createEl('footer');
            const date = new Date(page.date + 'T12:00:00').toLocaleDateString('en-GB', { dateStyle: 'medium' });
            foot.createEl('time', { text: date, attr: { datetime: page.date } });
            if (note.scrollHeight > note.clientHeight + 1) {
                const full = el.createEl('details', { cls: 'logbook-full' });
                full.createEl('summary', { text: 'Read full entry' });
                full.createEl('p', { text: page.note });
            }
            if (page.cutting.result) el.createEl('p', { cls: 'logbook-result', text: page.cutting.result });
            if (pages.length > 1) {
                const turns = nav.createDiv('logbook-row logbook-turns');
                const back = button(turns, '‹', () => this.browse(projectId, selected, pages[index - 1].id, 'back'));
                back.setAttribute('aria-label', 'Previous');
                back.disabled = index === 0;
                turns.createSpan({ text: String(index + 1) + ' / ' + String(pages.length) });
                const next = button(turns, '›', () => this.browse(projectId, selected, pages[index + 1].id, 'next'));
                next.setAttribute('aria-label', 'Next');
                next.disabled = index + 1 === pages.length;
                if (motion === 'back' || motion === 'next') {
                    stage.addClass('turn-' + motion);
                    const target = motion === 'next' ? next : back;
                    queueMicrotask(() => (target.disabled ? (target === next ? back : next) : target).focus());
                }
            }
            button(more, 'Edit entry', () => this.write([page.cutting], projectId, page));
            removeButton(more, 'Delete entry', () => {
                const remaining = replaceRecord(this.entries(), page, true);
                if (this.save('logbook', remaining)) this.browse(projectId, selected);
            });
            if (motion === 'open' && currentVolume) this.openVolume(stage, currentVolume);
        } else {
            shelf.createEl('img', { attr: { src: bookUrl, alt: '' } });
            el.createEl('p', { text: projects.length
                ? 'Press a flower, even from an unfinished project.'
                : 'Start a project first.' });
        }
        el.append(nav);
        const current = page ? projects.find(p => p.id === page.cutting.projectId) : project ?? this.garden.visibleProjects[0] ?? projects[0];
        if (current) {
            button(more, 'Harvest basket', () => this.basket(current, page?.cutting.flowerId));
            button(nav, 'Press flower', () => this.press(current), 'mod-cta');
        } else if (!page) nav.remove();
    }

    press(project: ProjectData, flower?: LayerItem) {
        const page = flower && this.garden.pressedPage(project.id, flower.id);
        if (page) return this.browse(project.id, page.date.slice(0, 4), page.id);
        const art = this.garden.assetManager;
        const flowers = this.garden.canvasFlowers(project);
        const choices = flowers.length
            ? flowers.map(f => pressing(art, project, f))
            : PLANT_TYPES.map(type => pressing(art, project, undefined, type));
        const initial = flowers.length ? flowers.findIndex(f => f.id === flower?.id) : PLANT_TYPES.indexOf(project.plantType);
        this.write(choices, project.id, undefined, Math.max(0, initial));
    }

    private write(choices: Pressing[], projectId?: string, entry?: Spread, index = 0) {
        const el = this.page(entry ? 'Edit entry' : 'Press flower');
        const cutting = choices[index];
        const { left, right, showFlower } = this.spread(cutting);
        const note = left.createEl('textarea', {
            value: entry?.note ?? '', attr: { 'aria-label': 'Memory', placeholder: 'Write a memory…', required: '' },
        });
        const footer = left.createEl('footer');
        const date = dateField(footer, 'Entry date', entry?.date ?? localDate());
        if (!entry) {
            if (choices.length > 1) {
                const field = el.createDiv('logbook-field');
                picker(field, 'Flower', choices.map((c, i) => [String(i), clip(c.result, 100) || plantTypeName(c.type)]), String(index), value => {
                    index = Number(value);
                    this.specimen(right, choices[index]);
                    showFlower(true);
                });
            } else if (cutting.result) el.createEl('p', { cls: 'logbook-result', text: cutting.result });
            if (cutting.flowerId) el.createEl('p', { cls: 'logbook-hint', text: 'The flower moves here. Its result stays on the board.' });
        }
        const actions = this.actions();
        button(actions, 'Cancel', () => this.browse(projectId, entry?.date.slice(0, 4), entry?.id));
        const save = button(actions, entry ? 'Save changes' : 'Press flower', () => {
            if (!note.value.trim() || !date.reportValidity()) return;
            const spread: Spread = {
                id: entry?.id ?? crypto.getRandomValues(new Uint32Array(4)).join('-'),
                cutting: choices[index], date: date.value, note: note.value.trim(),
            };
            const next = replaceRecord(this.entries(), spread);
            if (this.save('logbook', next)) this.browse(projectId, spread.date.slice(0, 4), spread.id);
        }, 'mod-cta');
        save.disabled = !note.value.trim();
        note.addEventListener('input', () => { save.disabled = !note.value.trim(); });
    }

    basket(project: ProjectData, flowerId?: string, status = '') {
        const saved = this.harvest().filter(h => h.cutting.projectId === project.id);
        const el = this.page('Harvest basket', saved.length ? fullBasketUrl : emptyBasketUrl);
        const choices = new Map(project.flowers.map(f => [f.id, clip(f.content, 60)]));
        for (const h of saved) choices.set(h.id, clip(h.cutting.result, 60) + ' · Saved');
        const id = flowerId && choices.has(flowerId) ? flowerId : [...choices.keys()][0];
        if (!id) {
            el.createEl('p', { text: 'No flowers yet.' });
            button(this.actions(), 'Press flower', () => this.press(project));
            return;
        }
        const flower = project.flowers.find(f => f.id === id);
        const record = saved.find(h => h.id === id);
        const cutting = record ? { ...record.cutting, flowerId: id } : pressing(this.garden.assetManager, project, flower);
        const row = el.createDiv('logbook-row');
        const select = choices.size > 1 ? picker(row, 'Selected result', [...choices], id, key => this.basket(project, key)) : null;
        const panel = el.createDiv('logbook-harvest');
        const info = panel.createDiv();
        info.createEl('h3', { text: cutting.title });
        if (!select || cutting.result.length > 60) info.createEl('p', { text: cutting.result });
        const when = info.createEl('label', { cls: 'logbook-field', text: 'Date completed' });
        const date = dateField(when, 'Date completed', record?.date ?? localDate());
        this.specimen(panel.createEl('figure', { cls: 'logbook-right' }), cutting);
        const group = el.createEl('label', { cls: 'logbook-field', text: 'Who used it?' });
        const people = group.createEl('input', { type: 'text', value: record?.people ?? '' });
        const field = el.createEl('label', { cls: 'logbook-field', text: 'How did it help?' });
        const feedback = field.createEl('textarea', { value: record?.feedback ?? '', attr: { placeholder: 'Optional' } });
        const notice = el.createEl('p', { text: status, attr: { role: 'status' } });
        const actions = this.actions();
        const more = menu(actions);
        button(more, 'Logbook', () => this.browse(project.id));
        if (flower) button(more, 'Save seeds', () => { this.close(); saveSeed(this.garden, project, flower); });
        if (record) removeButton(more, 'Remove from basket', () => {
            if (this.save('harvest', replaceRecord(this.harvest(), record, true))) this.basket(project, id);
        });
        const page = this.garden.pressedPage(project.id, id);
        const link = page
            ? button(actions, 'View pressed flower', () => this.browse(project.id, page.date.slice(0, 4), page.id))
            : button(actions, 'Press flower', () => this.write([cutting], project.id));
        button(actions, record ? 'Save changes' : 'Add to basket', () => {
            if (!date.reportValidity()) return;
            const harvest: Harvest = { id, date: date.value, cutting, people: people.value.trim(), feedback: feedback.value.trim() };
            if (this.save('harvest', replaceRecord(this.harvest(), harvest))) this.basket(project, id, 'Saved.');
        }, 'mod-cta');
        const dirty = () => {
            const changed = people.value !== (record?.people ?? '') || feedback.value !== (record?.feedback ?? '')
                || date.value !== (record?.date ?? localDate());
            notice.setText(changed ? 'Save or discard changes first.' : '');
            if (select) select.disabled = changed;
            more.parentElement!.hidden = changed;
            link.hidden = changed;
            reset.hidden = !changed;
        };
        const reset = button(actions, 'Discard changes', () => this.basket(project, id));
        reset.hidden = true;
        for (const input of [people, feedback, date]) input.addEventListener('input', dirty);
    }
}
