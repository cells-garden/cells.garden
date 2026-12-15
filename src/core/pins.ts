import type { GardenApp } from './app';
import { drawTitle, readTitle } from './bold';
import type { LayerItem, LayerName, ProjectData } from './model';
import { readJson, writeJson } from './store';
import '@fontsource-variable/pixelify-sans';
import './pins.css';

type Point = { x: number; y: number; placedAtZoom?: number; stackWidth?: number };
type Frame = { width: number; height: number; above?: boolean };
type Pin = { projectId: string; itemId: string; collapsed: boolean; anchor?: Point; frame?: Frame; detached?: boolean };
type Cell = { project: ProjectData; item: LayerItem; zone: LayerName };
const ZONES = ['flowers', 'stem', 'roots', 'minerals'] as const;
const SNAP_DISTANCE = 8; // Screen pixels, independent of how far the garden is zoomed.
const TAB_GAP = 2;
const TITLE_HEIGHT = 34;
const LINE_HEIGHT = 24;
const SPACE_AROUND_TITLE = 3 + 170; // Backing above the title and paper below it.
const titleHeight = (height: number) => TITLE_HEIGHT + Math.max(0, Math.floor((height - 4) / LINE_HEIGHT) - 1) * LINE_HEIGHT;

interface SnapTarget {
    pins: Pin[];
    element: HTMLElement;
    left: number;
    top: number;
    bottom: number;
    canPrepend: boolean;
    canAppend: boolean;
    width: number;
    scale: number;
    placedAtZoom: number;
}

function stackKey(point: Point) {
    return [point.x, point.y, point.placedAtZoom, point.stackWidth].join(',');
}

// A loose card anchors its title. Include the paper below it when snapping.
function panelBounds(el: HTMLElement) {
    const { left, top, bottom } = el.getBoundingClientRect();
    const body = el.querySelector<HTMLElement>(':scope > .garden-pin-body:not([hidden])')?.getBoundingClientRect();
    return { left, top: Math.min(top, body?.top ?? top), bottom: Math.max(bottom, body?.bottom ?? bottom) };
}

function nearestEdge(targets: SnapTarget[], left: number, top: number, bottom: number) {
    let best: { target: SnapTarget; above: boolean } | undefined;
    let distance = SNAP_DISTANCE;
    for (const target of targets) {
        const dx = Math.abs(left - target.left);
        if (dx > distance) continue;
        const gap = TAB_GAP * target.scale;
        const above = target.canPrepend ? Math.abs(bottom + gap - target.top) : Infinity;
        const below = target.canAppend ? Math.abs(top - gap - target.bottom) : Infinity;
        const next = Math.max(dx, Math.min(above, below));
        if (next <= distance) {
            distance = next;
            best = { target, above: above < below };
        }
    }
    return best;
}

interface PinActions {
    jump(cell: Cell): void;
    menu(cell: Cell, event: MouseEvent): void;
    unpin(cell: Cell): void;
    rename(cell: Cell, title: ReturnType<typeof readTitle>): void;
}

function button(parent: HTMLElement, cls: string, label: string, text?: string) {
    return parent.createEl('button', { cls, text, attr: { type: 'button', title: label, 'aria-label': label } });
}

function isPoint(value: unknown): value is Point {
    return !!value && typeof value === 'object' && 'x' in value && 'y' in value
        && Number.isFinite(value.x) && Number.isFinite(value.y)
        && (!('placedAtZoom' in value) || (typeof value.placedAtZoom === 'number'
            && Number.isFinite(value.placedAtZoom) && value.placedAtZoom > 0))
        && (!('stackWidth' in value) || (typeof value.stackWidth === 'number'
            && Number.isFinite(value.stackWidth) && value.stackWidth > 0));
}

function isPin(pin: unknown): pin is Pin {
    if (!pin || typeof pin !== 'object' || !('projectId' in pin) || typeof pin.projectId !== 'string'
        || !('itemId' in pin) || typeof pin.itemId !== 'string' || !('collapsed' in pin) || typeof pin.collapsed !== 'boolean') return false;
    if ('anchor' in pin && !isPoint(pin.anchor)) return false;
    if (!('frame' in pin)) return true;
    const frame = pin.frame;
    return !!frame && typeof frame === 'object'
        && (('anchor' in pin && (!('above' in frame) || typeof frame.above === 'boolean')) || isPoint(frame))
        && 'width' in frame && typeof frame.width === 'number' && Number.isFinite(frame.width) && frame.width > 0
        && 'height' in frame && typeof frame.height === 'number' && Number.isFinite(frame.height) && frame.height > 0;
}

/** Positions and folding are personal. Only a note's text is saved with the task. */
export class PinnedNotes {
    private key = '';
    private pins: Pin[] = [];
    private placed = new Map<HTMLElement, Point>();
    private cards = new WeakMap<HTMLElement, Pin>();
    private heldGrip?: HTMLElement;
    private left = 0;
    private horizon = 0;
    private zoom = 1;

    constructor(private app: GardenApp, private actions: PinActions) {}

    /** A redraw would detach the grip and cancel its captured pointer. */
    get holdingGrip(): boolean {
        return !!this.heldGrip?.isConnected;
    }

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

    /** Anchor the whole note to the plant, including the space below its title. */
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
            // outside the zoomed world.
            const pin: Pin = { projectId, itemId, collapsed: false };
            if (preview?.offsetWidth) {
                const style = getComputedStyle(preview);
                const height = titleHeight(parseFloat(style.height));
                const pane = preview.parentElement?.clientHeight ?? 0;
                // Lift the whole note near the lower edge. Its header always
                // stays at the top, even after folding, dragging or stacking.
                const lastTop = pane - height - SPACE_AROUND_TITLE - 8;
                const y = Math.max(0, Math.min(preview.offsetTop, lastTop));
                pin.anchor = this.anchor(preview.offsetLeft, y);
                pin.frame = { width: parseFloat(style.width), height };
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
        layer.setCssProps({ '--pin-gap': TAB_GAP + 'px' });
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
            if (pin.frame && !pin.anchor?.stackWidth) {
                // Upgrade previews saved as offsets in the old fixed pane.
                if (!pin.anchor && isPoint(pin.frame)) {
                    const { x, y, width, height } = pin.frame;
                    pin.anchor = this.anchor(x, y);
                    pin.frame = { width, height, above: y + height / 2 > parent.clientHeight / 2 };
                    changed = true;
                }
                if (!pin.anchor) continue;
                if (pin.frame.above !== undefined) {
                    // Legacy upside-down notes stored the title at the foot of the
                    // paper. Preserve the sheet's location when restoring them.
                    if (pin.frame.above && !pin.collapsed) {
                        pin.anchor.y -= (204 - pin.frame.height) / (pin.anchor.placedAtZoom ?? this.zoom);
                    }
                    pin.frame = { width: pin.frame.width, height: titleHeight(pin.frame.height) };
                    changed = true;
                }
                const card = this.card(layer, cell, pin);
                this.placed.set(card, pin.anchor);
                front ??= card;
            } else {
                // Start a column in the current view when the previous one
                // has panned away. Earlier notes keep their original positions.
                const key = pin.anchor ? stackKey(pin.anchor) : 'new';
                let stack = pin.detached ? undefined : stacks.get(key);
                if (!stack) {
                    stack = layer.createDiv('garden-pin-stack');
                    if (pin.detached) stack.addClass('is-detached');
                    else stacks.set(key, stack);
                    const anchor = pin.anchor ?? this.anchor(stack.offsetLeft, stack.offsetTop);
                    if (anchor.stackWidth) stack.style.width = anchor.stackWidth + 'px';
                    stack.addClass('is-placed');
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

    // Measure the exposed ends once per drag. Hidden and clipped edges must
    // never attract a note, even when a column scrolls beyond the canvas.
    private snapTargets(card: HTMLElement, pane: DOMRect): SnapTarget[] {
        const targets: SnapTarget[] = [];
        for (const [el, point] of this.placed) {
            if (el === card) continue;
            const column = el.hasClass('garden-pin-stack');
            const rows = column ? Array.from(el.querySelectorAll<HTMLElement>('.garden-pin')).filter(row => row !== card) : [el];
            if (!rows.length) continue;
            const first = panelBounds(rows[0]);
            const last = panelBounds(rows[rows.length - 1]);
            const clip = column ? el.getBoundingClientRect() : pane;
            if (first.left < pane.left - 1 || first.left >= pane.right) continue;
            const canPrepend = first.top >= Math.max(clip.top, pane.top) - 1 && first.top < pane.bottom;
            const canAppend = last.bottom <= Math.min(clip.bottom, pane.bottom) + 1 && last.bottom > pane.top;
            if (!canPrepend && !canAppend) continue;
            const placedAtZoom = point.placedAtZoom ?? this.zoom;
            const pins = rows.map(row => this.cards.get(row)!);
            targets.push({
                pins, element: el, left: first.left, top: el.scrollTop ? clip.top : first.top, bottom: last.bottom,
                canPrepend, canAppend, width: el.offsetWidth, scale: this.zoom / placedAtZoom, placedAtZoom,
            });
        }
        return targets;
    }

    /** A tap on the corner unpins. A drag moves only this panel, even if it
     * started inside a scrolling column. No camera movement or cell edits. */
    private enableDragging(layer: HTMLElement, redraw: () => void) {
        layer.addEventListener('pointerdown', start => {
            const grip = (start.target as Element).closest<HTMLElement>('.garden-pin-remove');
            const card = grip?.closest<HTMLElement>('.garden-pin');
            const pin = card && this.cards.get(card);
            if (!grip || !card || !pin || start.button !== 0 || !start.isPrimary || this.holdingGrip) return;
            const stack = card.closest<HTMLElement>('.garden-pin-stack');
            const placedAtZoom = pin.anchor?.placedAtZoom ?? this.zoom;
            const origin = panelBounds(card);
            const title = card.querySelector<HTMLElement>('.garden-pin-head')!.getBoundingClientRect();
            const pane = layer.getBoundingClientRect();
            const targets = this.snapTargets(card, pane);
            const width = card.offsetWidth;
            const { pointerId } = start;
            grip.setPointerCapture(pointerId);
            this.heldGrip = grip;
            let moving: HTMLElement | undefined;
            const move = (e: PointerEvent) => {
                if (e.pointerId !== pointerId) return;
                const dx = e.clientX - start.clientX, dy = e.clientY - start.clientY;
                if (!moving) {
                    if (Math.hypot(dx, dy) < 5) return;
                    // Keep the original in flow and holding the pointer. The
                    // copy shows the destination width and scale before drop.
                    moving = layer.createDiv('garden-pin-stack is-dragging');
                    moving.setAttribute('aria-hidden', 'true');
                    moving.inert = true;
                    const copy = card.cloneNode(true) as HTMLElement;
                    // A loose frame carries its own camera transform. The
                    // drag stack now supplies both position and scale.
                    copy.style.removeProperty('transform');
                    moving.appendChild(copy);
                    card.addClass('is-moving');
                }
                // Always test the raw pointer position, so moving away from a
                // snap releases it immediately without accumulating an offset.
                const edge = nearestEdge(targets, origin.left + dx, origin.top + dy, origin.bottom + dy);
                const scale = edge?.target.scale ?? this.zoom / placedAtZoom;
                moving.style.width = (edge?.target.width ?? width) + 'px';
                const left = edge ? edge.target.left : origin.left + dx;
                const top = !edge ? origin.top + dy : edge.above
                    ? edge.target.top - (moving.offsetHeight + TAB_GAP) * scale
                    : edge.target.bottom + TAB_GAP * scale;
                moving.style.transform = `translate(${left - pane.left}px, ${top - pane.top}px) scale(${scale})`;
                return edge && { ...edge, top };
            };
            const finish = (e: PointerEvent) => {
                if (e.pointerId !== pointerId) return;
                this.heldGrip = undefined;
                grip.removeEventListener('pointermove', move);
                grip.removeEventListener('pointerup', finish);
                grip.removeEventListener('lostpointercapture', finish);
                grip.removeEventListener('pointercancel', finish);
                if (!moving) return;
                const snap = e.type === 'pointerup' ? move(e) : undefined;
                let scrollToEnd: Point | undefined;
                if (e.type === 'pointerup' && stack && snap?.target.element !== stack) {
                    // A free column keeps the other tabs in place. Joined
                    // notes close the gap if pulled out of the middle.
                    const next = card.nextElementSibling;
                    if (next && stack.scrollHeight <= stack.clientHeight && (!pin.anchor?.stackWidth || !card.previousElementSibling)) {
                        const rect = next.getBoundingClientRect();
                        const below = this.anchor(rect.left - pane.left, rect.top - pane.top, placedAtZoom);
                        if (pin.anchor?.stackWidth) below.stackWidth = pin.anchor.stackWidth;
                        for (let sibling: Element | null = next; sibling; sibling = sibling.nextElementSibling) {
                            const other = this.cards.get(sibling as HTMLElement);
                            if (other) other.anchor = below;
                        }
                    }
                }
                if (snap) {
                    const { target, above } = snap;
                    const group = above ? [pin, ...target.pins] : [...target.pins, pin];
                    const anchor = this.anchor(target.left - pane.left, (above ? snap.top : target.top) - pane.top, target.placedAtZoom);
                    anchor.stackWidth = target.width;
                    if (!above) scrollToEnd = anchor;
                    for (const member of group) {
                        member.anchor = anchor;
                        if (member.frame) member.frame.width = target.width;
                        delete member.detached;
                    }
                    this.pins = [...group, ...this.pins.filter(other => !group.includes(other))];
                    this.save();
                } else if (e.type === 'pointerup') {
                    const x = origin.left - pane.left, y = title.top - pane.top;
                    pin.anchor = this.anchor(x + e.clientX - start.clientX, y + e.clientY - start.clientY, placedAtZoom);
                    if (stack) pin.detached = true;
                    // The newly placed panel stays on top even if the grip
                    // lands over a neighbouring note.
                    this.pins = [pin, ...this.pins.filter(other => other !== pin)];
                    this.save();
                }
                // Replacing the grip also prevents a release click from unpinning it.
                redraw();
                if (scrollToEnd) {
                    for (const [el, anchor] of this.placed) if (anchor === scrollToEnd) el.scrollTop = el.scrollHeight;
                }
            };
            grip.addEventListener('pointermove', move);
            grip.addEventListener('pointerup', finish);
            grip.addEventListener('lostpointercapture', finish);
            grip.addEventListener('pointercancel', finish);
        });
    }

    /** A short press folds. A long press ends on release so a touch keyboard
     * can open in the original gesture. A cancelled scroll never edits. */
    private enableRename(button: HTMLButtonElement, cell: Cell) {
        const store = this.app.store;
        const edit = () => {
            if (!button.isConnected || this.app.store !== store) return;
            const editor = createDiv('garden-pin-title is-editing');
            const field = editor.createSpan({
                attr: { role: 'textbox', 'aria-label': 'Edit cell title', contenteditable: 'true', enterkeyhint: 'done' },
            });
            drawTitle(field, cell.item);
            button.replaceWith(editor);
            const original = readTitle(field);
            let cancel = false;
            field.onkeydown = event => {
                event.stopPropagation();
                if (event.isComposing || (event.key !== 'Escape' && event.key !== 'Enter')) return;
                event.preventDefault();
                cancel = event.key === 'Escape';
                field.blur();
                if (button.isConnected) button.focus({ preventScroll: true });
            };
            field.onblur = () => {
                const next = readTitle(field);
                editor.replaceWith(button);
                if (!cancel && next.content && this.app.store === store &&
                    (next.content !== original.content || JSON.stringify(next.bold) !== JSON.stringify(original.bold))) {
                    this.actions.rename(cell, next);
                }
            };
            field.focus({ preventScroll: true });
            field.ownerDocument.getSelection()?.selectAllChildren(field);
        };
        button.title = cell.item.content + ' · Click to fold or expand · Right-click or hold to rename';
        button.setAttribute('aria-keyshortcuts', 'F2');
        button.onkeydown = event => {
            if (event.key !== 'F2') return;
            event.preventDefault();
            edit();
        };
        button.oncontextmenu = event => {
            event.preventDefault();
            event.stopPropagation();
            edit();
        };
        let press: PointerEvent | null = null;
        button.onpointerdown = event => {
            press = event.isPrimary && event.pointerType !== 'mouse' ? event : null;
        };
        button.onpointercancel = () => { press = null; };
        button.onpointermove = event => {
            if (press && Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > 8) press = null;
        };
        button.onpointerup = event => {
            const start = press;
            press = null;
            if (!start || event.pointerId !== start.pointerId || event.timeStamp - start.timeStamp < 450) return;
            event.preventDefault();
            edit();
        };
    }

    private card(parent: HTMLElement, cell: Cell, pin: Pin) {
        const { item, project, zone } = cell;
        const card = parent.createEl('article', { cls: 'garden-pin' });
        this.cards.set(card, pin);
        card.dataset.id = item.id;
        if (pin.frame) {
            card.addClass('has-frame');
            card.setCssProps({
                '--pin-width': pin.frame.width + 'px',
                '--pin-height': pin.frame.height + 'px',
                '--pin-lines': String(Math.max(1, Math.floor((pin.frame.height - 4) / 24))),
            });
        }
        const head = card.createDiv('garden-pin-head');
        const close = button(head, 'garden-pin-remove', 'Unpin ' + item.content);
        close.title = 'Drag to move or stack · click to unpin';
        close.setAttribute('aria-description', 'Drag above or below another note to stack them. Drag away to separate.');
        // A fast drag inside a scrolling stack must not start a fling that
        // consumes the next tap. The note body still scrolls normally.
        close.addEventListener('touchmove', event => {
            if (event.cancelable && card.hasClass('is-moving')) event.preventDefault();
        }, { passive: false });
        close.onclick = () => this.actions.unpin(cell);
        const title = button(head, 'garden-pin-title', item.content);
        drawTitle(title.createSpan(), item);
        this.enableRename(title, cell);
        const jump = button(head, 'garden-pin-jump', 'Show in board · ' + project.seed);
        jump.onclick = () => this.actions.jump(cell);
        const body = card.createDiv('garden-pin-body');
        const fold = () => {
            title.setAttribute('aria-expanded', String(!pin.collapsed));
            card.toggleClass('is-folded', pin.collapsed);
            body.hidden = pin.collapsed;
        };
        fold();
        title.onclick = () => {
            pin.collapsed = !pin.collapsed;
            fold();
            this.save();
        };
        card.oncontextmenu = event => {
            if ((event.target as Element).closest('textarea, [contenteditable=true]')) return;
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
            card.toggleClass('is-checklist', lines.some(line => /^- \[[ xX]\] /.test(line)));
            const paper = body.createDiv('garden-pin-paper');
            for (const [index, line] of lines.entries()) {
                const task = /^- \[([ xX])\] (.*)$/.exec(line);
                if (task) {
                    const label = paper.createEl('label');
                    const box = label.createEl('input', { type: 'checkbox' });
                    box.checked = task[1] !== ' ';
                    label.createSpan({ text: task[2] });
                    box.onchange = () => {
                        lines[index] = (box.checked ? '- [x] ' : '- [ ] ') + task[2];
                        note = lines.join('\n');
                        save(note);
                    };
                } else if (note) {
                    paper.createDiv({ text: line.replace(/^- /, '• ') || '\u00a0' });
                }
            }
            const edit = note ? 'Edit note' : 'Add a note';
            const action = button(body, 'garden-pin-edit', edit);
            paper.title = edit;
            paper.onclick = event => {
                if ((event.target as Element).closest('label, input') || paper.ownerDocument.getSelection()?.isCollapsed === false) return;
                action.click();
            };
            action.onclick = () => {
                body.empty();
                const field = body.createDiv('garden-pin-paper').createEl('textarea', {
                    cls: 'is-editing',
                    attr: { 'aria-label': 'Note for ' + item.content, placeholder: 'Write a note…\n- [ ] add a task\n- add a bullet' },
                });
                field.value = note;
                button(body, 'garden-pin-edit', 'Done', 'Done').onclick = () => field.blur();
                body.createEl('small', { text: 'Visible to everyone who can see this cell.' });
                // Obsidian can consume Ctrl+Enter before it reaches the field.
                // A handled keydown removes the editor, so only a missed one
                // needs the corresponding keyup.
                const finish = (event: KeyboardEvent) => {
                    if (event.isComposing) return;
                    if (event.key === 'Escape') field.value = note;
                    else if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
                    event.stopPropagation();
                    event.preventDefault();
                    field.blur();
                };
                field.onkeydown = finish;
                field.onkeyup = finish;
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
