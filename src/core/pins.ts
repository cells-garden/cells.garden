import type { GardenApp } from './app';
import { ICONS, setIcon } from './icons';
import type { LayerItem, LayerName, ProjectData } from './model';
import { readJson, writeJson } from './store';
import { zoneIcon } from './zone-icons';
import '@fontsource-variable/pixelify-sans';
import './pins.css';

type Point = { x: number; y: number; placedAtZoom?: number };
type Frame = { width: number; height: number; above: boolean };
type Pin = { projectId: string; itemId: string; collapsed: boolean; anchor?: Point; frame?: Frame; detached?: boolean };
type Cell = { project: ProjectData; item: LayerItem; zone: LayerName };
const ZONES = ['flowers', 'stem', 'roots', 'minerals'] as const;

interface PinActions {
    jump(cell: Cell): void;
    menu(cell: Cell, event: MouseEvent): void;
    unpin(cell: Cell): void;
}

function button(parent: HTMLElement, cls: string, label: string, text?: string) {
    return parent.createEl('button', { cls, text, attr: { type: 'button', title: label, 'aria-label': label } });
}

function isPoint(value: unknown): value is Point {
    return !!value && typeof value === 'object' && 'x' in value && 'y' in value
        && Number.isFinite(value.x) && Number.isFinite(value.y)
        && (!('placedAtZoom' in value) || (typeof value.placedAtZoom === 'number'
            && Number.isFinite(value.placedAtZoom) && value.placedAtZoom > 0));
}

function isPin(pin: unknown): pin is Pin {
    if (!pin || typeof pin !== 'object' || !('projectId' in pin) || typeof pin.projectId !== 'string'
        || !('itemId' in pin) || typeof pin.itemId !== 'string' || !('collapsed' in pin) || typeof pin.collapsed !== 'boolean') return false;
    if ('anchor' in pin && !isPoint(pin.anchor)) return false;
    if (!('frame' in pin)) return true;
    const frame = pin.frame;
    return !!frame && typeof frame === 'object'
        && (('anchor' in pin && 'above' in frame && typeof frame.above === 'boolean') || isPoint(frame))
        && 'width' in frame && typeof frame.width === 'number' && Number.isFinite(frame.width) && frame.width > 0
        && 'height' in frame && typeof frame.height === 'number' && Number.isFinite(frame.height) && frame.height > 0;
}

/** Positions and folding are personal. Only a note's text is saved with the task. */
export class PinnedNotes {
    private key = '';
    private pins: Pin[] = [];
    private placed = new Map<HTMLElement, Point>();
    private cards = new WeakMap<HTMLElement, Pin>();
    private left = 0;
    private horizon = 0;
    private zoom = 1;

    constructor(private app: GardenApp, private actions: PinActions) {}

    private load() {
        const key = this.app.store.key + '/pins';
        if (key === this.key) return;
        this.key = key;
        const saved = readJson<unknown>(key);
        this.pins = Array.isArray(saved) ? saved.filter(isPin) : [];
    }

    private save() {
        writeJson(this.key, this.pins.length ? this.pins : null);
    }

    has(projectId: string, itemId: string) {
        this.load();
        return this.pins.some(pin => pin.projectId === projectId && pin.itemId === itemId);
    }

    // Measure height from the soil. Growing a taller plant can extend the sky
    // without changing where a note belongs in the garden.
    private anchor(x: number, y: number, placedAtZoom = this.zoom): Point {
        return { x: (x - this.left) / this.zoom, y: (y - this.horizon) / this.zoom, placedAtZoom };
    }

    /** A new tab replaces the preview at exactly its size, then zooms with the plant. */
    move(left: number, horizon: number, zoom: number) {
        this.left = left;
        this.horizon = horizon;
        this.zoom = zoom;
        for (const [el, point] of this.placed) {
            const scale = zoom / (point.placedAtZoom ?? zoom);
            el.style.transform = `translate(${left + point.x * zoom}px, ${horizon + point.y * zoom}px) scale(${scale})`;
        }
    }

    private visibleStack() {
        for (const [el, point] of this.placed) {
            if (!el.hasClass('garden-pin-stack') || el.hasClass('is-detached')) continue;
            const pane = el.parentElement?.getBoundingClientRect();
            const rect = el.getBoundingClientRect();
            if (pane && rect.left >= pane.left && rect.right <= pane.right &&
                rect.top >= pane.top && rect.top + 44 * this.zoom / (point.placedAtZoom ?? this.zoom) <= pane.bottom) return point;
        }
    }

    toggle(projectId: string, itemId: string, preview: HTMLElement | null) {
        if (this.has(projectId, itemId)) {
            this.pins = this.pins.filter(pin => pin.projectId !== projectId || pin.itemId !== itemId);
        } else {
            // The preview and the pins share the pane's origin. Both are
            // outside the zoomed world, even when pan view lifts the pane.
            const pin: Pin = { projectId, itemId, collapsed: false };
            if (preview?.offsetWidth) {
                const style = getComputedStyle(preview);
                const y = preview.offsetTop;
                pin.anchor = this.anchor(preview.offsetLeft, y);
                const height = parseFloat(style.height);
                const below = (preview.parentElement?.clientHeight ?? 0) - y - height;
                pin.frame = { width: parseFloat(style.width), height, above: below < 316 && y > below };
            } else {
                pin.anchor = this.visibleStack();
            }
            this.pins.unshift(pin);
        }
        this.save();
    }

    render(parent: HTMLElement, shown: ProjectData[]) {
        const previous = parent.querySelector('.garden-pins');
        const scroll = new Map(Array.from(this.placed, ([el, point]) => [point, el.scrollTop]));
        previous?.remove();
        this.placed.clear();
        this.load();
        if (!this.pins.length) return;

        // A cell can move between plants. Vault imports can also repeat ids,
        // so prefer its own plant and only follow an unambiguous move.
        const byId = new Map(this.pins.map(pin => [pin.itemId, [] as Cell[]]));
        for (const project of this.app.gardenData) {
            for (const zone of ZONES) {
                for (const item of project[zone]) {
                    byId.get(item.id)?.push({ project, item, zone });
                }
            }
        }
        const layer = parent.createEl('aside', { cls: 'garden-pins', attr: { 'aria-label': 'Pinned cells' } });
        const stacks = new Map<string, HTMLElement>();
        let front: Element | null = null;
        const raise = (event: Event) => {
            const target = (event.target as Element).closest('.garden-pins > *');
            if (!target || target === front) return;
            front?.removeClass('is-front');
            front = target;
            front.addClass('is-front');
        };
        layer.addEventListener('pointerdown', raise);
        layer.addEventListener('focusin', raise);
        let changed = false;
        for (const pin of this.pins) {
            const matches = byId.get(pin.itemId);
            if (!matches) continue;
            const cell = matches.find(c => c.project.id === pin.projectId) ?? (matches.length === 1 ? matches[0] : null);
            if (!cell) continue;
            if (pin.projectId !== cell.project.id) {
                changed = true;
                // Two imported cells can share an id. If one disappears,
                // keep the surviving cell's own pin and fold state.
                if (this.has(cell.project.id, pin.itemId)) {
                    this.pins = this.pins.filter(other => other !== pin);
                    continue;
                }
                pin.projectId = cell.project.id;
            }
            if (!shown.includes(cell.project)) continue;
            // Older positions were saved without a scale. Keep their size on first open.
            if (pin.anchor && pin.anchor.placedAtZoom === undefined) {
                pin.anchor.placedAtZoom = this.zoom;
                changed = true;
            }
            if (pin.frame) {
                // Upgrade previews saved as offsets in the old fixed pane.
                if (!pin.anchor && isPoint(pin.frame)) {
                    const { x, y, width, height } = pin.frame;
                    pin.anchor = this.anchor(x, y);
                    pin.frame = { width, height, above: y + height / 2 > parent.clientHeight / 2 };
                    changed = true;
                }
                if (!pin.anchor) continue;
                const card = this.card(layer, cell, pin);
                this.placed.set(card, pin.anchor);
                front ??= card;
            } else {
                // Start a column in the current view when the previous one
                // has panned away. Earlier notes keep their original positions.
                const key = pin.anchor ? `${pin.anchor.x},${pin.anchor.y},${pin.anchor.placedAtZoom}` : 'new';
                let stack = pin.detached ? undefined : stacks.get(key);
                if (!stack) {
                    stack = layer.createDiv('garden-pin-stack');
                    if (pin.detached) stack.addClass('is-detached');
                    else stacks.set(key, stack);
                    const anchor = pin.anchor ?? this.anchor(stack.offsetLeft, stack.offsetTop);
                    stack.setCssStyles({ left: '0px', top: '0px' });
                    this.placed.set(stack, anchor);
                }
                if (!pin.anchor) {
                    pin.anchor = this.placed.get(stack);
                    changed = true;
                }
                this.card(stack, cell, pin);
                front ??= stack;
            }
        }
        front?.addClass('is-front');
        if (changed) this.save();
        for (const [el, point] of this.placed) el.scrollTop = scroll.get(point) ?? 0;
        if (!layer.childElementCount) layer.remove();
        this.move(this.left, this.horizon, this.zoom);
        this.enableDragging(layer, () => this.render(parent, shown));
    }

    /** A tap on the corner unpins. A drag moves only this panel, even if it
     * started inside a scrolling column. No camera movement or cell edits. */
    private enableDragging(layer: HTMLElement, redraw: () => void) {
        layer.addEventListener('pointerdown', start => {
            const grip = (start.target as Element).closest<HTMLElement>('.garden-pin-remove');
            const card = grip?.closest<HTMLElement>('.garden-pin');
            const pin = card && this.cards.get(card);
            if (!grip || !card || !pin || start.button !== 0 || !start.isPrimary) return;
            const stack = card.closest<HTMLElement>('.garden-pin-stack');
            const placedAtZoom = pin.anchor?.placedAtZoom ?? this.zoom;
            const origin = card.getBoundingClientRect();
            const pane = layer.getBoundingClientRect();
            const x = origin.left - pane.left, y = origin.top - pane.top;
            const { pointerId } = start;
            grip.setPointerCapture(pointerId);
            let moving: HTMLElement | undefined;
            const move = (e: PointerEvent) => {
                if (e.pointerId !== pointerId) return;
                const dx = e.clientX - start.clientX, dy = e.clientY - start.clientY;
                if (!moving) {
                    if (Math.hypot(dx, dy) < 5) return;
                    moving = card;
                    if (stack) {
                        // Keep the original in flow and holding the pointer
                        // while the moving copy clears the column's clipping.
                        moving = stack.cloneNode(false) as HTMLElement;
                        moving.setAttribute('aria-hidden', 'true');
                        moving.appendChild(card.cloneNode(true));
                        moving.style.transform = `translate(${x}px, ${y}px) scale(${this.zoom / placedAtZoom})`;
                        layer.appendChild(moving);
                        card.addClass('is-moving');
                    }
                }
                moving.style.translate = `${dx}px ${dy}px`;
            };
            const finish = (e: PointerEvent) => {
                if (e.pointerId !== pointerId) return;
                grip.removeEventListener('pointermove', move);
                grip.removeEventListener('pointerup', finish);
                grip.removeEventListener('lostpointercapture', finish);
                grip.removeEventListener('pointercancel', finish);
                if (!moving) return;
                if (e.type === 'pointerup') {
                    // Keep the remaining tabs in place when pulling a card
                    // out of the middle of a column that fits on screen.
                    const next = card.nextElementSibling;
                    if (stack && next && stack.scrollHeight <= stack.clientHeight) {
                        const rect = next.getBoundingClientRect();
                        const below = this.anchor(rect.left - pane.left, rect.top - pane.top, placedAtZoom);
                        for (let sibling: Element | null = next; sibling; sibling = sibling.nextElementSibling) {
                            const other = this.cards.get(sibling as HTMLElement);
                            if (other) other.anchor = below;
                        }
                    }
                    pin.anchor = this.anchor(x + e.clientX - start.clientX, y + e.clientY - start.clientY, placedAtZoom);
                    if (stack) pin.detached = true;
                    // The newly placed panel stays on top even if the grip
                    // lands over a neighbouring note.
                    this.pins = [pin, ...this.pins.filter(other => other !== pin)];
                    this.save();
                }
                // Replacing the grip also prevents a release click from unpinning it.
                redraw();
            };
            grip.addEventListener('pointermove', move);
            grip.addEventListener('pointerup', finish);
            grip.addEventListener('lostpointercapture', finish);
            grip.addEventListener('pointercancel', finish);
        });
    }

    private card(parent: HTMLElement, cell: Cell, pin: Pin) {
        const { item, project, zone } = cell;
        const card = parent.createEl('article', { cls: 'garden-pin' });
        this.cards.set(card, pin);
        card.dataset.id = item.id;
        if (pin.frame) {
            card.toggleClass('opens-above', pin.frame.above);
            card.setCssStyles({ width: pin.frame.width + 'px', height: pin.frame.height + 'px' });
            card.setCssProps({ '--pin-lines': String(Math.max(1, Math.floor((pin.frame.height - 6) / 18))) });
        }
        const head = card.createDiv('garden-pin-head');
        const close = button(head, 'garden-pin-remove', 'Unpin ' + item.content);
        close.title = 'Drag to move · click to unpin';
        close.setAttribute('aria-description', 'Drag to move this note.');
        setIcon(close, ICONS.close);
        zoneIcon(close, zone);
        close.onclick = () => this.actions.unpin(cell);
        const title = button(head, 'garden-pin-title', item.content);
        title.createSpan({ text: item.content });
        const jump = button(head, 'garden-pin-jump', 'Show in board · ' + project.seed);
        jump.onclick = () => this.actions.jump(cell);
        const body = card.createDiv('garden-pin-body');
        const fold = () => {
            title.setAttribute('aria-expanded', String(!pin.collapsed));
            body.hidden = pin.collapsed;
        };
        fold();
        title.onclick = () => {
            pin.collapsed = !pin.collapsed;
            fold();
            this.save();
        };
        card.oncontextmenu = event => {
            if ((event.target as Element).closest('textarea')) return;
            event.preventDefault();
            this.actions.menu(cell, event);
        };

        // Sync may have moved the task to another zone while the editor was open.
        const store = this.app.store;
        const save = (value: string) => {
            if (this.app.store !== store) return;
            const plant = this.app.gardenData.find(p => p.id === project.id);
            if (!plant) return;
            const live = plant[zone].find(i => i.id === item.id)
                ?? ZONES.flatMap(key => plant[key]).find(i => i.id === item.id);
            if (!live || value === (live.note ?? '')) return;
            if (value) live.note = value;
            else delete live.note;
            void this.app.saveGardenData();
        };
        let note = typeof item.note === 'string' ? item.note : '';
        const show = () => {
            body.empty();
            const lines = note.split('\n');
            for (const [index, line] of lines.entries()) {
                const task = /^- \[([ xX])\] (.*)$/.exec(line);
                if (task) {
                    const label = body.createEl('label');
                    const box = label.createEl('input', { type: 'checkbox' });
                    box.checked = task[1] !== ' ';
                    label.createSpan({ text: task[2] });
                    box.onchange = () => {
                        lines[index] = (box.checked ? '- [x] ' : '- [ ] ') + task[2];
                        note = lines.join('\n');
                        save(note);
                    };
                } else if (note) {
                    body.createDiv({ text: line.replace(/^- /, '• ') || '\u00a0' });
                }
            }
            const edit = note ? 'Edit note' : 'Add a note';
            button(body, 'garden-pin-edit', edit, note ? 'Edit' : edit).onclick = () => {
                body.empty();
                const field = body.createEl('textarea', {
                    cls: 'is-editing',
                    attr: { 'aria-label': 'Note for ' + item.content, placeholder: 'Write a note…\n- [ ] add a task\n- add a bullet' },
                });
                field.value = note;
                button(body, 'garden-pin-edit', 'Done', 'Done').onclick = () => field.blur();
                body.createEl('small', { text: 'Visible to everyone who can see this cell.' });
                field.onkeydown = event => {
                    if (event.key === 'Escape') {
                        event.stopPropagation();
                        field.value = note;
                        field.blur();
                    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) field.blur();
                };
                field.onblur = () => {
                    if (field.value !== note) {
                        note = field.value.trim();
                        save(note);
                    }
                    show();
                };
                field.focus();
            };
        };
        show();
        return card;
    }
}
