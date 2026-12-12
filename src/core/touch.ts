import { EXTRAS } from './extras';
import { WEB_PUSH } from './web-push';

/**
 * Touch for Max's garden view, without changing it.
 *
 * The view was written for a mouse: double-click edits a cell, right-click opens
 * a menu, and the divider drags with mousedown/mousemove. iOS sends none of
 * those for a finger. This adapter listens for touch on the host and hands the
 * view the mouse events it already understands:
 *
 *  - tap a cell that is already selected: dblclick (edit)
 *  - tap two cells in one list: select through them. Two fingers on one cell toggle it.
 *  - hold a cell or seed and let go without moving: contextmenu (menu)
 *  - drag the divider: mousedown on it, then mousemove / mouseup on window
 *
 * A hold that moves is left to Sortable, which picks the cell up after its
 * touch delay; a swipe scrolls the board as usual. The chip a tapped plant part
 * shows with the board hidden is a cell too, selected while it is pinned.
 */

const CELL = '.garden-item, .seed-content, .garden-peek-chip';
/** How long a finger rests on a cell (or, in the garden, a plant part) for its menu. */
export const HOLD_MS = 450;
const MOVE_TOLERANCE = 8;
const boardGestures = EXTRAS && WEB_PUSH;
const editing = 'input, textarea, select, [contenteditable="true"], .is-editing, .is-draft';
const dragging = '.sortable-ghost, .sortable-column-ghost, .sortable-fallback';

function mouse(type: string, touch: Touch, target: EventTarget, extra: MouseEventInit = {}, cancelled = false) {
    const init: MouseEventInit = {
        bubbles: true,
        cancelable: true,
        clientX: touch.clientX,
        clientY: touch.clientY,
        screenX: touch.screenX,
        screenY: touch.screenY,
        button: type === 'contextmenu' ? 2 : 0,
        ...extra,
    };
    const event = new MouseEvent(type, init);
    if (cancelled) event.preventDefault();
    target.dispatchEvent(event);
}

// Only direct, saved cells in the same list can form a range. Keep the actual
// nodes so a redraw during a tap cannot select a replacement with the same ID.
function boardPair(host: HTMLElement, event: TouchEvent, firstAt: number | undefined) {
    const [a, b] = Array.from(event.touches);
    const cell = (touch: Touch) => touch.target instanceof Element && !touch.target.closest(editing)
        ? touch.target.closest<HTMLElement>('.kanban-list > .garden-item[data-id]') : null;
    const from = cell(a);
    const to = cell(b);
    if (!from || !to || !host.contains(from) || !host.contains(to) || host.querySelector(dragging)) return;
    const list = from.parentElement;
    const doc = host.ownerDocument;
    const now = Date.now();
    const began = firstAt ?? (event.changedTouches.length === 2 ? now : 0);
    const scale = doc.defaultView?.visualViewport?.scale;
    const blocked = () => doc.activeElement?.closest(editing) ||
        host.querySelector(dragging + ', .sortable-chosen, .is-editing, .is-draft');
    let valid = event.touches.length === 2 && list === to.parentElement && !blocked() && now - began < 150;
    return {
        cancel() { valid = false; },
        track(touches: TouchList) {
            for (const finger of Array.from(touches)) {
                const start = finger.identifier === a.identifier ? a : b;
                if (start.identifier !== finger.identifier ||
                    Math.hypot(finger.clientX - start.clientX, finger.clientY - start.clientY) >= MOVE_TOLERANCE) valid = false;
            }
        },
        select() {
            // End before the board's 250 ms drag delay. A pinch or a change
            // in browser scale must never count as a two-finger tap.
            if (!valid || Date.now() - began >= 240 || scale !== doc.defaultView?.visualViewport?.scale || blocked() ||
                !list?.isConnected || from.parentElement !== list || to.parentElement !== list) return;
            if (from === to) mouse('click', a, from, { ctrlKey: true });
            else {
                mouse('click', a, from);
                mouse('click', b, to, { shiftKey: true });
            }
        },
    };
}

export function installTouchAdapter(host: HTMLElement): void {
    let start: { x: number; y: number; t: number; cell: HTMLElement | null; wasSelected: boolean } | null = null;
    let pair: ReturnType<typeof boardPair>;
    let resizing = false;
    let resizeTouch: Touch | null = null;
    const finishResize = (cancelled = false) => {
        if (resizing && resizeTouch) mouse('mouseup', resizeTouch, window, {}, cancelled);
        resizing = false;
        resizeTouch = null;
    };

    const onStart = (e: TouchEvent) => {
        if (e.touches.length !== 1) {
            if (boardGestures && e.touches.length > 1) {
                if (pair) pair.cancel();
                else pair = boardPair(host, e, start?.t);
            }
            finishResize(true);
            start = null;
            return;
        }
        pair = undefined;
        const touch = e.touches[0];
        const target = e.target as HTMLElement;

        const resizer = target.closest<HTMLElement>('.garden-resizer');
        if (resizer) {
            e.preventDefault();
            resizing = true;
            resizeTouch = touch;
            start = null;
            mouse('mousedown', touch, resizer);
            return;
        }

        const cell = target.closest<HTMLElement>(CELL);
        if (cell?.classList.contains('is-editing') || target.closest('.garden-peek-pin')) {
            start = null; // typing: leave the caret alone
            return;
        }
        start = { x: touch.clientX, y: touch.clientY, t: Date.now(), cell, wasSelected: !!cell?.classList.contains('is-selected') };
    };

    const onMove = (e: TouchEvent) => {
        if (pair) {
            pair.track(e.touches);
            e.stopPropagation();
            return;
        }
        const touch = e.touches[0];
        if (!touch) return;
        if (resizing) {
            resizeTouch = touch;
            e.preventDefault();
            mouse('mousemove', touch, window);
            return;
        }
        if (start && Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > MOVE_TOLERANCE) start = null;
    };

    const onEnd = (e: TouchEvent) => {
        if (pair) {
            if (e.cancelable) e.preventDefault();
            pair.track(e.changedTouches);
            if (e.touches.length) return;
            const finished = pair;
            pair = undefined;
            finished.select();
            return;
        }
        const touch = e.changedTouches[0];
        if (resizing) {
            if (touch) resizeTouch = touch;
            finishResize();
            return;
        }
        const s = start;
        start = null;
        if (!s || !s.cell || !touch || !s.cell.isConnected) return;
        // A drag that Sortable moved is not a tap or a hold. (A hold alone only marks the
        // cell chosen; the ghost appears once it actually moves.)
        if (document.querySelector(dragging)) return;

        const held = Date.now() - s.t;
        if (held >= HOLD_MS) {
            e.preventDefault();
            mouse('contextmenu', touch, s.cell);
        } else if (s.wasSelected) {
            e.preventDefault();
            mouse('dblclick', touch, s.cell, { detail: 2 });
        }
    };

    const onCancel = () => {
        pair = undefined;
        start = null;
        finishResize(true);
    };

    host.addEventListener('touchstart', onStart, { passive: false });
    host.addEventListener('touchmove', onMove, { passive: false });
    host.addEventListener('touchend', onEnd, { passive: false });
    host.addEventListener('touchcancel', onCancel);
    if (boardGestures) {
        // Sortable listens for movement on the document. Keep two fingers
        // from starting a drag while still delivering its pointerup/cancel.
        host.addEventListener('pointermove', e => {
            if (pair && e.pointerType === 'touch') e.stopPropagation();
        });
        host.addEventListener('contextmenu', e => {
            if (pair) { e.preventDefault(); e.stopPropagation(); }
        }, true);
    }
    // iOS shows its own callout on a long press of text; the menu above replaces it.
    const noCallout = (e: Event) => {
        const cell = (e.target as HTMLElement).closest?.(CELL);
        if (cell && !cell.classList.contains('is-editing')) e.preventDefault();
    };
    host.addEventListener('selectstart', noCallout);
}
