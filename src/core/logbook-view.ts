import type { GardenApp } from './app';
import { plantTypeName } from './assets';
import type { Spread } from './logbook-data';
import { bookWidth, createBookMesh } from './logbook-mesh';
import { FIXED_STACK_STEP, PIXEL_SCALE } from './model';
import pagesUrl from '../assets/reflections/pages.png';
import ribbonUrl from '../assets/reflections/ribbon.png';

type Direction = 1 | -1;
const font = '"Pixelify Sans Variable", system-ui';
const step = FIXED_STACK_STEP / PIXEL_SCALE;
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

async function image(src: string) {
    const img = new Image();
    img.src = src;
    await img.decode();
    return img;
}

// Build a private, in-memory texture using the same native page, type and
// alternating stem sprites as the garden. The text remains in the DOM too.
async function surface(garden: GardenApp, page: Spread) {
    const { cutting } = page;
    const [paper, ribbon, parts] = await Promise.all([
        image(pagesUrl), image(ribbonUrl),
        Promise.all(cutting.sprites.map(path => {
            const src = garden.assetManager.getImageUrlSync(path);
            return src ? image(src) : Promise.resolve(null);
        })),
        document.fonts.load('400 34px ' + font),
        document.fonts.load('600 40px ' + font),
    ]);
    const result = createEl('canvas');
    result.width = 1260;
    result.height = 670;
    const ctx = result.getContext('2d');
    if (!ctx) throw new Error('No texture surface');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(paper, 0, 0, result.width, result.height);
    ctx.drawImage(ribbon, 1060, 0, 72, 180);
    ctx.fillStyle = '#081412';
    ctx.textBaseline = 'middle';
    ctx.font = '600 41px ' + font;
    const fit = (value: string) => {
        if (ctx.measureText(value).width <= 433) return value;
        const chars = Array.from(value.slice(0, 70));
        while (chars.length && ctx.measureText(chars.join('') + '…').width > 433) chars.pop();
        return chars.join('') + '…';
    };
    ctx.fillText(fit(cutting.title), 129, 50);
    ctx.font = '400 34px ' + font;
    const lines: string[] = [];
    for (const paragraph of page.note.slice(0, 500).split('\n')) {
        let line = '';
        for (const word of paragraph.split(/\s+/)) {
            const next = line ? line + ' ' + word : word;
            if (line && ctx.measureText(next).width > 433) {
                lines.push(line);
                line = word;
            } else line = next;
        }
        lines.push(line);
        if (lines.length > 5) break;
    }
    lines.slice(0, 5).forEach((line, i) => {
        const more = i === 4 && (lines.length > 5 || page.note.length > 500);
        ctx.fillText(fit(line + (more ? '…' : '')), 129, 129 + 78 * i);
    });
    ctx.textAlign = 'right';
    ctx.font = '400 28px ' + font;
    const date = new Date(page.date + 'T12:00:00').toLocaleDateString('en-GB', { dateStyle: 'medium' });
    ctx.fillText(date, 565, 518);
    ctx.textAlign = 'center';
    ctx.font = '600 32px ' + font;
    ctx.fillText(plantTypeName(cutting.type), 933, 518);
    const scale = 9;
    for (const [i, img] of parts.entries()) {
        if (!img) continue;
        ctx.save();
        ctx.translate(933, 449 - i * step * scale);
        ctx.scale(i % 2 ? -scale : scale, scale);
        ctx.drawImage(img, -img.width / 2, -img.height);
        ctx.restore();
    }
    return result;
}

/** One rendering context per open reader. The GPU is idle between gestures. */
export class BookView {
    private stage?: HTMLElement;
    private readonly canvas = createEl('canvas');
    private mesh?: ReturnType<typeof createBookMesh>;
    private texture?: HTMLCanvasElement;
    private page?: Spread;
    private motion?: Direction;
    private update?: (single: boolean, flower: boolean) => void;
    private readonly observer = new ResizeObserver(() => this.resize());
    private single = false;
    private flower = false;
    private frame = 0;
    private pan = { x: 0, y: 0 };
    private zoom = 1;
    private targetZoom = 1;
    private pitch = .23;
    private yaw = -.055;
    private loading = false;
    private cancelTouches?: () => void;

    constructor(private readonly garden: GardenApp) {
        this.canvas.className = 'logbook-mesh';
        this.canvas.setAttribute('aria-hidden', 'true');
        this.canvas.hidden = true;
        this.canvas.addEventListener('webglcontextlost', event => {
            event.preventDefault();
            this.fallback();
        });
        this.canvas.addEventListener('webglcontextrestored', () => {
            if (!this.stage) return;
            this.mesh = undefined;
            this.resize();
        });
    }

    mount(stage: HTMLElement, page: Spread, motion: Direction | undefined, turn: (step: Direction) => void,
        update: (single: boolean, flower: boolean) => void, startOnFlower: boolean) {
        this.observer.disconnect();
        cancelAnimationFrame(this.frame);
        this.stage = stage;
        this.update = update;
        this.page = page;
        this.motion = motion;
        this.loading = false;
        this.flower = startOnFlower;
        this.zoom = this.targetZoom = 1;
        this.pan = { x: 0, y: 0 };
        this.pitch = .23;
        this.yaw = -.055;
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
                const right = e.clientX > stage.getBoundingClientRect().left + stage.clientWidth / 2;
                this.focus(right ? .25 : -.25);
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
        if (!stage || !this.page || !stage.isConnected || !stage.clientWidth || !stage.clientHeight) return;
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
            if (this.texture) this.draw(1, 1);
        }
        if (!this.canvas.hidden && stage.hasClass('has-mesh')) return;
        if (this.loading) return;
        this.loading = true;
        if (this.texture && !this.canvas.hidden) {
            stage.addClass('has-mesh');
            if (this.motion && !reduced()) stage.addClass('is-turning');
        }
        void surface(this.garden, this.page).then(texture => {
            if (this.stage !== stage) return;
            this.loading = false;
            if (!this.mesh || this.single) return;
            const previous = this.motion && this.texture;
            const dir = this.motion ?? 1;
            this.motion = undefined;
            this.mesh.setPages(previous ?? texture, texture);
            this.texture = texture;
            this.canvas.hidden = false;
            stage.addClass('has-mesh');
            stage.querySelector('.logbook-note')?.setAttribute('tabindex', '-1');
            if (!previous || reduced()) {
                stage.removeClass('is-turning');
                return this.draw(1, dir);
            }
            stage.addClass('is-turning');
            this.animate(820, t => {
                const lift = Math.sin(t * Math.PI);
                this.pitch = .23 + lift * .21;
                this.yaw = -.055 + dir * lift * .12;
                this.draw(t, dir);
                if (t === 1) stage.removeClass('is-turning');
            });
        }).catch(() => { if (this.stage === stage) this.fallback(); });
    }

    private draw(progress: number, dir: Direction) {
        this.mesh?.draw(progress, dir, this.pitch, this.yaw, this.zoom, this.pan.x, this.pan.y);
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

    private focus(side: number) {
        const stage = this.stage!;
        if (stage.hasClass('is-zoomed')) return this.moveTo(1);
        const heightRatio = Math.max(1, stage.clientHeight * 126 / (67 * stage.clientWidth));
        const zoom = Math.min(1.7, (side < 0 ? 1.23 : 1.36) * heightRatio);
        this.moveTo(zoom, side, 0, .07, side * .24);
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
        this.animate(300, t => {
            this.zoom = from.zoom + (zoom - from.zoom) * t;
            this.pan = {
                x: from.pan.x + (pan.x - from.pan.x) * t,
                y: from.pan.y + (pan.y - from.pan.y) * t,
            };
            this.pitch = from.pitch + ((zoom === 1 ? .23 : pitch) - from.pitch) * t;
            this.yaw = from.yaw + ((zoom === 1 ? -.055 : yaw) - from.yaw) * t;
            this.draw(1, 1);
        });
    }

    private fallback() {
        cancelAnimationFrame(this.frame);
        this.cancelTouches?.();
        this.stage?.removeClass('has-mesh', 'is-turning', 'is-zoomed');
        this.stage?.querySelector('.logbook-note')?.setAttribute('tabindex', '0');
        this.canvas.hidden = true;
        this.loading = false;
        this.texture = undefined;
        this.pan = { x: 0, y: 0 };
        this.zoom = this.targetZoom = 1;
        this.pitch = .23;
        this.yaw = -.055;
    }

    dispose() {
        this.observer.disconnect();
        this.fallback();
        this.cancelTouches = undefined;
        this.mesh?.dispose();
        this.mesh = null;
        this.stage = undefined;
        this.page = undefined;
        this.update = undefined;
        this.canvas.remove();
    }
}
