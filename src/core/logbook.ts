import type { GardenApp } from './app';
import { isComposing } from './ui';
import { clip } from './assign';
import { PLANT_TYPES, plantTypeName } from './assets';
import { EXTRAS } from './extras';
import { dateText } from './dates';
import { sameData } from './merge';
import { snapshot } from './store';
import { BookView } from './logbook-view';
import { localDate, pressing, recordsFrom, replaceRecord, volumes, type Harvest, type Pressing, type Spread } from './logbook-data';
import { FIXED_STACK_STEP, PIXEL_SCALE, type LayerItem, type ProjectData } from './model';
import { PrivateModal, privateReady, readPrivate, writePrivate } from './private-garden';
import { saveSeed } from './project-tools';
import emptyBasketUrl from '../assets/reflections/basket-01.png';
import fullBasketUrl from '../assets/reflections/basket-02.png';
import bookUrl from '../assets/reflections/book.png';
import ribbonUrl from '../assets/reflections/ribbon.png';
import './logbook.css';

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

/** A rotation owns only the reader that it opened. Never discard an editor. */
export function openCollection(app: GardenApp): (() => void) | undefined {
    if (!EXTRAS || !privateReady(app) || !app.logbookEntries().length) return;
    const book = new Logbook(app);
    book.open();
    book.browse();
    return () => {
        if (book.modalEl.hasClass('is-reading') && book.containerEl.isConnected) book.close();
    };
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

function shelf(parent: HTMLElement, label: string, choices: [string, string][], value: string, change: (key: string) => void) {
    const row = parent.createDiv({ cls: 'logbook-shelf logbook-books', attr: { role: 'group', 'aria-label': label } });
    for (const [key, name] of choices) {
        const book = button(row, '', () => change(key));
        book.createEl('img', { attr: { src: bookUrl, alt: '', draggable: 'false' } });
        book.createSpan({ text: name });
        book.setAttribute('aria-pressed', String(key === value));
    }
    row.onwheel = e => {
        if (e.ctrlKey || !e.deltaY || row.scrollWidth <= row.clientWidth) return;
        e.preventDefault();
        row.scrollLeft += e.deltaY * (e.deltaMode ? 30 : 1);
    };
    return row;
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
    const summary = details.createEl('summary', { text: '⋯', attr: { 'aria-label': 'Menu', title: 'Menu' } });
    details.addEventListener('keydown', e => {
        if (e.key !== 'Escape' || !details.open || isComposing(e)) return;
        e.preventDefault();
        details.open = false;
        summary.focus();
    });
    return details.createDiv('logbook-menu-items');
}

class Logbook extends PrivateModal {
    private view?: BookView;
    private lastTurn = -Infinity;

    private scrollPages(stage: HTMLElement, turn: (step: 1 | -1) => void) {
        stage.onwheel = e => {
            if (e.ctrlKey || e.metaKey || (e.target instanceof Element && e.target.closest('input, textarea'))) return;
            const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
            if (!delta) return;
            e.preventDefault();
            const now = performance.now();
            if (now - this.lastTurn < 320 || (!e.deltaMode && Math.abs(delta) < 4)) return;
            this.lastTurn = now;
            turn(delta > 0 ? 1 : -1);
        };
    }

    constructor(private readonly garden: GardenApp) {
        super(garden);
        this.modalEl.addClass('garden-logbook');
        this.modalEl.addEventListener('logbook-landscape', () => this.view?.resize());
    }

    close() {
        this.view?.dispose();
        this.view = undefined;
        super.close();
    }

    private clear(title: string) {
        this.view?.dispose();
        this.view = undefined;
        this.modalEl.removeClass('is-reading', 'is-empty', 'is-writing');
        this.modalEl.onkeydown = null;
        const el = this.contentEl;
        el.empty();
        this.modalEl.setAttribute('aria-label', title);
        this.modalEl.scrollTop = 0;
        return el;
    }

    private page(title: string, icon?: string) {
        const el = this.clear(title);
        const header = el.createEl('header', { cls: 'logbook-row logbook-head' });
        const head = header.createEl('h2', { text: title, attr: { tabindex: '-1' } });
        if (icon) head.prepend(createEl('img', { attr: { src: icon, alt: '' } }));
        header.createEl('small', { text: 'Private on this device' });
        head.focus();
        return el;
    }

    private cover(projectId?: string) {
        const el = this.clear('Logbook');
        this.modalEl.addClass('is-empty');
        const cover = button(el, '', () => {
            const projects = this.garden.gardenData;
            if (!projects.length) {
                this.close();
                void this.garden.view?.createNewProject();
                return;
            }
            const otherEntries = this.entries().length > 0;
            if (projects.length === 1 && !otherEntries) return this.press(projects[0]);
            const choices: [string, string][] = [];
            if (otherEntries) choices.push(['*', 'All projects']);
            for (const project of projects) {
                choices.push([project.id, clip(project.seed, 55) + (this.garden.isArchived(project) ? ' · Archived' : '')]);
            }
            cover.remove();
            const books = shelf(el, 'Project', choices, projectId ?? '', id => {
                const project = this.garden.gardenData.find(p => p.id === id);
                if (project) this.press(project);
                else this.browse();
            });
            books.querySelector('button')?.focus({ preventScroll: true });
        }, 'logbook-cover');
        cover.setAttribute('aria-label', this.garden.gardenData.length ? 'Press flower' : 'New project');
        cover.createEl('img', { attr: { src: bookUrl, alt: '', draggable: 'false' } });
        cover.focus({ preventScroll: true });
    }

    private actions() {
        return this.contentEl.createDiv('setting-item-control logbook-row logbook-actions');
    }

    private entries() {
        return this.garden.logbookEntries();
    }

    private acceptsKey(event: KeyboardEvent) {
        if (event.defaultPrevented || isComposing(event) || event.altKey) return false;
        const doc = this.modalEl.ownerDocument;
        const dialogs = doc.querySelectorAll('.modal-container, dialog[open]');
        return dialogs[dialogs.length - 1] === this.containerEl && !doc.querySelector('.garden-context-menu, .garden-notifications-panel');
    }

    private harvest() {
        return recordsFrom(readPrivate(this.garden, 'harvest', []), 'harvest');
    }

    private save(key: 'logbook' | 'harvest', entries: Spread[] | Harvest[]) {
        if (writePrivate(this.garden, key, entries)) {
            if (key === 'logbook') this.garden.refreshLogbook();
            return true;
        }
        const error = this.contentEl.querySelector(':scope > [role="alert"]') ?? this.contentEl.createEl('p', { attr: { role: 'alert' } });
        error.setText('Could not save on this device. Check your storage and try again.');
        return false;
    }

    /** Leave the native sprites intact, stacked and alternately flipped just like the garden. */
    private specimen(page: HTMLElement, cutting: Pressing) {
        page.empty();
        drawCutting(page, this.garden, cutting);
        page.createEl('figcaption', { text: plantTypeName(cutting.type) });
    }

    private spread(cutting: Pressing, reading = false) {
        const stage = this.contentEl.createDiv('logbook-stage');
        const viewport = stage.createDiv('logbook-viewport');
        const spread = viewport.createDiv('logbook-spread');
        spread.createEl('img', { cls: 'logbook-ribbon', attr: { src: ribbonUrl, alt: '' } });
        const left = spread.createDiv('logbook-left');
        left.createEl('h3', { text: cutting.title });
        const right = spread.createEl('figure', { cls: 'logbook-right' });
        this.specimen(right, cutting);
        const showFlower = (show: boolean) => viewport.toggleClass('show-flower', show);
        if (!reading) {
            left.addEventListener('focusin', () => showFlower(false));
            let start: PointerEvent | undefined;
            stage.onpointerdown = e => {
                start = e.isPrimary && e.button === 0 ? e : undefined;
            };
            stage.onpointercancel = () => { start = undefined; };
            stage.onpointerup = e => {
                const origin = start;
                start = undefined;
                if (!origin || origin.pointerId !== e.pointerId || viewport.clientWidth >= spread.clientWidth) return;
                const dx = e.clientX - origin.clientX, dy = e.clientY - origin.clientY;
                if (Math.abs(dx) > Math.max(38, Math.abs(dy) * 1.5)) {
                    const editing = left.querySelector<HTMLTextAreaElement>('textarea:focus');
                    if (editing && editing === origin.target) return;
                    editing?.blur();
                    showFlower(dx < 0);
                } else if (Math.hypot(dx, dy) < 10 && !right.hasAttribute('role') && right.contains(origin.target as Node)) showFlower(false);
            };
        }
        showFlower(false);
        return { left, right, showFlower, stage, viewport };
    }

    browse(projectId?: string, year?: string, pageId?: string, direction?: 1 | -1, startOnFlower = !!pageId && direction === -1) {
        const entries = this.entries();
        const projects = this.garden.gardenData;
        const options = new Map(projects.map(p => [p.id, clip(p.seed, 55) + (this.garden.isArchived(p) ? ' · Archived' : '')]));
        for (const { cutting } of entries) {
            if (!options.has(cutting.projectId)) options.set(cutting.projectId, clip(cutting.title, 55));
        }
        // Deleting the last entry for a removed project can also remove its filter.
        if (projectId && !options.has(projectId)) projectId = undefined;
        const books = volumes(entries, projectId);
        const pages = [...books.values()].flat();
        const selected = year && books.has(year) ? year : [...books.keys()][0];
        const target = books.get(selected)?.find(p => p.id === pageId) ?? books.get(selected)?.[0];
        const index = target ? pages.indexOf(target) : 0;
        const page = pages[index];
        const el = this.contentEl;
        if (!page) return this.cover(projectId);
        el.empty();
        this.modalEl.removeClass('is-empty', 'is-writing');
        this.modalEl.onkeydown = null;
        this.modalEl.addClass('is-reading');
        this.modalEl.setAttribute('aria-label', 'Logbook');
        this.modalEl.focus({ preventScroll: true });
        const nav = createDiv('setting-item-control logbook-row logbook-actions');
        const more = menu(nav);
        if (options.size > 1 || projectId) {
            shelf(more, 'Project', [['', 'All projects'], ...options], projectId ?? '', id => this.browse(id || undefined));
        }
        if (books.size > 1) {
            const shelf = more.createDiv({ cls: 'logbook-shelf', attr: { role: 'group', 'aria-label': 'Years' } });
            for (const y of books.keys()) {
                const yearButton = button(shelf, y, () => this.browse(projectId, y, undefined, y < selected ? 1 : -1));
                yearButton.setAttribute('aria-pressed', String(y === selected));
                yearButton.prepend(createEl('img', { attr: { src: bookUrl, alt: '' } }));
            }
        }
        if (page) {
            const { left, stage, viewport, showFlower } = this.spread(page.cutting, true);
            left.createDiv({ cls: 'logbook-note', text: page.note, attr: { tabindex: '0', 'aria-label': 'Memory' } });
            const date = dateText(page.date);
            left.prepend(createEl('time', { text: date, attr: { datetime: page.date } }));
            const footer = left.createEl('footer');
            const mark = drawCutting(footer, this.garden, page.cutting);
            mark.className = 'logbook-mark';
            mark.setAttribute('aria-hidden', 'true');
            footer.createSpan({ text: String(index + 1).padStart(2, '0') });
            const turns = nav.createDiv('logbook-row logbook-turns');
            const turn = (step: 1 | -1) => {
                if (more.parentElement?.hasAttribute('open')) {
                    more.parentElement.removeAttribute('open');
                    return;
                }
                if (this.view?.flipSide(step)) return;
                const to = pages[index + step];
                if (to) this.browse(projectId, to.date.slice(0, 4), to.id, step);
            };
            this.scrollPages(stage, turn);
            const back = button(turns, '‹', () => turn(-1));
            back.setAttribute('aria-label', 'Previous');
            const counter = turns.createSpan({ attr: { 'aria-live': 'polite' } });
            const next = button(turns, '›', () => turn(1));
            next.setAttribute('aria-label', 'Next');
            const edit = () => this.write([page.cutting], projectId, page);
            const jump = (last: boolean) => {
                const target = pages[last ? pages.length - 1 : 0];
                if (target === page) this.view?.flipSide(last ? 1 : -1);
                else this.browse(projectId, target.date.slice(0, 4), target.id, last ? 1 : -1, last);
            };
            const menuEl = more.closest('details')!;
            const summary = menuEl.querySelector('summary')!;
            this.modalEl.onkeydown = event => {
                if (!this.acceptsKey(event) || event.ctrlKey || event.metaKey || (event.shiftKey && event.key !== '+')) return;
                if (event.target instanceof HTMLElement && (event.target.isContentEditable ||
                    event.target.closest('input, textarea, select, [role="textbox"]'))) return;
                const key = event.key.toLowerCase();
                if (menuEl.open && (key !== 'm' || event.target !== summary)) return;
                switch (key) {
                    case 'arrowleft': case 'arrowup': case 'pageup': turn(-1); break;
                    case 'arrowright': case 'arrowdown': case 'pagedown': turn(1); break;
                    case 'home': case 'end': jump(key === 'end'); break;
                    case '+': case '=': this.view?.adjustZoom(1); break;
                    case '-': case '−': this.view?.adjustZoom(-1); break;
                    case '0': this.view?.adjustZoom(0); break;
                    case 'e':
                        if (!event.repeat) {
                            edit();
                            this.contentEl.querySelector('textarea')?.focus();
                        }
                        break;
                    case 'm':
                        if (!event.repeat) {
                            menuEl.open = !menuEl.open;
                            summary.focus();
                        }
                        break;
                    default: return;
                }
                event.preventDefault();
                event.stopPropagation();
            };
            const detail = more.createEl('details', { cls: 'logbook-full' });
            detail.createEl('summary', { text: 'Entry details' });
            detail.ontoggle = () => {
                if (!detail.open || detail.childElementCount > 1) return;
                detail.createEl('small', { text: 'Private on this device' });
                if (page.pressedAt) detail.createEl('p', { text: 'Pressed ' + dateText(page.pressedAt) });
                detail.createEl('h3', { text: page.cutting.title });
                detail.createEl('p', { text: page.note });
                if (page.cutting.result) detail.createEl('p', { text: page.cutting.result });
            };
            button(more, 'Edit entry', edit);
            removeButton(more, 'Delete entry', () => {
                const remaining = replaceRecord(this.entries(), page, true);
                if (this.save('logbook', remaining)) this.browse(projectId, selected);
            });
            el.append(nav);
            this.view ??= new BookView(this.garden);
            this.view.mount(stage, pages, index, direction, turn, (single, flower) => {
                showFlower(single && flower);
                const count = pages.length * (single ? 2 : 1);
                const position = single ? index * 2 + Number(flower) : index;
                turns.hidden = count < 2;
                back.disabled = position === 0;
                next.disabled = position === count - 1;
                counter.setText(String(position + 1) + ' / ' + String(count));
                viewport.setAttribute('aria-label', single ? flower ? 'Flower' : 'Note' : 'Open spread');
            }, startOnFlower);
        }
        const current = projects.find(p => p.id === page.cutting.projectId);
        if (current) {
            button(more, 'Harvest basket', () => this.basket(current, page.cutting.flowerId));
            button(more, 'Press flower', () => this.press(current));
        }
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
        const el = this.clear(entry ? 'Edit entry' : 'New entry');
        this.modalEl.addClass('is-writing');
        const bar = el.createEl('header', { cls: 'logbook-edit-bar' });
        const cancel = () => this.browse(projectId, entry?.date.slice(0, 4), entry?.id);
        const back = button(bar, '×', cancel);
        back.setAttribute('aria-label', 'Cancel');
        bar.setAttribute('aria-label', 'Private on this device');
        this.modalEl.focus({ preventScroll: true });
        const cutting = choices[index];
        const original = this.garden.gardenData.find(p => p.id === projectId);
        const before = original && snapshot(original);
        const { left, right, showFlower, stage } = this.spread(cutting);
        const note = left.createEl('textarea', {
            value: entry?.note ?? '', attr: { 'aria-label': 'Memory', placeholder: 'Write a memory to press this flower…', required: '' },
        });
        const footer = left.createEl('footer');
        const date = dateField(footer, 'Entry date', entry?.date ?? localDate());
        if (!entry) {
            if (choices.length > 1) {
                const cycle = (step: number) => {
                    index = (index + step + choices.length) % choices.length;
                    this.specimen(right, choices[index]);
                    right.setAttribute('aria-label', choices[index].result || plantTypeName(choices[index].type));
                    showFlower(true);
                };
                right.setAttribute('role', 'button');
                right.tabIndex = 0;
                right.setAttribute('aria-label', cutting.result || plantTypeName(cutting.type));
                right.onclick = () => cycle(1);
                right.onkeydown = e => {
                    if (!['Enter', ' ', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
                    e.preventDefault();
                    cycle(e.key === 'ArrowLeft' ? -1 : 1);
                };
                this.scrollPages(stage, cycle);
            }
        }
        const save = button(bar, '✓', () => {
            if (!note.value.trim() || !date.reportValidity()) return;
            const spread: Spread = {
                ...entry,
                id: entry?.id ?? crypto.getRandomValues(new Uint32Array(4)).join('-'),
                cutting: choices[index], date: date.value, note: note.value.trim(),
            };
            const commit = () => this.save('logbook', replaceRecord(this.entries(), spread));
            const read = () => this.browse(projectId, spread.date.slice(0, 4), spread.id);
            const { flowerId, result } = spread.cutting;
            if (entry) {
                if (commit()) read();
                return;
            }
            const confirm = new PrivateModal(this.garden);
            const content = confirm.contentEl;
            content.createEl('h2', { text: 'Press “' + spread.cutting.title + '” permanently?' });
            content.createEl('p', { text: 'The entire plant and all its tasks will disappear from this garden for everyone. The logbook copy stays on this device. This cannot be undone.' });
            const actions = content.createDiv('setting-item-control');
            const keep = button(actions, 'Keep flower', () => confirm.close());
            button(actions, 'Press permanently', () => {
                if (!confirm.containerEl.isConnected) return;
                confirm.close();
                const live = this.garden.gardenData.find(p => p.id === projectId);
                const flower = live?.flowers.find(f => f.id === flowerId);
                if (!live || !sameData(live, before) || (flowerId && (!flower || flower.content !== result || this.garden.pressedPage(live.id, flowerId)))) {
                    el.createEl('p', { text: 'The project changed. Reopen it to continue.', attr: { role: 'alert' } });
                    return;
                }
                spread.project = before;
                spread.pressedAt = new Date().toISOString();
                if (!commit()) return;
                void this.garden.pressProject(live, spread.pressedAt).then(saved => {
                    if (!saved && this.containerEl.isConnected) this.contentEl.createEl('p', {
                        text: 'Archived on this device. Check garden sync.', attr: { role: 'alert' },
                    });
                });
                read();
            }, 'mod-warning');
            confirm.open();
            keep.focus();
        });
        save.setAttribute('aria-label', entry ? 'Done' : 'Press flower');
        if (!entry) save.title = 'Permanently archive the whole plant in your logbook';
        save.disabled = !note.value.trim();
        note.addEventListener('input', () => { save.disabled = !note.value.trim(); });
        this.modalEl.onkeydown = event => {
            if (!this.acceptsKey(event) || event.repeat || event.shiftKey) return;
            if (event.key === 'Enter' && event.ctrlKey !== event.metaKey) {
                event.preventDefault();
                save.click();
            } else if (entry && event.key === 'Escape') {
                event.preventDefault();
                cancel();
            } else if ((event.target === this.modalEl || bar.contains(event.target as Node))
                && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
                event.preventDefault();
                showFlower(event.key === 'ArrowRight');
            }
        };
    }

    basket(project: ProjectData, flowerId?: string, status = '') {
        const saved = this.harvest().filter(h => h.cutting.projectId === project.id);
        const el = this.page('Harvest basket', saved.length ? fullBasketUrl : emptyBasketUrl);
        const choices = new Map(project.flowers.map(f => [f.id, clip(f.content, 60)]));
        for (const h of saved) choices.set(h.id, clip(h.cutting.result, 60) + ' · Saved');
        const id = flowerId && choices.has(flowerId) ? flowerId : [...choices.keys()][0];
        if (!id) {
            el.createEl('p', { text: 'No results yet.' });
            button(this.actions(), 'Press flower', () => this.press(project));
            return;
        }
        const flower = project.flowers.find(f => f.id === id);
        const record = saved.find(h => h.id === id);
        const cutting = record ? { ...record.cutting, flowerId: id } : pressing(this.garden.assetManager, project, flower);
        const row = el.createDiv('logbook-row');
        const results = choices.size > 1 ? shelf(row, 'Selected result', [...choices], id, key => this.basket(project, key)) : null;
        const panel = el.createDiv('logbook-harvest');
        const info = panel.createDiv();
        info.createEl('h3', { text: cutting.title });
        if ((!results || cutting.result.length > 60) && cutting.result !== cutting.title) info.createEl('p', { text: cutting.result });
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
        const page = this.garden.pressedPage(project.id, id);
        if (page) button(more, 'View pressed flower', () => this.browse(project.id, page.date.slice(0, 4), page.id));
        else button(more, 'Logbook', () => this.browse(project.id));
        if (flower) button(more, 'Save seeds', () => { this.close(); saveSeed(this.garden, project, flower); });
        if (record) removeButton(more, 'Remove from basket', () => {
            if (this.save('harvest', replaceRecord(this.harvest(), record, true))) this.basket(project, id);
        });
        const press = page || !flower ? null : button(actions, 'Press flower', () => this.write([cutting], project.id));
        button(actions, record ? 'Save changes' : 'Add to basket', () => {
            if (!date.reportValidity()) return;
            const harvest: Harvest = { id, date: date.value, cutting, people: people.value.trim(), feedback: feedback.value.trim() };
            if (this.save('harvest', replaceRecord(this.harvest(), harvest))) this.basket(project, id, 'Saved.');
        }, 'mod-cta');
        const dirty = () => {
            const changed = people.value !== (record?.people ?? '') || feedback.value !== (record?.feedback ?? '')
                || date.value !== (record?.date ?? localDate());
            notice.setText(changed ? 'Save or discard changes first.' : '');
            if (results) results.inert = changed;
            more.parentElement!.hidden = changed;
            if (press) press.hidden = changed;
            reset.hidden = !changed;
        };
        const reset = button(actions, 'Discard changes', () => this.basket(project, id));
        reset.hidden = true;
        for (const input of [people, feedback, date]) input.addEventListener('input', dirty);
    }
}
