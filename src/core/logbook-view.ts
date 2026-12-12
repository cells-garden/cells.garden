import type { GardenApp } from './app';
import type { Spread } from './logbook-data';
import { bookWidth, createBookMesh } from './logbook-mesh';
import { surface } from './logbook-surface';

type Direction = 1 | -1;
type Sheet = { index: number; texture: HTMLCanvasElement };
type Turn = {
    from: Sheet;
    to: Sheet;
    next?: Sheet;
    direction: Direction;
    progress: number;
    following: number;
};
const rest = { pitch: .11, yaw: -.035, roll: -.015 };
const leafDelay = .32;
const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const limit = (value: number, max: number) => Math.min(max, Math.max(-max, value));
const magnification = (value: number) => Math.min(3.5, Math.max(1, value));

// Keep the spread in reach, gradually recentering as it returns to fit.
function constrain(zoom: number, x: number, y: number) {
    return {
        x: limit(x, Math.min(1.1 * (zoom - 1), .5 - .27 / zoom)),
        y: limit(y, Math.min(.33 * (zoom - 1), .27 - .19 / zoom)),
    };
}

/** One rendering context per open reader. The GPU is idle between gestures. */
export class BookView {
    private stage?: HTMLElement;
    private readonly canvas = createEl('canvas');
    private mesh?: ReturnType<typeof createBookMesh>;
    private current?: Sheet;
    private destination?: Sheet;
    private turn?: Turn;
    private pages: Spread[] = [];
    private index = 0;
    private motion?: Direction;
    private update?: (single: boolean, flower: boolean) => void;
    private readonly observer = new ResizeObserver(() => this.resize());
    private single = false;
    private flower = false;
    private frame = 0;
    private pan = { x: 0, y: 0 };
    private zoom = 1;
    private targetZoom = 1;
    private pitch = rest.pitch;
    private yaw = rest.yaw;
    private roll = rest.roll;
    private loading?: symbol;
    private cancelTouches?: () => void;

    constructor(private readonly garden: GardenApp) {
        this.canvas.className = 'logbook-mesh';
        this.canvas.setAttribute('aria-hidden', 'true');
        this.canvas.hidden = true;
        this.canvas.addEventListener('webglcontextlost', event => {
            event.preventDefault();
            this.mesh = null;
            this.fallback();
        });
        this.canvas.addEventListener('webglcontextrestored', () => {
            if (!this.stage) return;
            this.mesh = undefined;
            this.resize();
        });
    }

    mount(stage: HTMLElement, pages: Spread[], index: number, motion: Direction | undefined, turn: (step: Direction) => void,
        update: (single: boolean, flower: boolean) => void, startOnFlower: boolean) {
        this.observer.disconnect();
        cancelAnimationFrame(this.frame);
        this.cancelTouches?.();
        this.stage = stage;
        this.update = update;
        this.pages = pages;
        this.index = index;
        this.motion = motion;
        this.loading = undefined;
        this.flower = startOnFlower;
        stage.append(this.canvas);
        this.observer.observe(stage);
        this.bindGestures(stage, turn);
        this.resize();
    }

    private bindGestures(stage: HTMLElement, turn: (step: Direction) => void) {
        const pointers = new Map<number, PointerEvent>();
        let start: PointerEvent | undefined;
        let pinch: { distance: number; zoom: number; x: number; y: number } | undefined;
        let moved = false;
        const pair = () => {
            const [a, b] = pointers.values();
            const box = stage.getBoundingClientRect();
            const width = bookWidth(box.width, box.height);
            return {
                x: ((a.clientX + b.clientX - box.width) / 2 - box.left) / width,
                y: ((a.clientY + b.clientY - box.height) / 2 - box.top) / width,
                distance: Math.max(12, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
            };
        };
        this.cancelTouches = () => {
            pointers.clear();
            pinch = start = undefined;
            moved = true;
        };
        stage.onpointerdown = e => {
            if (e.button !== 0) return;
            pointers.set(e.pointerId, e);
            if (pointers.size === 1 && e.isPrimary) {
                start = e;
                moved = false;
                if (e.pointerType === 'mouse' && e.target === this.canvas) stage.setPointerCapture(e.pointerId);
                return;
            }
            start = undefined;
            moved = true;
            if (pointers.size !== 2 || this.canvas.hidden || stage.hasClass('is-turning') ||
                stage.parentElement?.querySelector('.logbook-menu[open]')) return;
            cancelAnimationFrame(this.frame);
            this.targetZoom = this.zoom;
            stage.toggleClass('is-zoomed', this.zoom > 1);
            const { distance, x, y } = pair();
            pinch = { distance, zoom: this.zoom, x: this.pan.x + x / this.zoom, y: this.pan.y + y / this.zoom };
        };
        stage.onpointermove = e => {
            if (!pointers.has(e.pointerId)) return;
            pointers.set(e.pointerId, e);
            if (!pinch || pointers.size !== 2) return;
            const { distance, x, y } = pair();
            this.zoom = this.targetZoom = magnification(pinch.zoom * distance / pinch.distance);
            this.pan = constrain(this.zoom, pinch.x - x / this.zoom, pinch.y - y / this.zoom);
            stage.toggleClass('is-zoomed', this.zoom > 1);
            cancelAnimationFrame(this.frame);
            this.frame = window.requestAnimationFrame(() => this.draw(1, 1));
        };
        const release = (e: PointerEvent) => {
            if (!pointers.delete(e.pointerId)) return;
            const origin = start;
            start = undefined;
            if (pinch) {
                pinch = undefined;
                if (this.zoom < 1.04) this.moveTo(1);
            }
            return origin;
        };
        stage.onpointercancel = stage.onlostpointercapture = e => {
            if (!pointers.has(e.pointerId)) return;
            moved = true;
            release(e);
        };
        stage.onpointerup = e => {
            const origin = release(e);
            if (origin?.pointerId !== e.pointerId) return;
            const dx = e.clientX - origin.clientX;
            const dy = e.clientY - origin.clientY;
            moved = Math.hypot(dx, dy) > 10;
            if (Math.abs(dx) > 38 && Math.abs(dx) > Math.abs(dy) * 1.5) turn(dx < 0 ? 1 : -1);
        };
        stage.onclick = e => {
            const menu = stage.parentElement?.querySelector<HTMLDetailsElement>('.logbook-menu[open]');
            if (menu) { menu.open = false; menu.querySelector('summary')?.focus(); return; }
            if (moved || window.getSelection()?.type === 'Range') return;
            if (this.single) this.flipSide(this.flower ? -1 : 1);
            else if (!this.canvas.hidden && !stage.hasClass('is-turning')) {
                stage.closest<HTMLElement>('.garden-logbook')?.focus({ preventScroll: true });
                const box = stage.getBoundingClientRect();
                const width = bookWidth(box.width, box.height);
                this.focus((e.clientX - box.left - box.width / 2) / width, (e.clientY - box.top - box.height / 2) / width);
            }
        };
    }

    flipSide(direction: Direction) {
        if (!this.single || this.flower === (direction === 1)) return false;
        this.flower = direction === 1;
        this.update?.(true, this.flower);
        return true;
    }

    resize() {
        const stage = this.stage;
        if (!stage || !this.pages.length || !stage.isConnected || !stage.clientWidth || !stage.clientHeight) return;
        this.single = stage.clientWidth <= 580 && window.matchMedia('(orientation: portrait)').matches;
        this.update?.(this.single, this.flower);
        if (this.single) {
            this.fallback();
            return;
        }
        if (this.mesh === undefined) this.mesh = createBookMesh(this.canvas);
        if (!this.mesh) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1, 2600 / stage.clientWidth);
        const w = Math.round(stage.clientWidth * dpr);
        const h = Math.round(stage.clientHeight * dpr);
        if (this.canvas.width !== w || this.canvas.height !== h) {
            this.cancelTouches?.();
            this.canvas.width = w;
            this.canvas.height = h;
            if (this.current) this.drawTurn();
        }
        if (!this.canvas.hidden && stage.hasClass('has-mesh')) return;
        if (this.loading) return;
        const request = this.loading = Symbol();
        const animate = !!this.motion && !!this.current && !reduced();
        if (this.current && !this.canvas.hidden) {
            stage.addClass('has-mesh');
            if (animate) stage.addClass('is-turning');
            this.drawTurn();
        }
        // A jump can span hundreds of pages. Only prepare the destination and
        // one real intervening spread, even if a key repeats faster than decode.
        const first = this.current?.index ?? this.index;
        const skip = animate && !this.turn && Math.abs(first - this.index) > 1;
        const prepare = async (index: number): Promise<Sheet> => ({
            index, texture: await surface(this.garden, this.pages[index], index + 1),
        });
        void Promise.all([
            prepare(this.index), skip ? prepare(first + Math.sign(this.index - first)) : undefined,
        ]).then(([target, between]) => {
            if (this.loading !== request || this.stage !== stage) return;
            if (!this.mesh || this.single) return;
            this.motion = undefined;
            this.canvas.hidden = false;
            stage.addClass('has-mesh');
            stage.querySelector('.logbook-note')?.setAttribute('tabindex', '-1');
            this.destination = target;
            if (!animate || reduced()) return this.land(target);
            if (!this.turn) return this.beginTurn(target, between);

            // A second swipe catches the next sheet before the first settles.
            // Further input updates the destination without resetting the curl.
            const turn = this.turn;
            if (!turn.next && (target.index - turn.to.index) * turn.direction > 0) {
                turn.next = target;
                if (!this.showSheets(turn.from, target, turn.to)) return;
            }
            this.runTurn();
        }).catch(() => {
            if (this.loading === request) this.fallback();
        }).finally(() => {
            if (this.loading === request) this.loading = undefined;
        });
    }

    private showSheets(from: Sheet, to: Sheet, between?: Sheet) {
        try {
            this.mesh?.setPages(from.texture, to.texture, between?.texture);
            return true;
        } catch {
            // A texture upload may fail mid-turn on a memory-constrained device.
            this.fallback();
            return false;
        }
    }

    private beginTurn(destination: Sheet, between?: Sheet): void {
        const from = this.current;
        if (!from || from.index === destination.index) return this.land(destination);
        this.turn = {
            from, to: between ?? destination, next: between ? destination : undefined,
            direction: destination.index > from.index ? 1 : -1,
            progress: 0, following: 0,
        };
        if (this.showSheets(from, destination, between)) this.runTurn();
    }

    private runTurn() {
        const turn = this.turn, goal = this.destination;
        if (!turn || !goal) return;
        const stage = this.stage!;
        stage.addClass('is-turning');
        stage.toggleClass('is-fluttering', !!turn.next);
        const dir = turn.direction;
        const forward = (goal.index - turn.from.index) * dir > 0;
        const follow = (goal.index - turn.to.index) * dir > 0;
        const from = { x: this.pan.x, y: this.pan.y, zoom: this.zoom, pitch: this.pitch, yaw: this.yaw, roll: this.roll };
        const start = performance.now();
        let last = start;
        const tick = (now: number) => {
            if (this.stage !== stage || this.turn !== turn) return;
            if (reduced()) return this.land(goal);
            const dt = Math.max(0, Math.min(90, now - last)) / (turn.next ? 680 : 920);
            last = now;
            // Each leaf has a distinct angle and can retrace its path. Keep a
            // gap between the edges when reversing a burst in mid-air.
            if (forward || turn.following < 1 - leafDelay) turn.progress = clamp(turn.progress + (forward ? dt : -dt));
            if (turn.next) {
                turn.following = clamp(turn.following + (follow ? dt : -dt));
                if (follow && turn.progress < 1) turn.following = Math.min(turn.following, clamp(turn.progress - leafDelay));
            }
            const a = Math.sin(Math.PI * smooth(turn.progress));
            const b = Math.sin(Math.PI * smooth(turn.following));
            const lift = Math.max(a, b);
            const flutter = Math.min(a, b);
            const out = smooth(clamp((now - start) / 280));
            this.zoom = 1 + (from.zoom - 1) * (1 - out);
            this.pan = { x: from.x * (1 - out), y: from.y * (1 - out) };
            this.pitch = from.pitch + (rest.pitch + lift * .06 + flutter * .29 - from.pitch) * out;
            this.yaw = from.yaw + (rest.yaw + dir * (lift * .05 + flutter * .15) - from.yaw) * out;
            this.roll = from.roll + (rest.roll + dir * ((a - b) * .03 + flutter * .085) - from.roll) * out;
            this.drawTurn();
            if (!forward && turn.progress === 0 && turn.following === 0) return this.land(turn.from);
            if (forward && turn.progress === 1) {
                if (!turn.next || (!follow && turn.following === 0)) return this.land(turn.to);
                if (turn.following === 1) return this.land(turn.next);
                // While the keys are held, reuse the second sheet as the
                // first, freeing the previous texture for the next arrival.
                if ((goal.index - turn.next.index) * dir > 0) {
                    this.current = turn.to;
                    this.turn = { from: turn.to, to: turn.next, next: goal, direction: dir,
                        progress: turn.following, following: 0 };
                    if (!this.showSheets(turn.to, goal, turn.next)) return;
                    return this.runTurn();
                }
            }
            this.frame = window.requestAnimationFrame(tick);
        };
        tick(start);
    }

    private drawTurn() {
        const t = this.turn;
        if (!t) return this.draw(1, 1);
        this.draw(smooth(t.progress), t.direction, t.next ? smooth(t.following) : undefined);
    }

    private land(sheet: Sheet): void {
        const goal = this.destination;
        this.current = sheet;
        this.turn = undefined;
        if (goal && goal.index !== sheet.index && !reduced()) return this.beginTurn(goal);
        this.resetCamera();
        this.stage?.removeClass('is-turning', 'is-fluttering', 'is-zoomed');
        if (this.showSheets(sheet, sheet)) this.draw(1, 1);
    }

    private draw(progress: number, dir: Direction, following?: number) {
        this.mesh?.draw(progress, dir, this.pitch, this.yaw, this.zoom, this.pan.x, this.pan.y, following, this.roll);
    }

    private resetCamera() {
        this.pan = { x: 0, y: 0 };
        this.zoom = this.targetZoom = 1;
        this.pitch = rest.pitch;
        this.yaw = rest.yaw;
        this.roll = rest.roll;
    }

    private animate(ms: number, draw: (t: number) => void) {
        cancelAnimationFrame(this.frame);
        const begin = performance.now();
        const tick = (now: number) => {
            const t = Math.max(0, Math.min(1, (now - begin) / ms));
            draw(t * t * (3 - 2 * t));
            if (t < 1) this.frame = window.requestAnimationFrame(tick);
        };
        if (reduced()) draw(1);
        else tick(begin);
    }

    private focus(x: number, y: number) {
        const stage = this.stage!;
        if (stage.hasClass('is-zoomed')) return this.moveTo(1);
        const heightRatio = Math.max(1, stage.clientHeight * 126 / (67 * stage.clientWidth));
        if (x < 0) return this.moveTo(Math.min(1.9, 1.48 * heightRatio), -.228, -.035, .04, -.04);
        // Frame the part tapped, with enough stem below a blossom to keep its
        // shape legible. The native specimen is centred on the right page.
        const upper = y < -.065;
        const zoom = Math.min(3.35, (upper ? 2.96 : 2.34) * heightRatio);
        this.moveTo(zoom, .23 + limit(x - .23, .105) * .68, Math.max(-.16, Math.min(.09, y)), .02, .01);
    }

    adjustZoom(step: Direction | 0) {
        if (this.canvas.hidden || this.stage?.hasClass('is-turning')) return;
        this.cancelTouches?.();
        this.moveTo(step === 0 ? 1 : magnification(this.targetZoom + step * .3));
    }

    private moveTo(zoom: number, x = this.pan.x, y = this.pan.y, pitch = this.pitch, yaw = this.yaw) {
        this.stage?.toggleClass('is-zoomed', zoom > 1);
        this.targetZoom = zoom;
        const pan = constrain(zoom, x, y);
        const from = { pan: this.pan, zoom: this.zoom, pitch: this.pitch, yaw: this.yaw };
        this.animate(zoom > 2 || from.zoom > 2 ? 570 : 330, t => {
            this.zoom = from.zoom + (zoom - from.zoom) * t;
            this.pan = {
                x: from.pan.x + (pan.x - from.pan.x) * t,
                y: from.pan.y + (pan.y - from.pan.y) * t,
            };
            this.pitch = from.pitch + ((zoom === 1 ? rest.pitch : pitch) - from.pitch) * t;
            this.yaw = from.yaw + ((zoom === 1 ? rest.yaw : yaw) - from.yaw) * t;
            this.draw(1, 1);
        });
    }

    private fallback() {
        cancelAnimationFrame(this.frame);
        this.cancelTouches?.();
        this.stage?.removeClass('has-mesh', 'is-turning', 'is-fluttering', 'is-zoomed');
        this.stage?.querySelector('.logbook-note')?.setAttribute('tabindex', '0');
        this.canvas.hidden = true;
        this.loading = undefined;
        this.current = this.turn = this.destination = undefined;
        this.resetCamera();
    }

    dispose() {
        this.observer.disconnect();
        this.fallback();
        this.cancelTouches = undefined;
        this.mesh?.dispose();
        this.mesh = null;
        this.stage = undefined;
        this.pages = [];
        this.update = undefined;
        this.canvas.remove();
    }
}
