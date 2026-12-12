import './shim';
import { splitHeight } from './split';
import Sortable, { SortableEvent } from 'sortablejs';
import type { GardenApp } from './app';
import { allAssigned, assigneesOf, toggleAssignee } from './assign';
import { PLANT_TYPES, plantTypeName } from './assets';
import { avatarEl } from './avatar';
import { drawTitle, readTitle } from './bold';
import { markDue, showDates } from './date-editor';
import { ICONS, setIcon } from './icons';
import { zoneIcon } from './zone-icons';
import { cleanTag, gardenTags, hasTag, isHidden, MAX_TAG_LENGTH, setTag, tagKey, tagsOf } from './tags';
import { descriptionOf, MAX_DESCRIPTION_LENGTH, setDescription } from './description';
import { local } from './local';
import { menuRow, openMenu, type MenuControls, type MenuItem } from './menu';
import { editMentions } from './mentions';
import type { CellTarget } from './notify-core';
import { assigneeRoom, assigneeStack, type Person } from './people';
import { ConfirmDeleteModal, CreateProjectModal, ShortcutsModal } from './modals';
import { View, isComposing } from './ui';
import { QuickActions, singleKeys, type QuickAction } from './shortcuts';
import { privateReady } from './private-garden';
import { openPip } from './pip';
import { openLogbook, pressFlower } from './logbook';
import { openIdea } from './project-tools';
import { mineralOpacity, nightShade, skyAt } from './garden-settings';
import { EXTRAS } from './extras';
import { exampleShoots } from './example-gardens';
import { ideaMenu, openArchive, openProjectHistory, projectMenu } from './reflections';
import { drawLinks, drawShelter } from './reflection-scene';
import restUrl from '../assets/reflections/rest.png';
import { seasonalWeather, snowCap, weatherAt } from './weather';
import { startSnowfall } from './snowfall';
import { Trail } from './trail';
import { worldRect } from './world-rect';
import { renderGardenItems } from './items';
import { PanView } from './pan';
import { PinnedNotes } from './pins';
import { HOLD_MS } from './touch';
import { WEB_PUSH } from './web-push';
import { renderGardenPets, type GardenPets, type PetSpot } from './pets';
import type { LayerItem, LayerName, ProjectData, ViewState } from './model';

declare const __CELLS_SYSTEM_CLIPBOARD__: boolean;
const systemClipboard =
    typeof __CELLS_SYSTEM_CLIPBOARD__ === 'boolean' ? __CELLS_SYSTEM_CLIPBOARD__ : true;
import {
    simpleHash,
    PIXEL_SCALE, PLANT_SPACING, CLOUD_SCROLL_DURATION,
    STEM_ORIGIN_WIDTH, STEM_ORIGIN_HEIGHT, STEM_OVERLAP_ORIGIN, FIXED_STACK_STEP,
} from './model';

// --- ASSET IMPORTS ---
import bgImageUrl from '../assets/bg_image.png';
import cloudUrl from '../assets/cloud.png';
import mountainsUrl from '../assets/mountains.png';
import groundUrl from '../assets/ground_tile.png';
import grassUrl from '../assets/grass.png';
import starsPatternUrl from '../assets/stars_pattern.gif';
import flower1Url from '../assets/pack/plant_1/flowers/flower1.png';
import flower2Url from '../assets/pack/plant_1/flowers/flower2.png';

import ant1Url from '../assets/ant_walk_1.png';
import ant2Url from '../assets/ant_walk_2.png';

import stem1Url from '../assets/pack/plant_1/stem/stem1.png';
import stem2Url from '../assets/pack/plant_1/stem/stem2.png';
import stem3Url from '../assets/pack/plant_1/stem/stem3.png';
import stem4Url from '../assets/pack/plant_1/stem/stem4.png';
import stem5Url from '../assets/pack/plant_1/stem/stem5.png';
import stem6Url from '../assets/pack/plant_1/stem/stem6.png';
import stem7Url from '../assets/pack/plant_1/stem/stem7.png';
import stem8Url from '../assets/pack/plant_1/stem/stem8.png';

/** Empty world on each side of the plants, in world px. Also where the first plant stands. */
const WORLD_PADDING = 320;
/** The middle of plant slot `i`, in world coordinates. */
const plantCentre = (i: number) => WORLD_PADDING + i * PLANT_SPACING + PLANT_SPACING / 2;
/** An item's x (plant slots from the first plant's left edge, see GardenItem) in world coordinates, and back. */
const slotToWorld = (x: number) => WORLD_PADDING + x * PLANT_SPACING;
const worldToSlot = (x: number) => (x - WORLD_PADDING) / PLANT_SPACING;
// How far past an edge a drag can stretch, in screen pixels, before it stops.
const RUBBER_REACH = 120;
// Frames a shooting star lives, long enough to fade in and out again.
const STAR_LIFE = 25;
// The smallest sky and ground the world ever has, whatever the plants do.
const BASE_SKY = 620;
const BASE_GROUND = 480;
/** Comfortable opening scale: enough scene around the plants to breathe. */
const DEFAULT_GARDEN_ZOOM = 0.34;
// WEB_PUSH is the web-only build flag. The other hosts keep their native gestures.
const canvasGestures = EXTRAS && WEB_PUSH;
/**
 * The garden is a finite world with the void around it, as in Max's plugin.
 * The camera may look past an edge of the garden into the void by at most this
 * share of the pane, so any plant can be brought to the middle, but the garden
 * never drifts away.
 */
const VOID_REACH = 0.25;
/** Zoomed all the way out, the whole garden fills this share of the pane. */
const VOID_FIT = 0.9;
/** The horizon should open about two thirds down the canvas, across every surface. */
const DEFAULT_GROUND_SCREEN_RATIO = 0.65;
/** Legacy/stale cameras outside this band are visibly broken on cold open. */
const OPEN_GROUND_RATIO_MIN = 0.48;
const OPEN_GROUND_RATIO_MAX = 0.82;
// Squares in the worm.
const WORM_LENGTH = 7;
// The most fireflies a garden setting can ask for.
const MAX_FIREFLIES = 64;
// Numbers the tag fields' suggestion lists, so no two on a page share an id.
let seedFieldCount = 0;
// How long after a press lifts its click may still come (a tap's click comes
// once the browser has seen the tap, a little after the finger lifts). A press
// that brings none, a hold or a drag, is taken as over after this.
const SEED_CLICK_WAIT_MS = 500;

/** Cancel a timer or interval and hand back null, so `x = stop(x)` clears it. */
function stop(handle: number | null): null {
    if (handle !== null) {
        window.clearTimeout(handle);
        window.clearInterval(handle);
    }
    return null;
}

/** An image, once the browser knows its size. A broken one resolves too, at 0x0. */
function loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(img);
        img.src = url;
    });
}

/** Every sprite of a plant, each with its cell's id. */
const PART = '.garden-part[data-item-id]';

/** A sprite's pixels as the garden reads them (learnSprite). */
interface SpritePixels {
    width: number;
    height: number;
    alpha: Uint8Array;
    /** The art pixels with something drawn in them, right and bottom exclusive; null for an empty sprite. */
    drawn: { left: number; top: number; right: number; bottom: number } | null;
    /** The ring a part of this sprite wears while its chip shows (ringOf), made the first time. */
    ring?: ImageData;
}

/** An art pixel this opaque or more is drawn; anything fainter is see-through. */
const OPAQUE = 32;

/**
 * Which pixels of each sprite are drawn, by URL: read once, when the garden
 * loads the image, so a tap or a hover can tell a part's own pixels from the
 * see-through rest of its box. Null for an image that cannot be read.
 */
const spritePixels = new Map<string, SpritePixels | null>();

function learnSprite(url: string, img: HTMLImageElement) {
    if (spritePixels.has(url) || !img.naturalWidth || !img.naturalHeight) return;
    try {
        const width = img.naturalWidth, height = img.naturalHeight;
        const canvas = createEl('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('no 2d context');
        ctx.drawImage(img, 0, 0);
        const rgba = ctx.getImageData(0, 0, width, height).data;
        const alpha = new Uint8Array(width * height);
        let drawn: SpritePixels['drawn'] = null;
        for (let i = 0; i < alpha.length; i++) {
            alpha[i] = rgba[i * 4 + 3];
            if (alpha[i] <= OPAQUE) continue;
            const x = i % width, y = Math.floor(i / width);
            drawn = drawn
                ? { left: Math.min(drawn.left, x), top: Math.min(drawn.top, y), right: Math.max(drawn.right, x + 1), bottom: Math.max(drawn.bottom, y + 1) }
                : { left: x, top: y, right: x + 1, bottom: y + 1 };
        }
        spritePixels.set(url, { width, height, alpha, drawn });
    } catch {
        spritePixels.set(url, null);
    }
}

/** The snow settled on each sprite, as an image URL, by the sprite's URL (snowCapOf). Null where none settles. */
const snowCaps = new Map<string, string | null>();

/** The snow that settles on a sprite (weather.ts, snowCap), drawn once; null for a sprite not read or with nowhere for snow to lie. */
function snowCapOf(url: string): string | null {
    const cached = snowCaps.get(url);
    if (cached !== undefined) return cached;
    const sprite = spritePixels.get(url);
    let capUrl: string | null = null;
    const cap = sprite && snowCap(sprite.width, sprite.height, sprite.alpha, OPAQUE);
    if (sprite && cap) {
        const canvas = createEl('canvas');
        canvas.width = sprite.width;
        canvas.height = sprite.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
            const image = new ImageData(sprite.width, sprite.height);
            image.data.set(cap);
            ctx.putImageData(image, 0, 0);
            capUrl = canvas.toDataURL();
        }
    }
    snowCaps.set(url, capUrl);
    return capUrl;
}

/** The pixels of the sprite a part shows, when they could be read. */
function spriteOf(part: HTMLElement): SpritePixels | null {
    const image = part.style.backgroundImage || part.style.getPropertyValue('mask-image');
    const url = /url\("?(.*?)"?\)/.exec(image)?.[1];
    return (url && spritePixels.get(url)) || null;
}

/** A firefly can rest only on a visible stem or flower pixel. Work in world
 * coordinates so panning, zoom and a board resize never move its perch. */
function fireflyPerch(plant: HTMLElement | undefined, x: number, y: number): HTMLElement | null {
    const stack = plant?.firstElementChild;
    if (!plant || !stack || stack.classList.contains('is-standby-plant')) return null;
    const dx = x - parseFloat(plant.style.left);
    const dy = y - parseFloat(plant.style.top);
    // Stems and flowers start at the horizon, nearest first. Only the first
    // few can touch the flight path. A redraw can still be loading those.
    for (const part of stack.children as HTMLCollectionOf<HTMLElement>) {
        if (!part.matches('.garden-stem-part, .garden-flower-part')) break;
        const top = parseFloat(part.style.top);
        if (dy >= top + parseFloat(part.style.height)) break;
        if (dy < top) continue;
        const sprite = spriteOf(part);
        if (!sprite) continue;
        const col = Math.floor(dx / PIXEL_SCALE + sprite.width / 2);
        const row = Math.floor((dy - top) / PIXEL_SCALE);
        if (col < 0 || col >= sprite.width || row < 0 || row >= sprite.height) continue;
        const u = part.dataset.flipped ? sprite.width - 1 - col : col;
        if (sprite.alpha[row * sprite.width + u] > OPAQUE) return part;
    }
    return null;
}

/**
 * Whether a plant part has a pixel of its own at a point on screen. Its box
 * is its sprite at a whole number of pixels per art pixel, flipped on every
 * other part (renderPlantSprite). A sprite not read counts as drawn all over.
 */
function drawnAt(part: HTMLElement, clientX: number, clientY: number): boolean {
    const sprite = spriteOf(part);
    if (!sprite) return true;
    const rect = worldRect(part);
    if (!rect.width || !rect.height) return false;
    const column = Math.floor(((clientX - rect.left) / rect.width) * sprite.width);
    const row = Math.floor(((clientY - rect.top) / rect.height) * sprite.height);
    const x = part.dataset.flipped ? sprite.width - 1 - column : column;
    if (x < 0 || row < 0 || x >= sprite.width || row >= sprite.height) return false;
    return sprite.alpha[row * sprite.width + x] > OPAQUE;
}

/**
 * Where a part's own pixels are on screen, grown by `margin` art pixels on
 * every side: most of a sprite's box is see-through, so the box alone would
 * put a chip beside the air next to the part. A sprite not read is its box.
 */
function drawnRect(part: HTMLElement, margin = 0): { left: number; top: number; right: number; bottom: number } {
    const r = worldRect(part);
    const sprite = spriteOf(part);
    const d = sprite?.drawn;
    if (!sprite || !d || !r.width || !r.height) return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    const sx = r.width / sprite.width, sy = r.height / sprite.height;
    const [from, to] = part.dataset.flipped ? [sprite.width - d.right, sprite.width - d.left] : [d.left, d.right];
    return {
        left: r.left + (from - margin) * sx,
        top: r.top + (d.top - margin) * sy,
        right: r.left + (to + margin) * sx,
        bottom: r.top + (d.bottom + margin) * sy,
    };
}

/** How far a peeked part's ring reaches past its pixels, in art pixels: one soft, pale line. */
const RING = 1;
const RING_LIGHT = [244, 241, 227, 128];
/** The ring goes round, not into, a gap of up to twice this many art pixels between two strokes. */
const RING_BRIDGE = 1;

/**
 * The ring round a sprite's pixels, RING art pixels wider on every side. It
 * goes round the drawing's outline, with gaps of up to twice RING_BRIDGE
 * pixels between its strokes bridged (a lacy flower, a dotted mineral, a root
 * of scribbles), and never into it: the gaps and the holes stay see-through,
 * so the part inside its ring still looks like itself.
 */
function ringOf(sprite: SpritePixels): ImageData {
    if (sprite.ring) return sprite.ring;
    // Room round the sprite for the ring, and for the bridging to reach past its edge.
    const pad = RING + RING_BRIDGE;
    const w = sprite.width + 2 * pad, h = sprite.height + 2 * pad;
    const drawn = new Uint8Array(w * h);
    for (let y = 0; y < sprite.height; y++) {
        for (let x = 0; x < sprite.width; x++) {
            if (sprite.alpha[y * sprite.width + x] > OPAQUE) drawn[(y + pad) * w + x + pad] = 1;
        }
    }
    const at = (grid: Uint8Array, x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && grid[y * w + x] === 1;
    // Every pixel whose square of RING_BRIDGE round it holds some (`all` false) or only (`all` true) set pixels.
    const grow = (grid: Uint8Array, all: boolean) => {
        const out = new Uint8Array(w * h);
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                let hit = all;
                for (let dy = -RING_BRIDGE; dy <= RING_BRIDGE && hit === all; dy++) {
                    for (let dx = -RING_BRIDGE; dx <= RING_BRIDGE; dx++) {
                        if (at(grid, x + dx, y + dy) !== all) {
                            hit = !all;
                            break;
                        }
                    }
                }
                out[y * w + x] = hit ? 1 : 0;
            }
        }
        return out;
    };
    // Grown and shrunk back by the same amount: the drawing, with its narrow gaps closed.
    const shape = grow(grow(drawn, false), true);

    // What lies outside that shape, reached from the edge of the box: a hole inside it gets no ring.
    const outside = new Uint8Array(w * h);
    const queue: number[] = [];
    for (let x = 0; x < w; x++) queue.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y++) queue.push(y * w, y * w + w - 1);
    while (queue.length) {
        const i = queue.pop()!;
        if (outside[i] || shape[i]) continue;
        outside[i] = 1;
        const x = i % w, y = Math.floor(i / w);
        if (x > 0) queue.push(i - 1);
        if (x < w - 1) queue.push(i + 1);
        if (y > 0) queue.push(i - w);
        if (y < h - 1) queue.push(i + w);
    }

    // One line round the shape, its corners cut, the way pixel art outlines a sprite.
    const light = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            if (!outside[y * w + x]) continue;
            light[y * w + x] = at(shape, x - 1, y) || at(shape, x + 1, y) || at(shape, x, y - 1) || at(shape, x, y + 1) ? 1 : 0;
        }
    }

    // Cut to the sprite and RING round it.
    const ring = new ImageData(sprite.width + 2 * RING, sprite.height + 2 * RING);
    for (let y = 0; y < ring.height; y++) {
        for (let x = 0; x < ring.width; x++) {
            const i = (y + pad - RING) * w + x + pad - RING;
            if (light[i]) ring.data.set(RING_LIGHT, (y * ring.width + x) * 4);
        }
    }
    sprite.ring = ring;
    return ring;
}

/**
 * A plant's hue on its sprites. Standby paints the whole plant one colour, so a
 * hue on top of it would fight it. (The board's seed takes the hue either way.)
 */
function spriteFilter(standby: boolean, hue: number): string {
    return standby ? 'none' : `hue-rotate(${hue}deg)`;
}

const ZONE_LABELS: Record<LayerName, string> = {
    flowers: 'Flowers',
    stem: 'Stem',
    roots: 'Roots',
    minerals: 'Minerals',
};

/** One of a zone's cells, as a menu offers a new one. */
const ZONE_ONE: Record<LayerName, string> = {
    flowers: 'Flower',
    stem: 'Stem',
    roots: 'Root',
    minerals: 'Mineral',
};

/** What an empty new cell asks for, on the board and in its chip. */
const ZONE_PLACEHOLDERS: Record<LayerName, string> = {
    flowers: 'Result, takeaway',
    stem: 'Completed task',
    roots: 'Motivation, reason',
    minerals: 'Idea, task',
};

const stemParts: string[] = [
    stem1Url, stem2Url, stem3Url, stem4Url,
    stem5Url, stem6Url, stem7Url, stem8Url
];
// --- 7. The Garden View ---

export class GardenView extends View {
    app: GardenApp;
    private readonly example: boolean;
    /** Called after every render, once the DOM is in place. The popup re-aims its camera here. */
    onRendered: (() => void) | null = null;
    private _hasLoadedInitialState = false;
    private _viewStateSaveTimeout: number | null = null;
    
    private isDragging = false;
        // --- Kanban Pan State ---
    private isPanningKanban = false;
    private kanbanStartX = 0;
    private kanbanStartY = 0;
    private kanbanScrollLeft = 0;
    private kanbanScrollTop = 0;
    private startX = 0;
    private startY = 0;
    private currentTranslateX = 0;
    private currentTranslateY = 0;
    private zoom = DEFAULT_GARDEN_ZOOM;
    /** An absolute floor: a big garden zooms out as far as it takes to show all of it, down to this. */
    private zoomMin = 0.05;
    private zoomMax = 3;


    // --- Touch State (Mobile) ---
    private isTouchPanning = false;
    private touchStartX = 0;
    private touchStartY = 0;
    private touchStartTranslateX = 0;
    private touchStartTranslateY = 0;

    private isPinching = false;
    private initialPinchDistance = 0;
    private initialPinchZoom = 1;
    private pinchCenterX = 0;
    private pinchCenterY = 0;
    private pinchWorldX = 0;
    private pinchWorldY = 0;

    // Keep the original contacts through staggered lifts. A pinch that comes
    // back to its starting point is still a pinch, never a two-finger tap.
    private contacts: { start: number; fingers: Touch[]; moved: boolean } | null = null;

    // A new contact on the board sends its touchstart there, outside the
    // viewport. It must still disqualify an in-progress tap or pencil stroke.
    private otherFinger = (e: TouchEvent) => {
        if (e.target instanceof Node && !this.viewport?.contains(e.target)) this.cancelCanvasTouch();
    };

    private cancelCanvasTouch() {
        this.contentEl.ownerDocument.removeEventListener('touchstart', this.otherFinger, true);
        this.contacts = null;
        this.isPinching = this.isTouchPanning = false;
        this._touchTap = this.touchStroke = null;
        this._mouseDownAt = null;
        this.handleMouseUp();
    }

    private trackFingers(touches: TouchList) {
        const contacts = this.contacts;
        if (!contacts) return;
        for (const finger of Array.from(touches)) {
            const start = contacts.fingers.find(t => t.identifier === finger.identifier);
            if (!start) return this.cancelCanvasTouch();
            if (Math.hypot(start.clientX - finger.clientX, start.clientY - finger.clientY) >= 8) contacts.moved = true;
        }
    }

    // --- Mobile Touch Handlers ---
    private handleTouchStart = (e: TouchEvent) => {
        if (canvasGestures) {
            const count = e.touches.length;
            if (count === 1 || (count === 2 && e.changedTouches.length === 2)) {
                this.contacts = { start: performance.now(), fingers: Array.from(e.touches), moved: false };
                this.isPinching = false;
            }
            if (count > 1) {
                const contacts = this.contacts;
                const touches = Array.from(e.touches);
                // A third finger or a contact from another control cancels the
                // whole sequence. Never resume the old stroke on a later lift.
                if (e.cancelable) e.preventDefault();
                if (count !== 2 || !contacts || this.isPinching || touches.some(t => !(t.target instanceof Element) ||
                    !this.viewport?.contains(t.target) || this.inPeek(t.target) || t.target.closest('.drawing-toolbar'))) {
                    return this.cancelCanvasTouch();
                }
                if (contacts.fingers.length === 1) {
                    const second = touches.find(t => t.identifier !== contacts.fingers[0].identifier);
                    if (!second) return this.cancelCanvasTouch();
                    contacts.fingers.push(second);
                }
                this.trackFingers(e.touches);
                if (!this.contacts) return;
                if (performance.now() - contacts.start > 150 || (this.touchStroke && this.lastDrawX >= 0)) contacts.moved = true;
                this._mouseDownAt = null;
                this.handleMouseUp();
            }
        }
        // A pinned chip's touches are its own: the touch adapter makes a second
        // tap an edit and a hold its menu, as on the board.
        if (this.inPeek(e.target) || (e.target as HTMLElement).closest('.drawing-toolbar')) {
            this._touchTap = null;
            return;
        }
        // Prevent the browser from doing its own scrolling/zooming
        if (e.touches.length > 0) e.preventDefault();

        const viewport = this.viewport;
        if (!viewport) return;
        if (canvasGestures) viewport.ownerDocument.addEventListener('touchstart', this.otherFinger, {
            capture: true, passive: true, once: true,
        });
        this.cancelSettle();

        if (e.touches.length === 1) {
            if (this.isDrawingMode) {
                // Delay the first dot so a second finger can start a pinch.
                this._touchTap = null;
                this.touchStroke = e.touches[0];
                this.isActivelyErasing = this.selectedToolEraser;
                this.lastDrawX = -1;
                this.isTouchPanning = false;
                return;
            }
            // 1 Finger: Start Panning
            this.isTouchPanning = true;
            this.isPinching = false;
            this.touchStartX = e.touches[0].clientX;
            this.touchStartY = e.touches[0].clientY;
            this.touchStartTranslateX = this.currentTranslateX;
            this.touchStartTranslateY = this.currentTranslateY;
            this._touchTap = { x: this.touchStartX, y: this.touchStartY, t: performance.now() };
        } else if (e.touches.length === 2) {
            this.touchStroke = null;
            this._touchTap = null;
            // 2 Fingers: Start Pinching
            this.isTouchPanning = false;
            this.isPinching = true;
            
            const rect = viewport.getBoundingClientRect();
            const t1 = e.touches[0];
            const t2 = e.touches[1];
            
            this.initialPinchDistance = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
            this.initialPinchZoom = this.zoom;
            
            // Calculate center of the two fingers relative to viewport
            this.pinchCenterX = ((t1.clientX + t2.clientX) / 2) - rect.left;
            this.pinchCenterY = ((t1.clientY + t2.clientY) / 2) - rect.top;
            
            // Calculate the world coordinates currently under the pinch center
            this.pinchWorldX = (this.pinchCenterX - this.currentTranslateX) / this.zoom;
            this.pinchWorldY = (this.pinchCenterY - this.currentTranslateY) / this.zoom;
        }
    };

    private handleTouchMove = (e: TouchEvent) => {
        if (canvasGestures) {
            this.trackFingers(e.touches);
            if (!this.contacts) return;
        }
        if (this.inPeek(e.target)) return;
        if (e.touches.length > 0) e.preventDefault(); // Prevent page scroll
        if (this.touchStroke && e.touches.length === 1) {
            if (this.lastDrawX < 0) this.drawOnCanvas(this.touchStroke);
            this.drawOnCanvas(e.touches[0]);
            return;
        }

        const viewport = this.viewport;
        const world = this.world;
        if (!viewport || !world) return;

        if (this.isTouchPanning && e.touches.length === 1) {
            // 1 Finger Move: Pan
            const dx = e.touches[0].clientX - this.touchStartX;
            const dy = e.touches[0].clientY - this.touchStartY;
            // Past a tap's wobble the garden moves on, and the chip goes.
            if (this._peek && Math.hypot(dx, dy) >= 8) this.hidePeek();
            const b = this.cameraBounds(world, viewport);
            this.currentTranslateX = this.softAxis(this.rawAxis(this.touchStartTranslateX, b.x) + dx, b.x);
            this.currentTranslateY = this.softAxis(this.rawAxis(this.touchStartTranslateY, b.y) + dy, b.y);
            this.applyWorldTransform(world, viewport);
        } else if (this.isPinching && e.touches.length === 2) {
            // 2 Fingers Move: Pinch Zoom
            const t1 = e.touches[0];
            const t2 = e.touches[1];
            const currentDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
            if (this._peek) this.hidePeek();

            if (this.initialPinchDistance > 0) {
                let newZoom = this.initialPinchZoom * (currentDist / this.initialPinchDistance);
                newZoom = Math.max(this.minZoomFor(world, viewport), Math.min(this.zoomMax, newZoom));
                
                // Keep the original world point under the moving midpoint,
                // even when both fingers travel at the same speed.
                if (canvasGestures || this.isDrawingMode) {
                    const rect = viewport.getBoundingClientRect();
                    this.pinchCenterX = (t1.clientX + t2.clientX) / 2 - rect.left;
                    this.pinchCenterY = (t1.clientY + t2.clientY) / 2 - rect.top;
                }
                this.currentTranslateX = this.pinchCenterX - (this.pinchWorldX * newZoom);
                this.currentTranslateY = this.pinchCenterY - (this.pinchWorldY * newZoom);
                this.zoom = newZoom;
                
                this.applyWorldTransform(world, viewport);
            }
        }
    };

    private handleTouchEnd = (e: TouchEvent) => {
        if (canvasGestures) {
            if (e.type === 'touchcancel') this.cancelCanvasTouch();
            this.trackFingers(e.changedTouches);
            if (this.isPinching && e.cancelable) e.preventDefault();
            if (e.touches.length) {
                // Lifting one finger does not start a new one-finger gesture.
                if (!this.isPinching) this.cancelCanvasTouch();
                return;
            }
            const tap = this.contacts;
            this.contentEl.ownerDocument.removeEventListener('touchstart', this.otherFinger, true);
            this.contacts = null;
            if (this.isPinching && tap && !tap.moved && performance.now() - tap.start <= 300) {
                this.isPinching = false;
                this.fitGarden();
                return;
            }
        }
        if (this.touchStroke) {
            if (e.type !== 'touchcancel') {
                if (this.lastDrawX < 0) this.drawOnCanvas(this.touchStroke);
                if (e.changedTouches[0]) this.drawOnCanvas(e.changedTouches[0]);
            }
            this.touchStroke = null;
            return;
        }
        // If all fingers are lifted, stop everything and save the view state
        if (e.touches.length === 0) {
            const tap = this._touchTap;
            this._touchTap = null;
            const end = e.changedTouches[0];
            if (tap && end && e.type !== 'touchcancel' && Math.hypot(end.clientX - tap.x, end.clientY - tap.y) < 8) {
                // touchstart is preventDefault()'d so iOS does not reliably synthesize
                // the click listener attached to a plant part. Resolve the part under
                // the lifted finger directly: with the board on screen a tap focuses its
                // cell; with the board hidden, and in pan view, a tap shows its chip and
                // a hold its cell's menu too, as a hold does on the board (touch.ts).
                const target = this.containerEl.ownerDocument.elementFromPoint(end.clientX, end.clientY);
                const held = performance.now() - tap.t >= HOLD_MS;
                // The worm can be only a few pixels high on a phone. Keep its
                // finger target usable without taking taps on a plant's pixels.
                const worm = this.wormHitboxEl && worldRect(this.wormHitboxEl);
                const onWorm = worm && Math.abs(end.clientX - worm.left - worm.width / 2) <= Math.max(22, worm.width / 2)
                    && Math.abs(end.clientY - worm.top - worm.height / 2) <= Math.max(22, worm.height / 2);
                if (!this.openCell && onWorm && !this.partAt(end.clientX, end.clientY, target)) {
                    this.enterDrawingMode();
                } else if (this.peeking()) {
                    if (held) this.holdPart(end.clientX, end.clientY, target ?? e.target);
                    else this.tapGarden(end.clientX, end.clientY, target ?? e.target);
                } else if (!held) {
                    const part = this.partAt(end.clientX, end.clientY, target);
                    if (part) this.focusPart(part);
                }
            }
            this.isTouchPanning = false;
            this.isPinching = false;
            this.settleCamera();
            this.scheduleViewStateSave();
        } else if (e.touches.length === 1 && this.isPinching) {
            // Transitioned from 2 fingers to 1 finger: start panning from the remaining finger
            this.isPinching = false;
            this.isTouchPanning = true;
            this.touchStartX = e.touches[0].clientX;
            this.touchStartY = e.touches[0].clientY;
            this.touchStartTranslateX = this.currentTranslateX;
            this.touchStartTranslateY = this.currentTranslateY;
        }
    };

    // --- View State ---

    // Camera + kanban scroll are per surface (web, newtab, sidepanel): a camera saved from a
    // wide New Tab page would leave the world off-screen in a 360px side panel. Kept in
    // localStorage on this device only, never in the synced garden blob.
    private _viewStateKey = 'cells.garden/view/' + (document.documentElement.dataset.context || 'web');

    private saveViewState() {
        if (this.app.focusId) return;
        const scrollContainer = this.contentEl.querySelector<HTMLElement>('.kanban-scroll-container');
        const viewport = this.viewport;
        const ratio = viewport ? this.groundScreenRatio(viewport) : null;
        const state: ViewState = {
            zoom: this.zoom,
            translateX: this.currentTranslateX,
            translateY: this.currentTranslateY,
            kanbanScrollLeft: scrollContainer ? scrollContainer.scrollLeft - this.boardOrigin(scrollContainer) : 0,
            kanbanScrollTop: scrollContainer ? scrollContainer.scrollTop : 0,
            viewportWidth: viewport?.offsetWidth || undefined,
            viewportHeight: viewport?.offsetHeight || undefined,
            groundRatio: ratio !== null ? ratio : undefined,
        };
        // Private mode or blocked storage: the camera just starts centred next time.
        local.set(this._viewStateKey, JSON.stringify(state));
    }
    private scheduleViewStateSave() {
        if (this._viewStateSaveTimeout) window.clearTimeout(this._viewStateSaveTimeout);
        this._viewStateSaveTimeout = window.setTimeout(() => {
            this.saveViewState();
        }, 1000); // Wait 1 second after the last movement before saving to disk
    }
    /** Flush a pending debounced save immediately (tab closing, unmount). */
    saveViewStateNow() {
        if (this._viewStateSaveTimeout) window.clearTimeout(this._viewStateSaveTimeout);
        this._viewStateSaveTimeout = null;
        this.saveViewState();
    }
    private loadViewState(): ViewState | null {
        try {
            const raw = local.get(this._viewStateKey);
            if (!raw) return null;
            const s = JSON.parse(raw) as Partial<ViewState>;
            if (typeof s.zoom !== 'number' || typeof s.translateX !== 'number' || typeof s.translateY !== 'number') return null;
            return {
                zoom: s.zoom,
                translateX: s.translateX,
                translateY: s.translateY,
                kanbanScrollLeft: s.kanbanScrollLeft ?? 0,
                kanbanScrollTop: s.kanbanScrollTop ?? 0,
                viewportWidth: typeof s.viewportWidth === 'number' ? s.viewportWidth : undefined,
                viewportHeight: typeof s.viewportHeight === 'number' ? s.viewportHeight : undefined,
                groundRatio: typeof s.groundRatio === 'number' ? s.groundRatio : undefined,
            };
        } catch {
            return null;
        }
    }

    /** True when the current camera still shows part of the world in this viewport. */
    private cameraInView(): boolean {
        const viewport = this.viewport;
        const world = this.world;
        if (!viewport || !world) return true;
        const vw = viewport.offsetWidth, vh = viewport.offsetHeight;
        const left = this.currentTranslateX, top = this.currentTranslateY;
        const right = left + world.offsetWidth * this.zoom;
        const bottom = top + world.offsetHeight * this.zoom;
        const margin = 40;
        return right > margin && left < vw - margin && bottom > margin && top < vh - margin;
    }



    
    // --- Shooting Star State ---
    private shootingStarCanvas: HTMLCanvasElement | null = null;
    private shootingStars: { x: number; y: number; angle: number; speed: number; life: number }[] = [];
    private showerAngle: number = Math.PI / 4;
    private showerRemaining: number = 0;
    private satellites: { el: HTMLElement; x: number; y: number; vx: number; vy: number; isUfo: boolean; turnTimer: number }[] = [];
    private satelliteLayer: HTMLElement | null = null;
    private shootingStarRAF: number | null = null;
    private nextShootingStarCheck: number = 0;
    private nightSkyState: 'unrolled' | 'dead' | 'normal' | 'shower' = 'unrolled';

    private startShootingStars() {
        if (this.shootingStarRAF !== null || !this.shootingStarCanvas) return;
        const win = this.containerEl.ownerDocument.defaultView || window;

        /** A star anywhere in the top half of the sky. Without an angle, any angle. */
        const spawnStar = (angle = Math.random() * Math.PI * 2) => {
            const canvas = this.shootingStarCanvas;
            if (!canvas) return;
            this.shootingStars.push({
                x: Math.random() * canvas.width,
                y: Math.random() * canvas.height * 0.5,
                angle,
                speed: 4 + Math.random() * 2,
                life: STAR_LIFE,
            });
        };

        const spawnSatellite = () => {
            if (!this.satelliteLayer) return;
            const satEl = this.satelliteLayer.createDiv('garden-satellite');

            const worldW = this.satelliteLayer.offsetWidth;
            const worldH = this.satelliteLayer.offsetHeight;
            
            const isUfo = Math.random() < 0.2; // 20% chance for a UFO!
            const startX = Math.random() < 0.5 ? 0 : worldW;
            const startY = Math.random() * worldH * 0.8;
            
            let angle;
            if (isUfo) {
                angle = Math.random() * Math.PI * 2;
            } else {
                angle = startX < 0 ? Math.random() * Math.PI : Math.PI + (Math.random() * Math.PI);
            }
            
            // Speeds are in 4x world space now (so 0.8 is equivalent to old 0.2)
            const speed = isUfo ? 1.0 + Math.random() * 0.5 : 0.6 + Math.random() * 0.4; 
            
            this.satellites.push({
                el: satEl,
                x: startX,
                y: startY,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed,
                isUfo,
                turnTimer: 0
            });
        };

                const animate = (time: number) => {
            const ctx = this.shootingStarCanvas?.getContext('2d');
            if (!ctx || !this.shootingStarCanvas) {
                this.nextShootingStarCheck = time + 5000; 
                this.shootingStarRAF = win.requestAnimationFrame(animate);
                return;
            }

            // Get current sky state to calculate fade alpha
            const state = this.getDayNightState();
            // starOpacity is 0 to 0.35. Scale it to 0 to 1 for full brightness.
            const fadeAlpha = Math.min(1, state.starOpacity * 3);

            // 1. Clear the star canvas completely every frame
            ctx.clearRect(0, 0, this.shootingStarCanvas.width, this.shootingStarCanvas.height);

            // Apply global alpha to all canvas drawings (shooting stars)
            ctx.globalAlpha = fadeAlpha;

            // 2. Spawning Logic
            if (time > this.nextShootingStarCheck) {
                if (state.starOpacity > 0.1 && this.nightSkyState === 'unrolled') {
                    const roll = Math.random();
                    if (roll < 0.15) this.nightSkyState = 'shower';
                    else if (roll < 0.30) this.nightSkyState = 'dead';
                    else this.nightSkyState = 'normal';
                } else if (state.starOpacity <= 0.1) {
                    this.nightSkyState = 'unrolled';
                }

                if (state.starOpacity > 0.1 && this.nightSkyState !== 'unrolled') {
                    if (Math.random() < 0.25) {
                        spawnSatellite();
                        this.nextShootingStarCheck = time + 15000 + Math.random() * 15000; 
                    } else {
                        if (this.nightSkyState === 'shower') {
                            if (this.showerRemaining <= 0) {
                                this.showerRemaining = 2 + Math.floor(Math.random() * 3); 
                                this.showerAngle = Math.PI / 4 + (Math.random() - 0.5) * Math.PI / 2; 
                                this.nextShootingStarCheck = time + 1000 + Math.random() * 2000; 
                            } else {
                                // A shower's stars all fall roughly the same way.
                                spawnStar(this.showerAngle + (Math.random() - 0.5) * 0.52);
                                this.showerRemaining--;
                                if (this.showerRemaining > 0) {
                                    this.nextShootingStarCheck = time + 300 + Math.random() * 500; 
                                } else {
                                    this.nextShootingStarCheck = time + 5000 + Math.random() * 5000; 
                                }
                            }
                        } else if (this.nightSkyState === 'normal') {
                            this.nextShootingStarCheck = time + 30000 + Math.random() * 60000; 
                            spawnStar();
                            if (Math.random() < 0.3) spawnStar(); 
                        } else {
                            this.nextShootingStarCheck = time + 30000; 
                        }
                    }
                } else {
                    this.nextShootingStarCheck = time + 10000; 
                }
            }

            // 3. Draw and Update Shooting Stars (Canvas)
            ctx.lineWidth = 1; 
            ctx.lineCap = 'square';

            for (let i = this.shootingStars.length - 1; i >= 0; i--) {
                const s = this.shootingStars[i];
                const vx = Math.cos(s.angle) * s.speed;
                const vy = Math.sin(s.angle) * s.speed;

                // 1. Calculate smooth sine-wave fade (0 to 1 to 0 over lifespan)
                const progress = 1 - s.life / STAR_LIFE;
                const fadeAlpha = Math.sin(progress * Math.PI) * 0.55; // Peaks at 0.55 in the middle!

                // 2. Draw a perfect, straight 1-pixel line trail
                const tailDist = 10; // 10px in 1x space (40px on screen)
                // Normalize by speed so the tail length is perfectly consistent
                const tailX = s.x - (vx / s.speed) * tailDist; 
                const tailY = s.y - (vy / s.speed) * tailDist;
                
                const gradient = ctx.createLinearGradient(s.x, s.y, tailX, tailY);
                gradient.addColorStop(0, `rgba(255, 255, 255, ${fadeAlpha})`); // Head brightness
                gradient.addColorStop(1, 'rgba(255, 255, 255, 0)'); // Tail fades to 0
                
                ctx.strokeStyle = gradient;
                ctx.beginPath();
                ctx.moveTo(s.x, s.y);
                ctx.lineTo(tailX, tailY);
                ctx.stroke();

                // Move forward
                s.x += vx;
                s.y += vy;
                s.life--;

                // Remove if dead or off-screen
                if (s.life <= 0 || s.x > this.shootingStarCanvas.width + 10 || s.x < -10 || s.y > this.shootingStarCanvas.height + 10 || s.y < -10) {
                    this.shootingStars.splice(i, 1);
                }
            }
            
            // Reset global alpha so we don't accidentally affect anything else
            ctx.globalAlpha = 1;

            // 4. Update Satellites (DOM)
            for (let i = this.satellites.length - 1; i >= 0; i--) {
                const s = this.satellites[i];
                
                if (s.isUfo && time > s.turnTimer) {
                    s.turnTimer = time + 1000 + Math.random() * 2000; 
                    const newAngle = Math.random() * Math.PI * 2;
                    const currentSpeed = Math.sqrt(s.vx*s.vx + s.vy*s.vy);
                    s.vx = Math.cos(newAngle) * currentSpeed;
                    s.vy = Math.sin(newAngle) * currentSpeed;
                }

                s.x += s.vx;
                s.y += s.vy;
                
                // Apply the fade alpha to the DOM element as well!
                s.el.style.opacity = String(fadeAlpha);
                s.el.style.transform = `translate3d(${s.x}px, ${s.y}px, 0)`;

                const worldW = this.satelliteLayer?.offsetWidth || 800;
                const worldH = this.satelliteLayer?.offsetHeight || 600;

                // Remove as soon as they cross the world edge
                if (s.x < -5 || s.x > worldW + 5 || s.y < -5 || s.y > worldH + 5) {
                    s.el.remove();
                    this.satellites.splice(i, 1);
                }
            }

            this.shootingStarRAF = win.requestAnimationFrame(animate);
        };

        this.shootingStarRAF = win.requestAnimationFrame(animate);
    }

    private stopShootingStars() {
        if (this.shootingStarRAF !== null) {
            const win = this.containerEl.ownerDocument.defaultView || window;
            win.cancelAnimationFrame(this.shootingStarRAF);
            this.shootingStarRAF = null;
        }
        if (this.shootingStarCanvas) {
            const ctx = this.shootingStarCanvas.getContext('2d');
            if (ctx) ctx.clearRect(0, 0, this.shootingStarCanvas.width, this.shootingStarCanvas.height);
        }
        this.shootingStars = [];
        
        this.satellites.forEach(s => s.el.remove());
        this.satellites = [];
    }

    // --- Ant State ---
    private antX: number = 50;
    private antDirection: number = 1;
    private antFrame: number = 0;
    private antWalkInterval: number | null = null;
    private antBreakTimeout: number | null = null;
    private antTurnTimeout: number | null = null;
    private isWalking: boolean = false;
    private antInitialized: boolean = false;

    // --- Worm State ---
    private wormSegments: { x: number; y: number }[] = [];
    private wormDir: { x: number; y: number } = { x: 1, y: 0 };
    private wormNextDir: { x: number; y: number } = { x: 1, y: 0 };
    private wormInterval: number | null = null;
    private wormTurnTimeout: number | null = null;
    private wormBreakTimeout: number | null = null;
    private wormElRefs: HTMLElement[] = [];
    private wormPixelSize = 4;
    private wormSpeed = 960; // ms per tick (1/3 of current speed)
    /** The worm's tunnels and the drawings on the ground (trail.ts), kept from one garden drawn to the next. */
    private trail: Trail | null = null;
    private wormIsRunning = false;
    private wormHitboxEl: HTMLElement | null = null;
    private _savedWormSegments: { x: number; y: number }[] | null = null;
    private _savedWormDir: { x: number; y: number } | null = null;
    private _savedWormNextDir: { x: number; y: number } | null = null;
    private _dynamicGroundLineY = 0; // Set during rendering, used by worm bounds
    private _skyUpdateInterval: number | null = null;

    // --- Firefly State ---
    private fireflyState: {
        el: HTMLElement;
        cx: number; cy: number; 
        vx: number; vy: number; 
        rx: number; ry: number; 
        drx: number; dry: number; // Radius velocities for morphing loops!
        spX: number; spY: number; 
        phase: number;
        perch: HTMLElement | null;
        landedUntil: number;
        landedX: number;
        landedY: number;
    }[] = [];
    private fireflyRAF: number | null = null;
    private fireflySkyHeight: number = 0;

    // --- Items and pets ---
    // Every render builds a world, and a render can be overtaken by the next
    // one and thrown away. So the pets are kept by the world they live in, and
    // only the world on screen ever has its pets started.
    private _pets = new WeakMap<HTMLElement, GardenPets>();
    /** Where each pet was when the garden last redrew, so it carries on from there. */
    private _petSpots = new Map<string, PetSpot>();
    /** The item being dragged, if any: redraws wait until it is put down. */
    private _itemDrag: HTMLElement | null = null;

    private startPets() {
        const world = this.world;
        if (world) this._pets.get(world)?.start();
    }

    private stopPets() {
        const world = this.world;
        if (world) this._pets.get(world)?.stop();
    }

    // --- Drawing Mode State ---
    private isDrawingMode = false;
    private selectedToolEraser = false; // Tracks which toolbar button is active
    private isActivelyErasing = false;  // Tracks what the current mouse stroke is doing
    private isCurrentlyDrawing = false;
    private touchStroke: Touch | null = null;
    private drawingToolbarEl: HTMLElement | null = null;
    private lastDrawX = 0;
    private lastDrawY = 0;

    // --- The Ant Logic ---
    private startAnt() {
        // Only reset position on the very first call ever, not on re-renders
        if (!this.antInitialized) {
            this.antX = 50;
            this.antDirection = 1;
            this.antInitialized = true;
        }
        this.isWalking = true;

        this.resumeWalking();
        this.scheduleAntBreak();
    }

    private resumeWalking() {
        if (this.antWalkInterval) return; // Already walking

        const walkLogic = () => {
            const world = this.world;
            const worldWidth = world ? world.offsetWidth : 800;
            // Fixed speed (20 pixels per second). No longer scales with world width.
            const speed = 2; 
            this.antX += speed * this.antDirection;
            this.antFrame = this.antFrame === 0 ? 1 : 0;

            if (world) {
                if (this.antX > worldWidth - 30) this.antDirection = -1;
                if (this.antX < 30) this.antDirection = 1;
            }

            const antEl = world?.querySelector<HTMLElement>('.garden-ant');
            if (antEl) {
                antEl.style.left = `${this.antX}px`;
                antEl.style.transform = this.antDirection === 1 ? 'scaleX(1)' : 'scaleX(-1)';
                const imgUrl = this.antFrame === 0 ? ant1Url : ant2Url;
                antEl.style.backgroundImage = imgUrl ? `url(${imgUrl})` : 'none';
            }
        };

        this.antWalkInterval = window.setInterval(walkLogic, 100);

        // Schedule a random turn while walking (0.5 to 3 seconds)
        this.scheduleRandomTurn();
    }

    private scheduleRandomTurn() {
        stop(this.antTurnTimeout);

        const turnTime = 2000 + Math.random() * 4000;
        this.antTurnTimeout = window.setTimeout(() => {
            if (!this.isWalking) return;

            // 25% chance to turn around, 75% chance to keep going
            if (Math.random() < 0.25) {
                this.antDirection *= -1;
            }

            // Schedule the next potential turn
            this.scheduleRandomTurn();
        }, turnTime);
    }

    private stopAnt() {
        this.isWalking = false;
        this.antWalkInterval = stop(this.antWalkInterval);
        this.antBreakTimeout = stop(this.antBreakTimeout);
        this.antTurnTimeout = stop(this.antTurnTimeout);
    }

    /** Walk 4-10 seconds, stand still for half a second to two, then again. */
    private scheduleAntBreak() {
        stop(this.antBreakTimeout);
        this.antBreakTimeout = window.setTimeout(() => {
            this.antWalkInterval = stop(this.antWalkInterval);
            this.antTurnTimeout = stop(this.antTurnTimeout);
            this.antBreakTimeout = window.setTimeout(() => {
                this.resumeWalking();
                this.scheduleAntBreak();
            }, 500 + Math.random() * 1500);
        }, 4000 + Math.random() * 6000);
    }


    // --- The Worm Logic ---
    private startWorm() {
        this.stopWorm();



        
        const world = this.world;
        if (!world) return;

        const seg = this.wormPixelSize;

        // Restore saved worm state if available (preserves position across re-renders)
        if (this._savedWormSegments?.length === WORM_LENGTH) {
            this.wormSegments = this._savedWormSegments.map(s => ({ ...s }));
            this.wormDir = this._savedWormDir ? { ...this._savedWormDir } : { x: 1, y: 0 };
            this.wormNextDir = this._savedWormNextDir ? { ...this._savedWormNextDir } : { x: 1, y: 0 };
            // Clamp restored positions to underground area (layout may have changed)
            const worldW = world.offsetWidth;
            const worldH = world.offsetHeight;
            const glY = this._dynamicGroundLineY;
            for (const s of this.wormSegments) {
                if (s.y < glY + seg) s.y = glY + seg;
                if (s.y + seg > worldH) s.y = worldH - seg * 2;
                if (s.x < 0) s.x = 0;
                if (s.x + seg > worldW) s.x = worldW - seg;
            }
        } else {
            // First spawn: place in the middle of the underground area
            const worldW = world.offsetWidth;
            const worldH = world.offsetHeight;
            const groundLineY = this._dynamicGroundLineY;
            const startX = Math.floor(worldW / 2 / seg) * seg;
            const startY = Math.floor((groundLineY + (worldH - groundLineY) / 2) / seg) * seg;
            this.wormSegments = [];
            this.wormDir = { x: 1, y: 0 };
            this.wormNextDir = { x: 1, y: 0 };
            for (let i = 0; i < WORM_LENGTH; i++) {
                this.wormSegments.push({ x: startX - i * seg, y: startY });
            }
        }

        // Set initial positions on the DOM elements immediately (no flash at 0,0)
        this.wormElRefs.forEach((el, i) => {
            if (this.wormSegments[i]) {
                el.style.left = `${this.wormSegments[i].x}px`;
                el.style.top = `${this.wormSegments[i].y}px`;
            }
        });
        this.updateWormHitbox();

        this.wormIsRunning = true;
        this.resumeWorm();
        this.scheduleWormTurn();
        this.scheduleWormBreak();
    }

    private resumeWorm() {
        if (this.wormInterval) return;

        const moveLogic = () => {
            const world = this.world;
            if (!world) return;

            const worldW = world.offsetWidth;
            const worldH = world.offsetHeight;
            const groundLineY = this._dynamicGroundLineY;
            const seg = this.wormPixelSize;

            // Apply queued direction (prevents 180° turns)
            this.wormDir = { ...this.wormNextDir };

            // Calculate new head position
            const head = this.wormSegments[0];
            let newX = head.x + this.wormDir.x * seg;
            let newY = head.y + this.wormDir.y * seg;

            // Bounce off underground boundaries (ground line at top, world bottom)
            if (newX < 0 || newX >= worldW) {
                this.wormDir.x *= -1;
                this.wormNextDir.x *= -1;
                newX = head.x + this.wormDir.x * seg;
            }
            if (newY < groundLineY || newY >= worldH) {
                this.wormDir.y *= -1;
                this.wormNextDir.y *= -1;
                newY = head.y + this.wormDir.y * seg;
            }

            // Record old tail position for the trail
            const oldTail = this.wormSegments[this.wormSegments.length - 1];

            // Move: each segment takes the position of the one ahead of it
            for (let i = this.wormSegments.length - 1; i > 0; i--) {
                this.wormSegments[i] = { ...this.wormSegments[i - 1] };
            }
            this.wormSegments[0] = { x: newX, y: newY };

            // Draw trail pixel on canvas (dirt tunnel effect)
            // Canvas is ground-only, so offset Y by groundLineY
            const tunnel = { x: oldTail.x, y: oldTail.y - groundLineY, width: seg, height: seg };
            this.trail?.draw(tunnel, (ctx) => {
                ctx.fillStyle = 'rgba(0, 0, 0, 1)';
                ctx.fillRect(tunnel.x, tunnel.y, seg, seg);
            });

            // Update DOM
            this.wormElRefs.forEach((el, i) => {
                if (this.wormSegments[i]) {
                    el.style.left = `${this.wormSegments[i].x}px`;
                    el.style.top = `${this.wormSegments[i].y}px`;
                }
            });
            this.updateWormHitbox();
        };

        this.wormInterval = window.setInterval(moveLogic, this.wormSpeed);
    }

    private pauseWorm() {
        this.wormInterval = stop(this.wormInterval);
        this.wormTurnTimeout = stop(this.wormTurnTimeout);
    }

    private scheduleWormTurn() {
        stop(this.wormTurnTimeout);

        const turnTime = 1000 + Math.random() * 4000;
        this.wormTurnTimeout = window.setTimeout(() => {
            if (!this.wormIsRunning) return;

            // Pick a random direction that isn't a 180° reversal
            const dirs = [
                { x: 0, y: -1 }, // up
                { x: 0, y: 1 },  // down
                { x: -1, y: 0 }, // left
                { x: 1, y: 0 },  // right
            ];
            const validDirs = dirs.filter(d => !(d.x === -this.wormDir.x && d.y === -this.wormDir.y));
            const chosen = validDirs[Math.floor(Math.random() * validDirs.length)];
            this.wormNextDir = chosen;

            this.scheduleWormTurn();
        }, turnTime);
    }

    private scheduleWormBreak() {
        stop(this.wormBreakTimeout);
        this.wormBreakTimeout = window.setTimeout(() => {
            this.pauseWorm();
            this.wormBreakTimeout = window.setTimeout(() => {
                this.resumeWorm();
                this.scheduleWormTurn();
                this.scheduleWormBreak();
            }, 3000 + Math.random() * 6000);
        }, 4000 + Math.random() * 8000);
    }

    private stopWorm() {
        this.wormIsRunning = false;
        // Save worm state before stopping (for preservation across re-renders)
        if (this.wormSegments.length > 0) {
            this._savedWormSegments = this.wormSegments.map(s => ({ ...s }));
            this._savedWormDir = { ...this.wormDir };
            this._savedWormNextDir = { ...this.wormNextDir };
        }
        this.pauseWorm();
        this.wormBreakTimeout = stop(this.wormBreakTimeout);
    }

    private createWormElements(parent: HTMLElement) {
        const seg = this.wormPixelSize;
        this.wormElRefs = [];

        // One box around the whole worm, so hovering or clicking any part of it counts.
        const hitbox = parent.createDiv("garden-worm-hitbox");
        hitbox.addEventListener('click', (e) => {
            e.stopPropagation();
            this.enterDrawingMode();
        });
        hitbox.addEventListener('mouseenter', () => parent.addClass('garden-worm-pulsing'));
        hitbox.addEventListener('mouseleave', () => parent.removeClass('garden-worm-pulsing'));
        this.wormHitboxEl = hitbox;

        // The body: seven squares that follow each other, and nothing else.
        const colors = ['#382c38', '#312b31'];
        for (let i = 0; i < WORM_LENGTH; i++) {
            const el = parent.createDiv("garden-worm-segment");
            el.style.width = `${seg}px`;
            el.style.height = `${seg}px`;
            el.style.backgroundColor = colors[i % 2];
            this.wormElRefs.push(el);
        }
    }


    // --- The Firefly Logic ---
    private createFireflies(parent: HTMLElement, skyHeight: number, width: number) {
        this.fireflySkyHeight = skyHeight;
        this.fireflyState = [];
        parent.empty();

        const touch = parent.ownerDocument.documentElement.hasAttribute('data-lite')
            || parent.ownerDocument.defaultView?.matchMedia('(pointer: coarse)').matches;
        const count = Math.min(MAX_FIREFLIES, Math.max(0, Math.round(touch ? this.app.settings.mobileFireflies : this.app.settings.fireflies) || 0));
        for (let i = 0; i < count; i++) {
            const el = parent.createDiv("garden-firefly");

            const fixed = this.motionPreference.matches;
            const cx = (fixed ? (i + 1) * 0.618034 % 1 : Math.random()) * width;
            const minStartY = Math.max(10, skyHeight - 100);
            const maxStartY = skyHeight - 10;
            const cy = minStartY + (fixed ? (i + 1) * 0.414214 % 1 : Math.random()) * (maxStartY - minStartY);

            // Drift speed reduced to 1/4 (very slow meandering)
            const vx = (Math.random() - 0.5) * 0.2; 
            const vy = (Math.random() - 0.5) * 0.1;

            // Starting radii
            const rx = 15 + Math.random() * 30;
            const ry = 10 + Math.random() * 25;

            // Starting radius velocities (so the loops constantly morph over time)
            const drx = (Math.random() - 0.5) * 0.05;
            const dry = (Math.random() - 0.5) * 0.05;

            // Orbit speed reduced to 1/4 (very lazy looping)
            const spX = 0.00025 + Math.random() * 0.00075;
            const spY = 0.00025 + Math.random() * 0.00075;

            const phase = Math.random() * Math.PI * 2;

            const blinkDuration = 1.5 + Math.random() * 2.5;
            el.style.setProperty('--blink-duration', `${blinkDuration}s`);
            
            this.fireflyState.push({ 
                el, cx, cy, vx, vy, rx, ry, drx, dry, spX, spY, phase, 
                perch: null, landedUntil: 0, landedX: 0, landedY: 0
            });
            
            el.style.transform = `translate(${cx}px, ${cy}px)`;
        }
    }

    private startFireflies() {
        if (this.fireflyRAF !== null || !this.fireflyState.length) return;

        // 1. Fade them in
        for (const f of this.fireflyState) {
            f.el.setCssStyles({ opacity: '1' });
        }

        const world = this.world;
        if (!world || this.motionPreference.matches) return;

        const plants = world.querySelectorAll<HTMLElement>('.garden-plant-wrapper');
        const firstCentre = plants.length ? parseFloat(plants[0].style.left) : 0;
        const maxX = parseFloat(world.style.width) - 10;

        const win = this.containerEl.ownerDocument.defaultView || window;

        const animate = (time: number) => {
            const minY = this.fireflySkyHeight - 350; 
            const maxY = this.fireflySkyHeight - 5;   

            for (const f of this.fireflyState) {
                // --- LANDED STATE ---
                if (f.perch) {
                    if (f.perch.isConnected && time < f.landedUntil) continue;
                    f.perch = null;
                    f.cx = f.landedX;
                    f.cy = f.landedY;
                }

                // --- WANDERING DRIFT CENTER ---
                // Reduced steering force to 1/4 so they turn very slowly
                f.vx += (Math.random() - 0.5) * 0.0125;
                f.vy += (Math.random() - 0.5) * 0.0125;

                // Cap drift speed to 1/4 (0.25)
                const driftSpeed = Math.sqrt(f.vx*f.vx + f.vy*f.vy);
                const maxDrift = 12.25;
                if (driftSpeed > maxDrift) {
                    f.vx = (f.vx / driftSpeed) * maxDrift;
                    f.vy = (f.vy / driftSpeed) * maxDrift;
                }

                f.cx += f.vx;
                f.cy += f.vy;

                // Boundary clamping for the drift center (accounts for loop radius so they never bump the ground!)
                const minCy = minY + f.ry;
                const maxCy = maxY - f.ry;
                if (minCy > maxCy) { f.cy = (minY + maxY) / 2; } // Fallback if area too small
                else { f.cy = Math.max(minCy, Math.min(maxCy, f.cy)); }

                const minCx = 10 + f.rx;
                const maxCx = maxX - f.rx;
                if (minCx > maxCx) { f.cx = (10 + maxX) / 2; }
                else { f.cx = Math.max(minCx, Math.min(maxCx, f.cx)); }

                // --- MORPHING RADII ---
                // Wander the radii velocities so the loop shape constantly changes
                f.drx += (Math.random() - 0.5) * 0.02;
                f.dry += (Math.random() - 0.5) * 0.02;

                // Clamp the radii velocities so they don't spin out of control
                f.drx = Math.max(-0.1, Math.min(0.1, f.drx));
                f.dry = Math.max(-0.1, Math.min(0.1, f.dry));

                // Apply to radii
                f.rx += f.drx;
                f.ry += f.dry;

                // Bounce the radii off min/max bounds so they grow and shrink endlessly
                if (f.rx < 5 || f.rx > 75) f.drx *= -1;
                if (f.ry < 5 || f.ry > 60) f.dry *= -1;

                // --- LISSAJOUS FLUTTER ---
                const x = f.cx + Math.sin(time * f.spX + f.phase) * f.rx;
                const y = f.cy + Math.sin(time * f.spY + f.phase) * f.ry;

                // --- LANDING DETECTION ---
                if (y >= this.fireflySkyHeight - 60 && Math.random() < 0.02) {
                    const middle = x + PIXEL_SCALE / 2;
                    const slot = Math.round((middle - firstCentre) / PLANT_SPACING);
                    f.perch = fireflyPerch(plants[slot], middle, y + PIXEL_SCALE / 2);
                    if (f.perch) {
                        f.landedX = x;
                        f.landedY = y;
                        f.landedUntil = time + 4000 + Math.random() * 56000;
                    }
                }

                f.el.style.transform = `translate(${x}px, ${y}px)`;
            }

            this.fireflyRAF = win.requestAnimationFrame(animate);
        };

        this.fireflyRAF = win.requestAnimationFrame(animate);
    }

    private stopFireflies() {
        if (this.fireflyRAF !== null) {
            const win = this.containerEl.ownerDocument.defaultView || window;
            win.cancelAnimationFrame(this.fireflyRAF);
            this.fireflyRAF = null;
        }
    }

    private updateWormHitbox() {
        if (!this.wormHitboxEl || this.wormSegments.length === 0) return;
        const seg = this.wormPixelSize;
        const pad = 2; // padding inside the outline
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const s of this.wormSegments) {
            if (s.x < minX) minX = s.x;
            if (s.y < minY) minY = s.y;
            if (s.x + seg > maxX) maxX = s.x + seg;
            if (s.y + seg > maxY) maxY = s.y + seg;
        }
        this.wormHitboxEl.style.left = `${minX - pad}px`;
        this.wormHitboxEl.style.top = `${minY - pad}px`;
        this.wormHitboxEl.style.width = `${maxX - minX + pad * 2}px`;
        this.wormHitboxEl.style.height = `${maxY - minY + pad * 2}px`;
    }


    /** A host that owns its own task list can use just the canvas and open its native rows. */
    constructor(host: HTMLElement, app: GardenApp, private readonly openCell?: (id: string) => void) {
        super(host);
        this.app = app;
        if (app.store.key.endsWith('/tutorial')) this._viewStateKey += '/tutorial';
        this.example = app.store.key.includes('/examples/');
        if (this.example) this._viewStateKey += app.store.key.slice(app.store.key.indexOf('/examples/'));
        this.notes = new PinnedNotes(app, {
            jump: ({ project, item }) => {
                if (this.panView.active) this.panView.exit();
                if (!EXTRAS && this.boardHidden()) host.querySelector<HTMLElement>('.garden-board-toggle')?.click();
                this.showCell(item.id, project.id);
            },
            menu: ({ project, item }, e) => {
                this.forwardMenu(this.kanbanCell(item.id, project.id), e.clientX, e.clientY);
            },
            unpin: ({ project, item }) => this.togglePin(project.id, item.id),
        });
        this.panView = EXTRAS ? { active: false, exit() { return; } } : new PanView(host, this.contentEl, {
            beforeMove: (entering) => this.beforePanMove(entering),
            afterMove: (entering) => this.afterPanMove(entering),
        });
    }

    private _renderGeneration = 0; // Guards against concurrent onOpen() calls
    private _renderDebounce: number | null = null;
    private _boardDragging = false;
    private _resizeCleanup: (() => void) | null = null;
    private closed = false;
    private sceneRunning = false;
    private inView = true;
    private visibilityObserver?: IntersectionObserver;
    private updateSky?: () => void;
    private readonly motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
    private motionChanged = () => {
        if (EXTRAS || this.fireflyState.length || this.world?.classList.contains('is-snowing')) this.scheduleRender();
    };

    // A hidden Obsidian leaf still shares the active window's animation clock.
    // Watch the content itself so moving it into pan view keeps it live.
    private watchVisibility() {
        if (this.visibilityObserver || typeof IntersectionObserver === 'undefined') return;
        this.visibilityObserver = new IntersectionObserver(entries => {
            // Entering pan view can report removal and reattachment together.
            this.inView = entries[entries.length - 1].isIntersecting;
            this.updateActivity();
        });
        this.visibilityObserver.observe(this.contentEl);
        this.contentEl.ownerDocument.addEventListener('visibilitychange', this.updateActivity);
        this.motionPreference.addEventListener('change', this.motionChanged);
    }

    private updateActivity = () => {
        if (this.closed || !this.inView || this.contentEl.ownerDocument.hidden) {
            this.pauseScene();
            return;
        }
        if (this.sceneRunning || !this.world || this.contentEl.querySelector(':scope > .garden-render-stage')) return;
        this.sceneRunning = true;
        if (!this.world.classList.contains('is-frosty')) {
            this.startAnt();
            this.startFireflies();
        }
        this.startWorm();
        this.startShootingStars();
        this.startPets();
        const snow = this.world.querySelector<HTMLCanvasElement>('.garden-snow-layer');
        const back = this.world.querySelector<HTMLCanvasElement>('.garden-snow-back-layer');
        if (back && snow) this._stopSnowfall = startSnowfall(back, snow, PIXEL_SCALE, snow.hasClass('peak-snow') ? 1.4 : 1);
        if (this.updateSky) {
            this.updateSky();
            this._skyUpdateInterval = window.setInterval(this.updateSky, 60000);
        }
    };

    private pauseScene() {
        if (!this.sceneRunning) return;
        this.sceneRunning = false;
        this.stopAnt();
        this.stopWorm();
        this.stopFireflies();
        this.stopShootingStars();
        this.stopPets();
        this._stopSnowfall?.();
        this._stopSnowfall = null;
        this._skyUpdateInterval = stop(this._skyUpdateInterval);
    }

    private layoutHeld(): boolean {
        return this._boardDragging || this.isCurrentlyDrawing || !!this.touchStroke || !!this._resizeCleanup || this.notes.holdingGrip;
    }

    /** onOpen, debounced, so a run of fast edits draws the garden once. */
    scheduleRender() {
        if (this.closed) return;
        this._renderDebounce = stop(this._renderDebounce);
        const win = this.containerEl.ownerDocument.defaultView || window;
        this._renderDebounce = win.setTimeout(() => {
            this._renderDebounce = null;
            // A sync from another tab or device must not throw away a cell being
            // written, or snatch an item from under the finger: wait until the
            // typing or the drag is done, then render.
            if (this.isTyping() || this.layoutHeld() || this._itemDrag?.isConnected) this.scheduleRender();
            else void this.onOpen();
        }, 80);
    }

    /**
     * A render scheduled (scheduleRender) or under way (onOpen, building its
     * stage): the board on screen is about to be swapped for a new one, which
     * carries no selection.
     */
    private renderPending(): boolean {
        return this._renderDebounce !== null || !!this.contentEl.querySelector(':scope > .garden-render-stage');
    }

    private isTyping(): boolean {
        const active = this.containerEl.ownerDocument.activeElement as HTMLElement | null;
        // A description or a tag being written under a plant's name counts too.
        return !!active && this.contentEl.contains(active) && (active.isContentEditable || active.matches('.seed-meta input, .garden-pins textarea'));
    }

    async onOpen() {
        if (this.closed) return;
        if (this.layoutHeld()) { this.scheduleRender(); return; }
        if (!this.openCell) this.installShortcuts();
        const thisGeneration = ++this._renderGeneration;
        try {
            // Stop animations BEFORE destroying the DOM to prevent stale intervals
            this.pauseScene();

            // Only load from hard drive on the very first render (app startup)
            const persistedState = !this._hasLoadedInitialState ? this.loadViewState() : null;
            
            // Save current scroll positions BEFORE destroying the DOM
            const scrollStates = this.saveScrollPositions();
            const camera = { zoom: this.zoom, x: this.currentTranslateX, key: this.app.store.key };
            
            if (persistedState) {
                // App just started: override camera coordinates with saved ones from data.json
                this.zoom = persistedState.zoom;
                this.currentTranslateX = persistedState.translateX;
                this.currentTranslateY = persistedState.translateY;
                // There may be no board to sample on a cold start.
                scrollStates.selectors.push({
                    selector: '.kanban-scroll-container[0]',
                    scrollLeft: persistedState.kanbanScrollLeft,
                    scrollTop: persistedState.kanbanScrollTop,
                });
            }
            // If no persistedState, we do nothing! this.zoom and this.currentTranslateX naturally persist!


            // Save canvas/camera anchors before DOM is destroyed.
            const oldGroundLineY = this._dynamicGroundLineY;
            const oldViewport = this.viewport;
            const oldGroundRatio = oldViewport ? this.groundScreenRatio(oldViewport) : null;

            const container = this.contentEl;
            if (!container) return;

            container.addClass("garden-container");
            // Build the new garden hidden behind the old one and swap them in one go.
            // Emptying first showed a blank board for as long as the images took to
            // load, then a jump back to the scroll position: the board shook on
            // every edit.
            if (getComputedStyle(container).position === 'static') container.setCssStyles({ position: 'relative' });
                const stage = container.createDiv('garden-render-stage');
            try {
                await this.renderGarden(stage);
            } catch (e) {
                stage.remove();
                throw e;
            }

            // If another onOpen() was triggered while we were rendering, abort this one
            if (this._renderGeneration !== thisGeneration) {
                stage.remove();
                return;
            }
            if (this.layoutHeld()) {
                stage.remove();
                this.scheduleRender();
                return;
            }
            // A drag may have ended while this off-screen stage loaded its images.
            // Adopt the current split instead of restoring the ratio from render start.
            stage.querySelector<HTMLElement>('.garden-canvas-area')?.setCssProps({ '--garden-canvas-flex': `0 0 ${this._splitRatio * 100}%` });
            for (const child of Array.from(container.children)) {
                if (child !== stage) child.remove();
            }
            while (stage.firstChild) container.appendChild(stage.firstChild);
            stage.remove();
            this.settleCamera(false);
            if (!this.openCell) this.drawPins();
            this.restorePeek();
            if (this.isDrawingMode) this.attachDrawingMode();
            // Only transfer tiles when this stage wins. They stay at the same
            // depth below the horizon, even when a taller plant extends the sky.
            const layer = container.querySelector<HTMLElement>('.garden-worm-trail-layer');
            if (layer) {
                const next = new Trail(layer, layer.offsetWidth, layer.offsetHeight);
                if (this.trail) next.adopt(this.trail);
                this.trail = next;
                for (const segment of this._savedWormSegments ?? []) segment.y += this._dynamicGroundLineY - oldGroundLineY;
            }

            // --- VIEW RESTORATION ---
            if (!this._hasLoadedInitialState) {
                this._hasLoadedInitialState = true;
                if (persistedState) this.restoreScrollPositions(scrollStates);

                const win = this.containerEl.ownerDocument.defaultView || window;
                win.requestAnimationFrame(() => {
                    win.requestAnimationFrame(() => {
                        const viewport = this.viewport;
                        const world = this.world;
                        if (!viewport || !world) return;

                        const savedCameraVisible = !!persistedState && this.cameraInView();
                        if (!savedCameraVisible) {
                            const fillWidth = this.openCell || this.touchBoardVisible() ? viewport.offsetWidth / world.offsetWidth : 0;
                            this.zoom = Math.min(this.zoomMax, Math.max(DEFAULT_GARDEN_ZOOM, this.fillHeightZoom(world, viewport), fillWidth));
                            const middlePlantIndex = Math.floor(this.shownPlants().length / 2);
                            const middlePlantWorldX = this.openCell ? world.offsetWidth / 2 : plantCentre(middlePlantIndex);
                            this.currentTranslateX = viewport.offsetWidth / 2 - middlePlantWorldX * this.zoom;
                        }

                        // New saves carry groundRatio. Legacy saves only carry pixel
                        // translateY, so reject visibly stale top/bottom placements.
                        const currentRatio = this.groundScreenRatio(viewport);
                        const wantedRatio = persistedState?.groundRatio ?? currentRatio;
                        const fullScreen = this.fitPhoneGarden(viewport, world);
                        this.anchorGroundToRatio(viewport, world, this.openingGroundRatio(wantedRatio), !savedCameraVisible || fullScreen);
                        this._lastViewportSize = { width: viewport.offsetWidth, height: viewport.offsetHeight };

                        if (!persistedState) {
                            const scrollContainer = this.contentEl.querySelector<HTMLElement>('.kanban-scroll-container');
                            if (scrollContainer) {
                                const middle = (scrollContainer.scrollWidth - scrollContainer.clientWidth) / 2;
                                const cols = scrollContainer.querySelectorAll('.project-column');
                                const firstCol = cols[0] as HTMLElement | undefined;
                                const secondCol = cols[1] as HTMLElement | undefined;
                                const columnStep = firstCol && secondCol
                                    ? secondCol.offsetLeft - firstCol.offsetLeft
                                    : (firstCol?.offsetWidth ?? 0);
                                scrollContainer.scrollLeft = columnStep > 0 && !this.boardOrigin(scrollContainer)
                                    ? Math.round(middle / columnStep) * columnStep
                                    : middle;
                            }
                        }
                        this.saveViewState();
                    });
                });
            } else if (EXTRAS && this.lastFocus !== this.app.focusId) {
                if (this.app.focusId) {
                    if (!this.lastFocus) this.beforeFocus = { ...camera, ratio: oldGroundRatio, scroll: scrollStates };
                    this.focusProject(this.app.gardenData.findIndex(p => p.id === this.app.focusId));
                    const cell = this.kanbanCell(this.app.focusTask ?? this.app.focusId, this.app.focusId);
                    cell?.scrollIntoView({ block: 'center', inline: 'center' });
                } else {
                    const back = this.beforeFocus;
                    if (back && back.key === this.app.store.key && this.viewport && this.world) {
                        this.zoom = back.zoom;
                        this.currentTranslateX = back.x;
                        this.anchorGroundToRatio(this.viewport, this.world, back.ratio ?? DEFAULT_GROUND_SCREEN_RATIO);
                        this.restoreScrollPositions(back.scroll);
                    }
                    this.beforeFocus = null;
                }
                this.lastFocus = this.app.focusId;
            } else {
                // Normal re-render: keep the old horizon on the same screen line even
                // when a taller plant changes the world's sky height.
                this.restoreScrollPositions(scrollStates);
                this.scheduleStableGroundAnchor(oldGroundRatio);
            }
            

            this.watchVisibility();
            this.updateActivity();
            this.onRendered?.();
            


        } catch (e: unknown) {
            console.error("GARDEN CELLS CRASH IN ONOPEN:", e);
            const container = this.contentEl;
            if (container) {
                container.createEl("h2", { text: "Garden crashed" });
                container.createEl("p", { text: String(e) });
            }
        }
    }

    // --- Drawing Mode ---
    private enterDrawingMode() {
        if (this.isDrawingMode) return;
        this.hidePeek();
        this.isDrawingMode = true;
        this.selectedToolEraser = false;
        this.attachDrawingMode();
    }

    private attachDrawingMode() {
        this.containerEl.ownerDocument.documentElement.dataset.drawing = 'on';
        this.showDrawingToolbar();
        const viewport = this.viewport;
        if (!viewport) return;
        viewport.addClass('is-drawing');
        viewport.addEventListener('mousedown', this.handleDrawStart);
        viewport.addEventListener('contextmenu', this.preventContextMenu);
    }

    private exitDrawingMode() {
        this.isDrawingMode = false;
        this.isCurrentlyDrawing = false;
        this.touchStroke = null;
        delete this.containerEl.ownerDocument.documentElement.dataset.drawing;
        this.drawingToolbarEl?.remove();
        this.drawingToolbarEl = null;
        const viewport = this.viewport;
        if (!viewport) return;
        viewport.removeClass('is-drawing');
        viewport.removeEventListener('mousedown', this.handleDrawStart);
        viewport.removeEventListener('contextmenu', this.preventContextMenu);
    }

    private handleDrawStart = (e: MouseEvent) => {
        if (!this.isDrawingMode) return;
        // Middle mouse (button 1) pans instead!
        if (e.button === 1) return; 
        
        // Don't draw/erase if clicking on the toolbar
        if ((e.target as HTMLElement).closest('.drawing-toolbar')) return;

        const viewport = this.viewport;

        if (e.button === 2) {
            // Right click ALWAYS erases, regardless of selected tool
            this.isActivelyErasing = true;
        } else if (e.button === 0) {
            // Left click uses the selected tool
            this.isActivelyErasing = this.selectedToolEraser;
        } else {
            return;
        }

        // Right-dragging with the pencil in hand still shows the eraser.
        viewport?.toggleClass('is-erasing', this.isActivelyErasing);

        this.isCurrentlyDrawing = true;
        this.lastDrawX = -1; // No last point yet: the stroke starts as a dot.
        this.drawOnCanvas(e);
    };

    private preventContextMenu = (e: MouseEvent) => {
        e.preventDefault();
    };

    private screenToCanvasCoords(e: MouseEvent | Touch): { x: number; y: number } | null {
        const layer = this.trail?.layer;
        if (!layer) return null;
        const rect = worldRect(layer);
        if (!rect.width || !rect.height) return null;
        // rect is the CSS-displayed size of the ground (affected by zoom/pan transform)
        // offsetWidth/offsetHeight is its size in world pixels, a trail pixel each
        const scaleX = layer.offsetWidth / rect.width;
        const scaleY = layer.offsetHeight / rect.height;
        return {
            x: (e.clientX - rect.left) * scaleX,
            y: (e.clientY - rect.top) * scaleY
        };
    }

    private drawOnCanvas(e: MouseEvent | Touch) {
        const trail = this.trail;
        if (!trail) return;
        const coords = this.screenToCanvasCoords(e);
        if (!coords) return;

        const brush = this.isActivelyErasing ? 32 : 4;
        const erasing = this.isActivelyErasing;
        const from = this.lastDrawX >= 0 ? { x: this.lastDrawX, y: this.lastDrawY } : coords;
        // All the stroke can reach: the line between its ends, a brush wide, with its square caps.
        const reach = {
            x: Math.min(from.x, coords.x) - brush,
            y: Math.min(from.y, coords.y) - brush,
            width: Math.abs(coords.x - from.x) + 2 * brush,
            height: Math.abs(coords.y - from.y) + 2 * brush,
        };
        trail.draw(reach, (ctx) => {
            ctx.fillStyle = 'rgba(0, 0, 0, 1)';
            ctx.strokeStyle = 'rgba(0, 0, 0, 1)';

            if (erasing) ctx.globalCompositeOperation = 'destination-out';
            if (erasing && this.lastDrawX < 0) {
                // A round eraser, rubbing the tunnels back out.
                ctx.beginPath();
                ctx.arc(coords.x, coords.y, brush / 2, 0, Math.PI * 2);
                ctx.fill();
            } else if (this.lastDrawX >= 0) {
                ctx.lineWidth = brush;
                ctx.lineCap = erasing ? 'round' : 'square';
                ctx.beginPath();
                ctx.moveTo(this.lastDrawX, this.lastDrawY);
                ctx.lineTo(coords.x, coords.y);
                ctx.stroke();
            } else {
                ctx.fillRect(coords.x - brush / 2, coords.y - brush / 2, brush, brush);
            }
        }, !erasing);

        this.lastDrawX = coords.x;
        this.lastDrawY = coords.y;
    }

    private showDrawingToolbar() {
        this.drawingToolbarEl?.remove();
        const viewport = this.viewport;
        if (!viewport) return;

        const toolbar = viewport.createDiv('drawing-toolbar');
        this.drawingToolbarEl = toolbar;
        const frame = canvasGestures && viewport.ownerDocument.querySelector<HTMLElement>('.auth-pill, .garden-files-button');
        if (frame && frame.offsetWidth) {
            toolbar.addClass('is-docked');
            toolbar.setCssProps({ '--frame-width': frame.offsetWidth + 'px', '--frame-height': frame.offsetHeight + 'px' });
            toolbar.setAttribute('role', 'group');
            toolbar.setAttribute('aria-label', 'Drawing tools');
            frame.after(toolbar);
        }
        const row = toolbar.createDiv('drawing-toolbar-row');

        const tools: { glyph: string; label: string; onClick: () => void }[] = [
            { glyph: '✎', label: 'Drawing mode', onClick: () => this.selectTool(false) },
            { glyph: '◇', label: 'Eraser', onClick: () => this.selectTool(true) },
            { glyph: '⌫', label: 'Clear canvas', onClick: () => this.clearDrawing() },
            { glyph: '✕', label: 'Exit drawing mode', onClick: () => this.exitDrawingMode() },
        ];
        for (const tool of tools) {
            const btn = row.createEl('button', {
                cls: 'drawing-toolbar-btn', text: tool.glyph,
                attr: { type: 'button', 'aria-label': tool.label, title: tool.label },
            });
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                tool.onClick();
            });
            btn.addEventListener('mouseenter', () => this.setToolbarLabel(tool.label));
            btn.addEventListener('mouseleave', () => this.setToolbarLabel());
        }

        if (!frame) toolbar.createDiv({ cls: 'drawing-toolbar-label', text: 'Drawing mode' });
        this.updateToolbarUI();
    }

    private selectTool(eraser: boolean) {
        this.selectedToolEraser = eraser;
        this.updateToolbarUI();
    }

    private clearDrawing() {
        this.trail?.clear();
    }

    /** The label under the buttons: what the pointer is over, or the tool in hand. */
    private setToolbarLabel(text = this.selectedToolEraser ? 'Eraser' : 'Drawing mode') {
        const label = this.drawingToolbarEl?.querySelector('.drawing-toolbar-label');
        if (label) label.setText(text);
    }

    private updateToolbarUI() {
        const btns = this.drawingToolbarEl?.querySelectorAll('.drawing-toolbar-btn');
        btns?.[0]?.toggleClass('is-active', !this.selectedToolEraser);
        btns?.[1]?.toggleClass('is-active', this.selectedToolEraser);
        btns?.[0]?.setAttribute('aria-pressed', String(!this.selectedToolEraser));
        btns?.[1]?.setAttribute('aria-pressed', String(this.selectedToolEraser));
        this.setToolbarLabel();
        this.viewport?.toggleClass('is-erasing', this.selectedToolEraser);
    }

    private _viewportObserver: ResizeObserver | null = null;
    /** Stops the falling snow (snowfall.ts); it also stops by itself when its canvas goes. */
    private _stopSnowfall: (() => void) | null = null;
    private _lastViewportSize: { width: number; height: number } | null = null;
    private boardZoom?: { original: number; fitted: number };
    private canvasWidth = 0;
    private _viewportAnchorFrame = 0;

    private isPopupSurface(): boolean {
        return document.documentElement.dataset.context === 'popup';
    }

    /** Where the plant horizon currently sits inside the visible canvas. */
    private groundScreenRatio(viewport: HTMLElement, height = viewport.offsetHeight): number | null {
        if (!height || !Number.isFinite(height)) return null;
        const screenY = this.currentTranslateY + this._dynamicGroundLineY * this.zoom;
        const ratio = screenY / height;
        return Number.isFinite(ratio) ? ratio : null;
    }

    /** A cold-open camera must never strand the plants against the top/bottom edge. */
    private openingGroundRatio(candidate: number | null | undefined): number {
        return candidate !== null
            && candidate !== undefined
            && Number.isFinite(candidate)
            && candidate >= OPEN_GROUND_RATIO_MIN
            && candidate <= OPEN_GROUND_RATIO_MAX
            ? candidate
            : DEFAULT_GROUND_SCREEN_RATIO;
    }

    /**
     * Keep the horizon at a stable screen ratio without disturbing horizontal pan/zoom.
     * `closed`: keep the void out of the pane above and below where the garden allows.
     */
    private anchorGroundToRatio(viewport: HTMLElement, world: HTMLElement, ratio: number, closed = false) {
        if (this.isPopupSurface() || !viewport.offsetHeight) return;
        // A taller pane may require a larger minimum zoom. Resolve that first.
        this.settleCamera(false);
        const safe = Math.max(0.12, Math.min(0.92, ratio));
        const bounds = this.cameraBounds(world, viewport, closed);
        const desired = viewport.offsetHeight * safe - this._dynamicGroundLineY * this.zoom;
        this.currentTranslateY = Math.min(bounds.y.max, Math.max(bounds.y.min, desired));
        this.applyWorldTransform(world, viewport);
    }

    // On the Home Screen, hiding the board can double the pane without
    // changing the saved camera. Fit the garden on entry or rotation only.
    // A deliberate pinch can still reveal the surrounding tile afterwards.
    private fitPhoneGarden(viewport: HTMLElement, world: HTMLElement): boolean {
        if (viewport.ownerDocument.documentElement.dataset.standalone !== 'iphone') return false;
        const fullScreen = this.peeking();
        const original = this.zoom;
        if (fullScreen) {
            const fillWidth = viewport.offsetWidth / (world.offsetWidth || 1);
            this.zoom = Math.min(this.zoomMax, Math.max(original, this.fillHeightZoom(world, viewport), fillWidth));
            if (this.zoom !== original && !this.panView.active) {
                this.boardZoom = { original: this.boardZoom?.original ?? original, fitted: this.zoom };
            }
        } else if (this.boardZoom) {
            if (original === this.boardZoom.fitted) this.zoom = this.boardZoom.original;
            this.boardZoom = undefined;
        }
        if (this.zoom !== original) {
            const center = viewport.offsetWidth / 2;
            this.currentTranslateX = center - (center - this.currentTranslateX) * this.zoom / original;
        }
        if (fullScreen) {
            const { x } = this.cameraBounds(world, viewport, true);
            this.currentTranslateX = Math.min(x.max, Math.max(x.min, this.currentTranslateX));
        }
        return fullScreen;
    }

    /**
     * ResizeObserver can fire through several intermediate side-panel/window sizes.
     * Carry the old horizon ratio into each new height instead of merely clamping a
     * stale pixel translateY (which is what used to put plants against the top).
     */
    private resizeCameraToViewport(viewport: HTMLElement, world: HTMLElement) {
        const next = { width: viewport.offsetWidth, height: viewport.offsetHeight };
        if (!next.width || !next.height) return;

        const previous = this._lastViewportSize;
        const phone = viewport.ownerDocument.documentElement.dataset.standalone === 'iphone';
        if ((this.openCell || phone) && this.canvasWidth && next.width !== this.canvasWidth && !this.isDragging && !this.isTouchPanning) {
            // Keep the same point in view when a phone rotates or a Notion column narrows.
            this.currentTranslateX += (next.width - this.canvasWidth) / 2;
            this.applyWorldTransform(world, viewport);
        }
        this.canvasWidth = next.width;
        if (previous && Math.abs(next.height - previous.height) > 1 && !this.isDragging && !this.isTouchPanning && !this.isPinching) {
            const oldRatio = this.groundScreenRatio(viewport, previous.height);
            const ratio = oldRatio !== null && oldRatio > 0.08 && oldRatio < 0.94
                ? oldRatio
                : DEFAULT_GROUND_SCREEN_RATIO;
            const fullScreen = this.fitPhoneGarden(viewport, world);
            this.anchorGroundToRatio(viewport, world, ratio, fullScreen);
            this.scheduleViewStateSave();
        } else {
            this.settleCamera(false);
        }
        this._lastViewportSize = next;
    }

    /** Run after real layout has settled, not against the hidden render stage's first measurement. */
    private scheduleStableGroundAnchor(ratio: number | null | undefined) {
        if (this.isPopupSurface()) return;
        if (this._viewportAnchorFrame) cancelAnimationFrame(this._viewportAnchorFrame);
        const win = this.containerEl.ownerDocument.defaultView || window;
        this._viewportAnchorFrame = win.requestAnimationFrame(() => {
            this._viewportAnchorFrame = win.requestAnimationFrame(() => {
                this._viewportAnchorFrame = 0;
                const viewport = this.viewport;
                const world = this.world;
                if (!viewport || !world || !viewport.offsetWidth || !viewport.offsetHeight) return;
                this.anchorGroundToRatio(viewport, world, this.openingGroundRatio(ratio));
                this._lastViewportSize = { width: viewport.offsetWidth, height: viewport.offsetHeight };
                this.scheduleViewStateSave();
            });
        });
    }

    // --- Pan view (pan.ts) ---
    // The garden alone on the screen, for fingers. It opens filling the screen
    // from top to bottom with the middle of the pane still in the middle, and
    // gives the zoom and the horizon back when it ends: what stays is how far
    // it was panned.

    private readonly panView: Pick<PanView, 'active' | 'exit'>;
    /** The camera and the board's scroll from before pan view, to give back after it. */
    private _panReturn: { zoom: number; ratio: number | null; scroll: ReturnType<GardenView['saveScrollPositions']> } | null = null;
    /** The world x in the middle of the pane, carried across a move. */
    private _panCentreX = 0;

    private beforePanMove(entering: boolean) {
        const viewport = this.viewport;
        if (!viewport) return;
        this.cancelSettle();
        this._panCentreX = (viewport.offsetWidth / 2 - this.currentTranslateX) / this.zoom;
        // The garden changes size and hands, in and out: a chip from before would point at the wrong spot.
        this.hidePeek();
        if (entering) {
            this._panReturn = { zoom: this.zoom, ratio: this.groundScreenRatio(viewport), scroll: this.saveScrollPositions() };
        }
    }

    private afterPanMove(entering: boolean) {
        const back = this._panReturn;
        if (!entering) this._panReturn = null;
        const viewport = this.viewport;
        const world = this.world;
        if (!viewport || !world || !viewport.offsetWidth || !viewport.offsetHeight) return;
        this.zoom = entering ? Math.max(this.zoom, this.fillHeightZoom(world, viewport)) : back?.zoom ?? this.zoom;
        this.currentTranslateX = viewport.offsetWidth / 2 - this._panCentreX * this.zoom;
        if (entering) this.fitPhoneGarden(viewport, world);
        // In, no void above or below the garden; out, the horizon where it was in the pane.
        this.anchorGroundToRatio(viewport, world, back?.ratio ?? DEFAULT_GROUND_SCREEN_RATIO, entering);
        // This move is already answered: the resize watcher must not carry the old horizon over it again.
        this.canvasWidth = viewport.offsetWidth;
        this._lastViewportSize = { width: viewport.offsetWidth, height: viewport.offsetHeight };
        if (!entering && back) this.restoreScrollPositions(back.scroll);
        this.scheduleViewStateSave();
    }

    async onClose() {
        this.closed = true;
        ++this._renderGeneration;
        this.visibilityObserver?.disconnect();
        this.contentEl.ownerDocument.removeEventListener('visibilitychange', this.updateActivity);
        this.motionPreference.removeEventListener('change', this.motionChanged);
        this._resizeCleanup?.();
        // The garden goes back into its host before anything is saved or torn down.
        this.panView.exit();
        if (this.isDrawingMode) this.exitDrawingMode();
        this.removeShortcuts();
        this._viewportObserver?.disconnect();
        this._viewportObserver = null;
        if (this._viewportAnchorFrame) cancelAnimationFrame(this._viewportAnchorFrame);
        this._viewportAnchorFrame = 0;
        this.cancelSettle();
        // A chip being written in keeps what was written; its timers stop with the view.
        this.hidePeek();
        this.hoverPart(null);
        this._activeSeedId = null;
        this.unwatchSeedPointer();
        this.saveViewStateNow();

        this.pauseScene();
        this.trail?.clear();
        this.trail = null;
        this._renderDebounce = stop(this._renderDebounce);

        for (const [type, fn] of [
            ['mousemove', this.handleKanbanMouseMove],
            ['mouseup', this.handleKanbanMouseUp],
            ['mousemove', this.handleMouseMove],
            ['mouseup', this.handleMouseUp],
        ] as [string, EventListener][]) {
            window.removeEventListener(type, fn);
        }

        const viewport = this.viewport;
        if (!viewport) return;
        for (const [type, fn] of [
            ['mousedown', this.handleMouseDown],
            ['wheel', this.handleWheel],
            ['touchstart', this.handleTouchStart],
            ['touchmove', this.handleTouchMove],
            ['touchend', this.handleTouchEnd],
            ['touchcancel', this.handleTouchEnd],
        ] as [string, EventListener][]) {
            viewport.removeEventListener(type, fn);
        }
    }



    // --- Kanban Panning ---
    private handleKanbanMouseDown = (e: MouseEvent) => {
        const container = e.currentTarget as HTMLElement;
        
        // Middle mouse (button 1) pans EVERYWHERE.
        const isMiddle = e.button === 1;
        
        // Check if we clicked on an actual interactive element
        const interactable = (e.target as HTMLElement).closest(
            '.garden-item, .seed-content, .seed-meta, .zone-add-btn, .add-column-btn, .column-drag-handle'
        );
        
        // Left mouse (button 0) pans only if NOT interactable
        const isLeftEmpty = e.button === 0 && !interactable;

        if (isMiddle || isLeftEmpty) {
            e.preventDefault();
            const focused = container.ownerDocument.activeElement;
            if (isLeftEmpty && focused instanceof HTMLElement && container.contains(focused)) focused.blur();
            this.clearSelection(); // Clear multi-selection when clicking empty space
            this.isPanningKanban = true;
            this.kanbanStartX = e.clientX;
            this.kanbanStartY = e.clientY;
            this.kanbanScrollLeft = container.scrollLeft;
            this.kanbanScrollTop = container.scrollTop;
            container.setCssStyles({ cursor: 'grabbing', userSelect: 'none' });

            window.addEventListener('mousemove', this.handleKanbanMouseMove);
            window.addEventListener('mouseup', this.handleKanbanMouseUp);
        }
    };

    private handleKanbanMouseMove = (e: MouseEvent) => {
        if (!this.isPanningKanban) return;
        const container = this.contentEl.querySelector<HTMLElement>('.kanban-scroll-container');
        if (!container) return;

        const dx = e.clientX - this.kanbanStartX;
        const dy = e.clientY - this.kanbanStartY;
        
        container.scrollLeft = this.kanbanScrollLeft - dx;
        container.scrollTop = this.kanbanScrollTop - dy;
    };

    private handleKanbanMouseUp = () => {
        if (!this.isPanningKanban) return;
        this.isPanningKanban = false;
        const container = this.contentEl.querySelector<HTMLElement>('.kanban-scroll-container');
        if (container) {
            container.setCssStyles({ cursor: '', userSelect: '' });
        }
        window.removeEventListener('mousemove', this.handleKanbanMouseMove);
        window.removeEventListener('mouseup', this.handleKanbanMouseUp);
        
        this.scheduleViewStateSave(); 
    };
    private handleMouseDown = (e: MouseEvent) => {
        // Working in the pinned chip: do not pan the garden under it.
        if (this.inPeek(e.target)) return;
        // Middle mouse pans even in drawing mode!
        if (this.isDrawingMode && e.button !== 1) return; 
        
        const isMiddle = e.button === 1;
        this._mouseDownAt = { x: e.clientX, y: e.clientY };
        const target = e.target as HTMLElement;
        // Check if we clicked a plant part or interactable element
        const isInteractable = target.closest('[data-item-id]');
        
        // Middle mouse pans EVERYWHERE. Left mouse pans only on empty space.
        if (isMiddle || (e.button === 0 && !isInteractable)) {
            e.preventDefault();
            this.isDragging = true;
            this.cancelSettle();
            const world = this.world;
            const vp = this.viewport;
            const b = world && vp ? this.cameraBounds(world, vp) : null;
            this.startX = e.clientX - (b ? this.rawAxis(this.currentTranslateX, b.x) : this.currentTranslateX);
            this.startY = e.clientY - (b ? this.rawAxis(this.currentTranslateY, b.y) : this.currentTranslateY);
            vp?.addClass('is-panning');
        }
    };

    private handleMouseMove = (e: MouseEvent) => {
        // Drawing on canvas
        if (this.isDrawingMode && this.isCurrentlyDrawing) {
            this.drawOnCanvas(e);
            return;
        }
        if (!this.isDragging) return;
        e.preventDefault();

        const viewport = this.viewport;
        const world = this.world;
        if (!viewport || !world) return;

        // A drag, not a click: the garden moves on, and the chip goes.
        const down = this._mouseDownAt;
        if (this._peek && (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) >= 6)) this.hidePeek();
        const b = this.cameraBounds(world, viewport);
        this.currentTranslateX = this.softAxis(e.clientX - this.startX, b.x);
        this.currentTranslateY = this.softAxis(e.clientY - this.startY, b.y);
        this.applyWorldTransform(world, viewport);
    };

    private handleMouseUp = () => {
        const viewport = this.viewport;
        if (this.isDragging) {
            this.isDragging = false;
            viewport?.removeClass('is-panning');
            this.settleCamera();
        }
        if (this.isDrawingMode && this.isCurrentlyDrawing) {
            this.isCurrentlyDrawing = false;
            this.isActivelyErasing = false;
            // The stroke is over: back to the cursor of the tool in hand.
            viewport?.toggleClass('is-erasing', this.selectedToolEraser);
        }
    };

    private handleWheel = (e: WheelEvent) => {
        if (this.inPeek(e.target)) return;
        const viewport = this.viewport;
        const world = this.world;
        if (!viewport || !world) return;
        this.cancelPeekHover();
        if (this._peek) this.hidePeek();
        // A wheel has no release, so the camera settles once it goes quiet.
        this.cancelSettle();
        this._settleTimeout = window.setTimeout(() => this.settleCamera(), 140);

        if (e.ctrlKey || e.metaKey) {
            // --- ZOOM ---
            e.preventDefault();
            const delta = -e.deltaY * 0.005;
            const newZoom = Math.max(this.minZoomFor(world, viewport), Math.min(this.zoomMax, this.zoom + delta));

            // Zoom toward cursor position (Standard 2D camera math)
            const rect = viewport.getBoundingClientRect();
            const cursorX = e.clientX - rect.left;
            const cursorY = e.clientY - rect.top;

            // Calculate the world coordinates currently under the cursor
            const worldX = (cursorX - this.currentTranslateX) / this.zoom;
            const worldY = (cursorY - this.currentTranslateY) / this.zoom;

            // Adjust translate to keep those coordinates under the cursor at the new zoom
            this.currentTranslateX = cursorX - (worldX * newZoom);
            this.currentTranslateY = cursorY - (worldY * newZoom);

            this.zoom = newZoom;
            this.applyWorldTransform(world, viewport);
            this.scheduleViewStateSave(); 
        } else {
            // --- PAN VERTICALLY (and horizontally if no horizontal scrollbar) ---
            e.preventDefault();
            const b = this.cameraBounds(world, viewport);
            this.currentTranslateX = this.softAxis(this.rawAxis(this.currentTranslateX, b.x) - e.deltaX, b.x);
            this.currentTranslateY = this.softAxis(this.rawAxis(this.currentTranslateY, b.y) - e.deltaY, b.y);
            this.applyWorldTransform(world, viewport);
        }
    };




    /** A common landing point for a two-finger tap and the keyboard's 0 key. */
    fitGarden() {
        const viewport = this.viewport;
        const world = this.world;
        if (!viewport || !world || !viewport.offsetWidth || !viewport.offsetHeight) return;
        this.cancelSettle();
        this.hidePeek();
        this.zoom = this.minZoomFor(world, viewport);
        if (this.example) {
            const plants = this.shownPlants().length;
            const width = plants === 1 ? world.offsetWidth : plants * PLANT_SPACING + 80;
            this.zoom = Math.min(viewport.offsetWidth / width, viewport.offsetHeight / world.offsetHeight * VOID_FIT);
        }
        this.currentTranslateX = (viewport.offsetWidth - world.offsetWidth * this.zoom) / 2;
        this.currentTranslateY = (viewport.offsetHeight - world.offsetHeight * this.zoom) / 2;
        this.applyWorldTransform(world, viewport);
        this.settleCamera(false);
        this.scheduleViewStateSave();
    }

    /**
     * Aim the camera at one plant so it fills the viewport: as wide as one
     * plant slot, or smaller when the plant is tall or deep. Used by the popup;
     * does nothing while there is nothing to show.
     */
    focusProject(index: number) {
        const viewport = this.viewport;
        const world = this.world;
        const all = this.app.gardenData;
        if (!viewport || !world || all.length === 0) return;
        const project = all[Math.max(0, Math.min(all.length - 1, index))];
        // Where it is drawn: a plant with a hidden tag is not, so there is nothing to aim at.
        const i = this.shownPlants().indexOf(project);
        if (i === -1) return;
        const vw = viewport.offsetWidth || 320;
        const vh = viewport.offsetHeight || 320;
        const extents = this.calculateProjectExtents(project);
        const margin = 42;
        // Leave more of the scene around a focused plant. The popup used to zoom
        // tiny seedlings until they filled nearly the whole window.
        const horizon = 0.64;
        const above = extents.aboveHeight + margin;
        const below = Math.max(extents.undergroundDepth, 40) + margin;
        // Width: the sprite itself (renderPlantSprite leaves it on the wrapper) plus room on each side.
        const wrapper = Array.from(this.contentEl.querySelectorAll<HTMLElement>('.garden-plant-wrapper'))
            .find(el => el.dataset.projectId === project.id);
        const spriteWidth = Number(wrapper?.dataset.width) || STEM_ORIGIN_WIDTH * PIXEL_SCALE;
        const widthBasis = Math.max(spriteWidth + 2 * margin, 300);
        const fit = Math.min(vw / widthBasis, (vh * horizon) / above, (vh * (1 - horizon)) / below);
        // A little breathing room after fitting keeps the focused plant contextual.
        const comfortableFit = fit * 0.84;
        this.zoom = Math.max(this.zoomMin, Math.min(this.zoomMax, 0.9, comfortableFit));
        this.currentTranslateX = vw / 2 - (plantCentre(i) + this.exampleInset) * this.zoom;
        this.currentTranslateY = vh * horizon - this._dynamicGroundLineY * this.zoom;
        this.applyWorldTransform(world, viewport);
        this.settleCamera(false);
        this.scheduleViewStateSave();
    }

    /**
     * Where a new item goes, as an item's x (see GardenItem): on the ground in
     * the middle of the camera's view. The plants stand in front of the items,
     * and the camera likes to look straight at one, so it goes to the gap
     * between plants nearest the middle that is in view and has nothing in it
     * yet (`taken` are the items' x). With no such gap, the middle itself, or
     * looking out into the void, the nearest bit of the garden.
     */
    itemSpot(taken: number[]): number {
        const width = this.world?.offsetWidth || 0;
        const margin = PLANT_SPACING / 4;
        const slice = this.visibleSlice() ?? { left: 0, right: width };
        const inWorld = (x: number) => Math.max(margin, Math.min(width - margin, x));
        const middle = worldToSlot(inWorld((slice.left + slice.right) / 2));
        const from = worldToSlot(inWorld(slice.left + margin));
        const to = worldToSlot(inWorld(slice.right - margin));
        // The gaps are the whole slots: 0 before the first plant, 1 after it, and so on.
        const gaps: number[] = [];
        for (let gap = 0; gap <= this.shownPlants().length; gap++) {
            if (gap >= from && gap <= to) gaps.push(gap);
        }
        gaps.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
        return gaps.find(gap => taken.every(x => Math.abs(x - gap) > 0.3)) ?? middle;
    }

    /** The slice of the world the camera shows, in world coordinates. Null before the pane is laid out. */
    private visibleSlice(): { left: number; right: number } | null {
        const viewport = this.viewport;
        if (!viewport || !viewport.offsetWidth || !(this.zoom > 0)) return null;
        const left = -this.currentTranslateX / this.zoom;
        return { left, right: left + viewport.offsetWidth / this.zoom };
    }

    /** The two elements the camera works on. Null between renders. */
    private get viewport(): HTMLElement | null {
        return this.contentEl.querySelector('.garden-canvas-viewport');
    }

    private get world(): HTMLElement | null {
        return this.contentEl.querySelector('.garden-world');
    }

    /** The furthest out the camera goes: the whole garden in the pane, with a rim of void around it. */
    private minZoomFor(world: HTMLElement, viewport: HTMLElement): number {
        if (this.openCell) {
            return Math.min(this.zoomMax, Math.max(this.zoomMin, this.fillHeightZoom(world, viewport),
                viewport.offsetWidth / (world.offsetWidth || 1)));
        }
        const fit = Math.min(
            viewport.offsetWidth / (world.offsetWidth || 1),
            viewport.offsetHeight / (world.offsetHeight || 1),
        ) * VOID_FIT;
        return Math.min(this.zoomMax, Math.max(this.zoomMin, fit));
    }

    /** The zoom at which the garden fills the pane from top to bottom. */
    private fillHeightZoom(world: HTMLElement, viewport: HTMLElement): number {
        return Math.min(this.zoomMax, viewport.offsetHeight / (world.offsetHeight || 1));
    }

    private touchBoardVisible(): boolean {
        return !this.peeking() && window.matchMedia('(pointer: coarse)').matches;
    }

    /** In the touch board, settle against the garden's edge. Zooming out still
     * reveals the void around a smaller garden. Pan view allows a rim at any zoom. */
    private cameraBounds(world: HTMLElement, viewport: HTMLElement, closed = false) {
        const reach = this.openCell || closed || this.touchBoardVisible() ? 0 : VOID_REACH;
        const axis = (view: number, size: number) => {
            const span = size * this.zoom;
            const rim = view * reach;
            const min = view - span - rim;
            const max = rim;
            if (min >= max) {
                const centre = (view - span) / 2;
                return { min: centre, max: centre };
            }
            return { min, max };
        };
        return {
            x: axis(viewport.offsetWidth, world.offsetWidth),
            y: axis(viewport.offsetHeight, world.offsetHeight),
        };
    }

    /** A raw position past an edge, stretched: it gives less the further it goes. */
    private softAxis(raw: number, b: { min: number; max: number }): number {
        const stretch = (o: number) => RUBBER_REACH * (1 - 1 / (o / RUBBER_REACH + 1));
        if (raw < b.min) return b.min - stretch(b.min - raw);
        if (raw > b.max) return b.max + stretch(raw - b.max);
        return raw;
    }

    /** The inverse of softAxis: where the finger would be for a stretched position. */
    private rawAxis(shown: number, b: { min: number; max: number }): number {
        const unstretch = (r: number) => RUBBER_REACH * (1 / (1 - Math.min(r, RUBBER_REACH - 1) / RUBBER_REACH) - 1);
        if (shown < b.min) return b.min - unstretch(b.min - shown);
        if (shown > b.max) return b.max + unstretch(shown - b.max);
        return shown;
    }

    private _mouseDownAt: { x: number; y: number } | null = null;
    private _settleFrame = 0;
    private _settleTimeout: number | null = null;

    private cancelSettle() {
        if (this._settleFrame) cancelAnimationFrame(this._settleFrame);
        this._settleFrame = 0;
        if (this._settleTimeout) window.clearTimeout(this._settleTimeout);
        this._settleTimeout = null;
    }

    /** Bring the camera back inside the garden: eased after a gesture, at once otherwise. */
    private settleCamera(animate = true) {
        const viewport = this.viewport;
        const world = this.world;
        if (!viewport || !world || !viewport.offsetWidth) return;
        this.cancelSettle();
        const floor = this.minZoomFor(world, viewport);
        if (this.zoom < floor) {
            const cx = viewport.offsetWidth / 2, cy = viewport.offsetHeight / 2;
            this.currentTranslateX = cx - ((cx - this.currentTranslateX) / this.zoom) * floor;
            this.currentTranslateY = cy - ((cy - this.currentTranslateY) / this.zoom) * floor;
            this.zoom = floor;
            this.applyWorldTransform(world, viewport);
        }
        const b = this.cameraBounds(world, viewport);
        const toX = Math.min(b.x.max, Math.max(b.x.min, this.currentTranslateX));
        const toY = Math.min(b.y.max, Math.max(b.y.min, this.currentTranslateY));
        if (toX === this.currentTranslateX && toY === this.currentTranslateY) return;
        if (!animate) {
            this.currentTranslateX = toX;
            this.currentTranslateY = toY;
            this.applyWorldTransform(world, viewport);
            return;
        }
        const fromX = this.currentTranslateX, fromY = this.currentTranslateY;
        const start = performance.now();
        const step = (now: number) => {
            const t = Math.min(1, (now - start) / 260);
            const e = 1 - Math.pow(1 - t, 3);
            this.currentTranslateX = fromX + (toX - fromX) * e;
            this.currentTranslateY = fromY + (toY - fromY) * e;
            this.applyWorldTransform(world, viewport);
            this._settleFrame = t < 1 ? window.requestAnimationFrame(step) : 0;
            if (t === 1) this.scheduleViewStateSave();
        };
        this._settleFrame = window.requestAnimationFrame(step);
    }


    // --- Peeking at one part with the board hidden ---
    // With the board out of the way the garden speaks for itself, one part at a
    // time: hover a flower, a stem piece, a root, a mineral or the seed (or tap
    // it) and that part is ringed, with its one cell beside it in a chip, in the
    // board's own look. A click or a tap pins the chip; pinned, a double-click
    // or a second tap writes in it and a right-click or a hold opens the cell's
    // menu, through the board's own cell. In pan view only the pin button
    // takes taps, leaving the rest of the chip free for gestures.

    private readonly notes: PinnedNotes;

    private drawPins() {
        const area = this.viewport?.parentElement;
        if (area) this.notes.render(area, this.shownPlants());
    }

    private togglePin(projectId: string, itemId: string) {
        // Capture the preview before hiding it, including when its own menu
        // triggered the pin. A board-only pin has no preview to anchor to.
        const chip = this._peek?.projectId === projectId && this._peek.itemId === itemId ? this._peekEl : null;
        this.notes.toggle(projectId, itemId, chip);
        chip?.addClass('is-instant');
        this.hidePeek();
        this.drawPins();
    }

    /** The part the chip speaks for, by the ids its board cell carries. */
    private _peek: { itemId: string; projectId: string } | null = null;
    private _peekPinned = false;
    /** A cell a menu grew in the garden, while its chip waits for its first words (newCell). */
    private _peekDraft: string | null = null;
    private _peekEl: HTMLElement | null = null;
    /** The part wearing the ring, and the ring (ringOf), drawn beside it on its plant. */
    private _peekPart: HTMLElement | null = null;
    private _peekRing: HTMLCanvasElement | null = null;
    /** The part under the mouse, lit, with its board cell. */
    private _hoverPart: HTMLElement | null = null;
    private _peekHoverTimer: number | null = null;
    private _peekHoverPart: HTMLElement | null = null;
    private _peekHideTimer: number | null = null;
    private _touchTap: { x: number; y: number; t: number } | null = null;
    /** Per garden drawn: settles once its plants are drawn, part by part (renderPlantSprite). */
    private _plantsDrawn = new WeakMap<HTMLElement, Promise<unknown>>();

    /**
     * Right-click in the garden: on a plant's part, that cell's menu; anywhere else
     * on a plant, the plant's own menu. The same menus as on the board, opened where
     * the pointer is, so they work with the board hidden too. There the part's chip
     * stays pinned while its menu is open, so what a choice changes shows on it.
     */
    private handleGardenContextMenu = (e: MouseEvent) => {
        if (this.isDrawingMode || this.inPeek(e.target)) return;
        e.preventDefault();
        const part = this.partAt(e.clientX, e.clientY, e.target);
        const ids = part ? this.partIds(part) : null;
        if (part && ids) {
            if (this.boardHidden() && !this.panView.active) this.showPeek(part, true);
            if (this.forwardMenu(this.kanbanCell(ids.itemId, ids.projectId), e.clientX, e.clientY)) return;
        }
        if (this._peek) this.hidePeek();
        const project = this.plantAt(e.clientX, e.clientY);
        if (project) this.forwardMenu(this.kanbanCell(project.id, project.id), e.clientX, e.clientY);
    };

    /** Open a board cell's own menu at a point on screen. */
    private forwardMenu(cell: HTMLElement | null, clientX: number, clientY: number): boolean {
        if (!cell) return false;
        cell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: false, cancelable: true, clientX, clientY, button: 2 }));
        return true;
    }

    /**
     * A finger held on a part while the garden speaks for itself: its chip,
     * pinned, and its cell's menu, as a right-click gives. Pan view only shows.
     */
    private holdPart(clientX: number, clientY: number, target: EventTarget | null) {
        if (this.isDrawingMode) return;
        const part = this.partAt(clientX, clientY, target);
        const ids = part ? this.partIds(part) : null;
        if (!part || !ids) return;
        this.showPeek(part, true);
        if (!this.panView.active) this.forwardMenu(this.kanbanCell(ids.itemId, ids.projectId), clientX, clientY);
    }

    private boardHidden(): boolean {
        return document.documentElement.dataset.board === 'hidden';
    }

    /** Whether the garden's parts speak for themselves: with the board hidden, and in pan view, which covers it. */
    private peeking(): boolean {
        return this.boardHidden() || this.panView.active;
    }

    /** The plant under a point in the viewport, if the point is on it. */
    private plantAt(clientX: number, clientY: number): ProjectData | null {
        const viewport = this.viewport;
        if (!viewport) return null;
        const rect = viewport.getBoundingClientRect();
        const wx = (clientX - rect.left - this.currentTranslateX) / this.zoom - this.exampleInset;
        const wy = (clientY - rect.top - this.currentTranslateY) / this.zoom;
        const index = Math.round((wx - WORLD_PADDING - PLANT_SPACING / 2) / PLANT_SPACING);
        const project = this.shownPlants()[index];
        if (!project || Math.abs(wx - plantCentre(index)) > PLANT_SPACING * 0.3) return null;
        const extents = this.calculateProjectExtents(project);
        const ground = this._dynamicGroundLineY;
        if (wy < ground - extents.aboveHeight - 60 || wy > ground + extents.undergroundDepth + 60) return null;
        return project;
    }

    /**
     * The plant part under a point. A sprite's box is mostly see-through, so the
     * topmost part with a pixel of its own there wins; a point on none of their
     * pixels falls back to the topmost box, an easy target for a finger.
     * `target` is what the pointer or the finger is on: off every box there is
     * no part, and nothing more to look up.
     */
    private partAt(clientX: number, clientY: number, target: EventTarget | null): HTMLElement | null {
        const on = target as HTMLElement | null;
        const box = on && typeof on.closest === 'function' ? on.closest<HTMLElement>(PART) : null;
        if (!box) return null;
        for (const el of this.containerEl.ownerDocument.elementsFromPoint(clientX, clientY)) {
            if (el.matches(PART) && drawnAt(el as HTMLElement, clientX, clientY)) return el as HTMLElement;
        }
        return box;
    }

    /** The ids a part carries: its cell's, and its plant's. */
    private partIds(part: HTMLElement): { itemId: string; projectId: string } | null {
        const itemId = part.dataset.itemId;
        const projectId = part.closest<HTMLElement>('.garden-plant-wrapper')?.dataset.projectId;
        return itemId && projectId ? { itemId, projectId } : null;
    }

    removePressedPlant(id: string) {
        if (this._peek?.projectId === id) this.hidePeek();
        for (const part of Array.from(this.contentEl.querySelectorAll<HTMLElement>('.garden-plant-wrapper, .project-column'))) {
            if (part.dataset.projectId === id) part.remove();
        }
    }

    /**
     * A part of the garden in `viewport`, found by its cell's id: on its plant,
     * or on another one when a sync has moved the cell there.
     */
    private findPart(viewport: HTMLElement, itemId: string, projectId: string): HTMLElement | null {
        const parts = Array.from(viewport.querySelectorAll<HTMLElement>(PART)).filter(el => el.dataset.itemId === itemId);
        const own = parts.find(el => this.partIds(el)?.projectId === projectId);
        if (!own && this.app.pressedPage(projectId, itemId)) return null;
        return own ?? parts[0] ?? null;
    }

    /** What a part's cell holds: its item and zone, or for the seed its plant's name. */
    private peekCell(itemId: string, projectId: string): { project: ProjectData; zone: LayerName | null; item: LayerItem | null; text: string } | null {
        const project = this.app.gardenData.find(p => p.id === projectId);
        if (!project) return null;
        if (itemId === project.id) return { project, zone: null, item: null, text: project.seed };
        for (const zone of ['flowers', 'stem', 'roots', 'minerals'] as const) {
            const item = project[zone].find(i => i.id === itemId);
            if (item) return { project, zone, item, text: item.content };
        }
        return null;
    }

    /** With the board on screen, a part's tap brings its cell into view (and startles the fireflies on it). */
    private focusPart(part: HTMLElement) {
        const ids = this.partIds(part);
        if (!ids) return;
        if (part.matches('.garden-stem-part, .garden-flower-part')) this.scareFireflies(ids.projectId);
        if (this.openCell) this.openCell(ids.itemId);
        else this.focusKanbanCell(ids.itemId, ids.projectId);
    }

    /** Ring `part` and put its cell beside it: pinned, or for as long as the pointer stays. */
    private showPeek(part: HTMLElement, pinned: boolean, instant = false) {
        const ids = this.partIds(part);
        const cell = ids ? this.peekCell(ids.itemId, ids.projectId) : null;
        const viewport = part.closest<HTMLElement>('.garden-canvas-viewport');
        if (!ids || !cell || !viewport) {
            this.hidePeek();
            return;
        }
        this.cancelPeekHover();
        this.cancelPeekHide();
        // Moving on from a chip being written in keeps what was written.
        if (this._peek?.itemId !== ids.itemId || this._peekEl?.parentElement !== viewport) this.finishPeekEdit(true);
        let chip = this._peekEl;
        if (!chip || chip.parentElement !== viewport) {
            chip?.remove();
            chip = this._peekEl = this.createPeekChip(viewport);
        }
        if (this._peekPart !== part) {
            this._peekPart?.removeClass('garden-part-peeked');
            part.addClass('garden-part-peeked');
            this._peekPart = part;
            this.ringPart(part);
        }
        this._peek = ids;
        this._peekPinned = pinned;
        if (!chip.hasClass('is-editing')) this.fillPeekChip(chip, cell);
        // Pinned, the chip is the selected cell: a second tap on it edits (touch.ts).
        chip.toggleClass('is-selected', pinned);
        chip.toggleClass('is-instant', instant);
        this.placePeek();
        chip.addClass('is-visible');
        if (instant) {
            const win = this.containerEl.ownerDocument.defaultView || window;
            const shown = chip;
            win.requestAnimationFrame(() => win.requestAnimationFrame(() => shown.removeClass('is-instant')));
        }
    }

    /** The chip, one per garden drawn: a cell's look, and the way to its edit and its menu. */
    private createPeekChip(viewport: HTMLElement): HTMLElement {
        const chip = viewport.createDiv('garden-peek-chip');
        chip.addEventListener('dblclick', (e) => {
            e.stopPropagation();
            this.startPeekEdit();
        });
        chip.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const peek = this._peek;
            if (!peek || this.panView.active || chip.hasClass('is-editing')) return;
            this.forwardMenu(this.kanbanCell(peek.itemId, peek.projectId), e.clientX, e.clientY);
        });
        chip.addEventListener('keydown', (e) => {
            if (!chip.hasClass('is-editing')) return;
            e.stopPropagation();
            if (isComposing(e) || e.defaultPrevented) return;
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                this.finishPeekEdit(true);
            } else if (e.key === 'Escape') {
                e.preventDefault();
                this.finishPeekEdit(false);
            }
        });
        // A longer text widens the chip: keep it beside its part and in the pane.
        chip.addEventListener('input', () => this.placePeek());
        chip.addEventListener('focusout', () => this.finishPeekEdit(true));
        return chip;
    }

    private fillPeekChip(chip: HTMLElement, cell: NonNullable<ReturnType<GardenView['peekCell']>>) {
        chip.empty();
        chip.dataset.id = cell.item?.id ?? cell.project.id;
        chip.toggleClass('is-seed', !cell.zone);
        chip.toggleClass('is-highlighted', !!cell.item?.highlighted);
        if (cell.zone) {
            zoneIcon(chip, cell.zone, ZONE_LABELS[cell.zone]);
        }
        const text = chip.createSpan({ cls: 'garden-peek-text' });
        if (cell.item) drawTitle(text, cell.item);
        else text.setText(cell.text);
        if (EXTRAS) showDates(text, cell.item ?? cell.project);
        if (cell.zone && cell.item?.id === this._peekDraft) text.dataset.placeholder = ZONE_PLACEHOLDERS[cell.zone];
        // The seed wears its plant's hue, as on the board.
        if (!cell.zone) text.style.filter = `hue-rotate(${cell.project.hue ?? 0}deg)`;
        // Its people, as on the board: after the text, never in it.
        const people = assigneesOf(cell.item);
        if (people.length > 0) chip.appendChild(this.assigneesEl(people));
        if (cell.item && cell.item.id !== this._peekDraft) {
            const id = cell.item.id;
            const label = this.notes.has(cell.project.id, id) ? 'Unpin from garden' : 'Pin to garden';
            const pin = chip.createEl('button', {
                cls: 'garden-peek-pin', attr: { type: 'button', title: label, 'aria-label': label },
            });
            pin.onclick = e => {
                e.stopPropagation();
                this.togglePin(cell.project.id, id);
            };
        }
    }

    /**
     * Put the ring (ringOf) round `part`: its own canvas on the part's plant,
     * over the part and its neighbours, turned the way the part is. Outside
     * the part itself, so the hue, the silhouette's filter or mask and its
     * fading, which the part wears, leave the ring as it is. A sprite that
     * could not be read gets none: the chip beside it says which part it is.
     */
    private ringPart(part: HTMLElement) {
        this._peekRing?.remove();
        this._peekRing = null;
        const sprite = spriteOf(part);
        const stem = part.parentElement;
        const wrapper = stem?.parentElement;
        if (!sprite || !stem || !wrapper) return;
        const ring = ringOf(sprite);
        const canvas = this._peekRing = wrapper.createEl('canvas', { cls: 'garden-peek-ring' });
        canvas.width = ring.width;
        canvas.height = ring.height;
        canvas.getContext('2d')?.putImageData(ring, 0, 0);
        // The part's box on its plant, grown by the ring on every side.
        const artX = part.offsetWidth / sprite.width, artY = part.offsetHeight / sprite.height;
        canvas.style.left = `${stem.offsetLeft + part.offsetLeft}px`;
        canvas.style.top = `${stem.offsetTop + part.offsetTop - RING * artY}px`;
        canvas.style.width = `${part.offsetWidth + 2 * RING * artX}px`;
        canvas.style.height = `${part.offsetHeight + 2 * RING * artY}px`;
        canvas.style.transform = part.style.transform;
    }

    /**
     * Put the chip beside its part and never on it: to its right, else its left,
     * else above or below it, whichever fits the pane without covering the part
     * or being pushed along the most, and covers the fewest of the other parts.
     * The part is its own pixels and its ring, not its mostly see-through box.
     * The buttons in the top corners keep clear.
     */
    private placePeek() {
        const chip = this._peekEl;
        const part = this._peekPart;
        const viewport = chip?.parentElement;
        if (!chip || !viewport || !part?.isConnected) return;
        const frame = viewport.getBoundingClientRect();
        const inFrame = (r: { left: number; top: number; right: number; bottom: number }) =>
            ({ left: r.left - frame.left, top: r.top - frame.top, right: r.right - frame.left, bottom: r.bottom - frame.top });
        const box = inFrame(drawnRect(part, RING));
        const w = chip.offsetWidth, h = chip.offsetHeight;
        // The other parts near enough for the chip to reach, by their own pixels too.
        const reach = { left: box.left - w - 16, top: box.top - h - 16, right: box.right + w + 16, bottom: box.bottom + h + 16 };
        const others = Array.from(viewport.querySelectorAll<HTMLElement>(PART))
            .filter(el => {
                if (el === part) return false;
                const b = inFrame(worldRect(el));
                return b.right > reach.left && b.left < reach.right && b.bottom > reach.top && b.top < reach.bottom;
            })
            .map(el => inFrame(drawnRect(el)));
        // Place the next preview around existing notes. Never move a note
        // that is already pinned to make room for a new one.
        const notes = Array.from(viewport.parentElement?.querySelectorAll('.garden-pin, .garden-pin-body:not([hidden])') ?? [])
            .map(el => inFrame(el.getBoundingClientRect()));
        const overlap = (a: typeof box, x: number, y: number) =>
            Math.max(0, Math.min(x + w, a.right) - Math.max(x, a.left)) * Math.max(0, Math.min(y + h, a.bottom) - Math.max(y, a.top));
        const vw = viewport.clientWidth, vh = viewport.clientHeight;
        const gap = 8, edge = 8;
        const doc = this.containerEl.ownerDocument;
        let clear = 0;
        for (const el of Array.from(doc.querySelectorAll<HTMLElement>('.garden-board-toggle, .garden-bell-toggle, .garden-pan-toggle, .garden-pan-exit, .auth-pill, .garden-files-button'))) {
            const b = el.getBoundingClientRect();
            if (b.width && b.height) clear = Math.max(clear, b.bottom + 6 - frame.top);
        }
        const top = Math.max(edge, Math.min(clear, vh / 3));
        const midX = (box.left + box.right - w) / 2;
        const midY = (box.top + box.bottom - h) / 2;
        const spots = [
            { x: box.right + gap, y: midY },
            { x: box.left - gap - w, y: midY },
            { x: midX, y: box.top - gap - h },
            { x: midX, y: box.bottom + gap },
        ];
        let best = { x: edge, y: top };
        let bestCost = Infinity;
        spots.forEach((spot, i) => {
            const x = Math.min(Math.max(edge, spot.x), vw - edge - w);
            const y = Math.min(Math.max(top, spot.y), vh - edge - h);
            // Covering the part is out; covering a neighbour is weighed against being pushed off the spot.
            const covered = overlap(box, x, y);
            const hidden = others.reduce((sum, other) => sum + overlap(other, x, y), 0);
            const obscured = notes.reduce((sum, note) => sum + overlap(note, x, y), 0);
            const cost = covered * 100 + obscured * 10 + hidden / 2 + Math.abs(x - spot.x) + Math.abs(y - spot.y) + i;
            if (cost < bestCost) {
                bestCost = cost;
                best = { x, y };
            }
        });
        chip.style.left = `${Math.round(best.x)}px`;
        chip.style.top = `${Math.round(best.y)}px`;
    }

    /** Write in the pinned chip, as double-clicking its board cell would. Pan view only shows. */
    private startPeekEdit() {
        const chip = this._peekEl;
        const field = chip?.querySelector<HTMLElement>('.garden-peek-text');
        if (!chip || !field || !this._peekPinned || this.panView.active || chip.hasClass('is-editing')) return;
        chip.addClass('is-editing');
        field.contentEditable = 'true';
        field.focus();
        const doc = this.containerEl.ownerDocument;
        const range = doc.createRange();
        range.selectNodeContents(field);
        const selection = doc.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
    }

    /**
     * Stop writing in the chip: keep what was written, the way the board keeps
     * it, or put the cell back. An emptied chip is put back too: Delete is in
     * the cell's menu.
     */
    private finishPeekEdit(keep: boolean) {
        const chip = this._peekEl;
        const peek = this._peek;
        if (!chip?.hasClass('is-editing')) return;
        chip.removeClass('is-editing');
        const field = chip.querySelector<HTMLElement>('.garden-peek-text');
        if (field) field.contentEditable = 'false';
        const cell = peek ? this.peekCell(peek.itemId, peek.projectId) : null;
        const title = field ? readTitle(field) : { content: '' };
        const text = title.content;
        const draft = !!peek && peek.itemId === this._peekDraft;
        if (draft) this._peekDraft = null;
        if (draft && peek && (!keep || !text)) {
            // A new cell left without words goes again, as an empty draft on the board does.
            if (field && this.containerEl.ownerDocument.activeElement === field) field.blur();
            this.dropDraft(peek);
            if (this._peek === peek) this.hidePeek();
            return;
        }
        if (keep && peek && cell && text && (cell.item || text !== cell.text)) {
            if (cell.item) this.keepText(cell.item, title);
            else this.renameSeed(cell.project, text);
            // The board under the garden says the same.
            const boardCell = this.kanbanCell(peek.itemId, peek.projectId);
            if (boardCell) {
                if (cell.item) {
                    drawTitle(boardCell, cell.item);
                    this.paintAssignees(boardCell, cell.item);
                } else boardCell.setText(text);
            }
        }
        if (field && this.containerEl.ownerDocument.activeElement === field) field.blur();
        const now = peek ? this.peekCell(peek.itemId, peek.projectId) : null;
        if (now) {
            this.fillPeekChip(chip, now);
            this.placePeek();
        }
    }

    private cancelPeekHover() {
        this._peekHoverTimer = stop(this._peekHoverTimer);
        this._peekHoverPart = null;
    }

    private cancelPeekHide() {
        this._peekHideTimer = stop(this._peekHideTimer);
    }

    /** Hover intent: a part must be held for a beat before its chip appears. */
    private schedulePeek(part: HTMLElement) {
        if (this._peekHoverTimer !== null && this._peekHoverPart === part) return;
        this.cancelPeekHover();
        this._peekHoverPart = part;
        this._peekHoverTimer = window.setTimeout(() => {
            this._peekHoverTimer = null;
            this._peekHoverPart = null;
            if (part.isConnected && this.boardHidden() && !this.panView.active && !this.isDragging && !this.isDrawingMode && !this._peekPinned) {
                this.showPeek(part, false);
            }
        }, 280);
    }

    /** Off every part the hover chip lingers a moment, so a gap between two parts does not blink it. */
    private schedulePeekHide() {
        if (this._peekHideTimer !== null) return;
        this._peekHideTimer = window.setTimeout(() => {
            this._peekHideTimer = null;
            if (!this._peekPinned) this.hidePeek();
        }, 150);
    }

    /** Let the chip go, and the ring with it. */
    private hidePeek() {
        this.cancelPeekHover();
        this.cancelPeekHide();
        this.finishPeekEdit(true);
        this._peekPart?.removeClass('garden-part-peeked');
        this._peekPart = null;
        this._peekRing?.remove();
        this._peekRing = null;
        this._peekEl?.removeClass('is-visible', 'is-selected');
        this._peek = null;
        this._peekPinned = false;
        // A menu opened from the chip left its cell selected on the hidden board, and its part lit.
        if (this.boardHidden()) this.clearSelection();
    }

    private inPeek(target: EventTarget | null): boolean {
        return !!this._peekEl && target instanceof Node && this._peekEl.contains(target);
    }

    /**
     * After a re-render (an edit, a sync), bring the pinned chip back on the same
     * part at once, when its cell is still there, on whichever plant it is on
     * now. The parts are drawn a moment after the garden is swapped in, so it
     * waits for them.
     */
    private restorePeek() {
        // The chip, the ring and the lit part went with the old garden.
        this._peekEl = null;
        this._peekPart = null;
        this._peekRing = null;
        this._hoverPart = null;
        this.cancelPeekHover();
        this.cancelPeekHide();
        const peek = this._peekPinned ? this._peek : null;
        const viewport = this.viewport;
        if (!peek || !viewport || !this.peeking()) {
            this._peek = null;
            this._peekPinned = false;
            return;
        }
        void (this._plantsDrawn.get(viewport) ?? Promise.resolve()).then(() => {
            if (this._peek !== peek || this._peekEl || !viewport.isConnected) return;
            const part = this.findPart(viewport, peek.itemId, peek.projectId);
            if (part && this.peeking()) {
                this.showPeek(part, true, true);
                if (peek.itemId === this._peekDraft) this.startPeekEdit();
            } else {
                this._peek = null;
                this._peekPinned = false;
                if (peek.itemId === this._peekDraft) this.dropDraft(peek);
            }
        });
    }

    /**
     * A new cell in `zone`, from a menu. With the board on screen it is the
     * board's own draft (addNewItem). With the board hidden it grows in the
     * garden at once, as a part with its chip open to write in: Enter or
     * clicking away keeps it, and Escape, or leaving it empty, takes it away
     * again. So the garden can be kept without the board.
     */
    private newCell(project: ProjectData, zone: LayerName) {
        if (!this.boardHidden() || this.panView.active) {
            void this.addNewItem(project, zone);
            return;
        }
        const live = this.live(project);
        const item: LayerItem = {
            id: 'item_' + Date.now(),
            content: '',
            isComplete: zone === 'flowers',
            imagePath: this.app.assetManager.assignRandomImage(zone, live.plantType) || undefined,
        };
        this.hidePeek();
        live[zone].unshift(item);
        // The garden drawn again brings the chip back on the new part, open (restorePeek).
        this._peek = { itemId: item.id, projectId: live.id };
        this._peekPinned = true;
        this._peekDraft = item.id;
        void this.save();
    }

    /** Take away a cell newCell grew that never got its words. One that got some since (a sync) stays. */
    private dropDraft(peek: { itemId: string; projectId: string }) {
        if (this._peekDraft === peek.itemId) this._peekDraft = null;
        const project = this.app.gardenData.find(p => p.id === peek.projectId);
        if (!project) return;
        for (const zone of ['flowers', 'stem', 'roots', 'minerals'] as const) {
            const at = project[zone].findIndex(i => i.id === peek.itemId);
            if (at === -1) continue;
            if (project[zone][at].content) return;
            project[zone].splice(at, 1);
            void this.save();
            return;
        }
    }

    /** The camera moved by itself (a resize, a re-anchor): a shown chip keeps to its part; with the board back, it goes. */
    private followPeek() {
        if (!this._peekEl?.hasClass('is-visible')) return;
        if (this.peeking()) this.placePeek();
        else this.hidePeek();
    }

    /** The element for a selector, preferring one that is on screen. */
    private shownEl(selector: string): HTMLElement | null {
        const all = Array.from(this.contentEl.querySelectorAll<HTMLElement>(selector));
        return all.find(el => el.getClientRects().length > 0) ?? all[0] ?? null;
    }

    /**
     * Light the part under the mouse and its board cell. The part is the one a
     * click there means (partAt), not whichever box happens to be on top, so
     * what lights up and what a click then shows or focuses always agree.
     */
    private hoverPart(part: HTMLElement | null) {
        if (part === this._hoverPart) return;
        const cellOf = (el: HTMLElement) => {
            const ids = this.partIds(el);
            return ids ? this.kanbanCell(ids.itemId, ids.projectId) : null;
        };
        if (this._hoverPart) {
            this._hoverPart.removeClass('is-hovered');
            cellOf(this._hoverPart)?.removeClass('is-hover-highlighted');
        }
        this._hoverPart = part;
        if (!part) return;
        part.addClass('is-hovered');
        // Only the parts above ground carry fireflies.
        const projectId = this.partIds(part)?.projectId;
        if (projectId && part.matches('.garden-stem-part, .garden-flower-part')) this.scareFireflies(projectId);
        cellOf(part)?.addClass('is-hover-highlighted');
    }

    /** The mouse over the garden: the part it is on lights up and, with the board hidden, shows its chip after a beat. */
    private handleGardenMouseMove = (e: MouseEvent) => {
        // Only a pointer on a part's box asks which part it means (partAt): cheap anywhere else.
        const part = this.inPeek(e.target) ? null : this.partAt(e.clientX, e.clientY, e.target);
        this.hoverPart(part);
        if (!this.boardHidden() || this.panView.active || this.isDragging || this.isDrawingMode || this._peekPinned || this.inPeek(e.target)) return;
        const shown = !!this._peekEl?.hasClass('is-visible');
        if (!part) {
            this.cancelPeekHover();
            if (shown) this.schedulePeekHide();
            return;
        }
        this.cancelPeekHide();
        // Already showing one: the chip follows the pointer from part to part at once.
        if (shown) {
            if (part !== this._peekPart) this.showPeek(part, false);
            return;
        }
        this.schedulePeek(part);
    };

    private handleGardenMouseLeave = () => {
        this.hoverPart(null);
        if (this._peekPinned) return;
        this.cancelPeekHover();
        if (this._peek) this.hidePeek();
    };

    /**
     * A tap on the garden, or a click without a drag, while its parts speak for
     * themselves: on a part it pins that part's chip, anywhere else it lets the
     * chip go.
     */
    private tapGarden(clientX: number, clientY: number, target: EventTarget | null) {
        if (!this.peeking() || this.isDrawingMode || this.inPeek(target)) return;
        const part = this.partAt(clientX, clientY, target);
        if (part) {
            this.showPeek(part, true);
        } else {
            this.cancelPeekHover();
            if (this._peek) this.hidePeek();
        }
    }

    private applyWorldTransform(world: HTMLElement, viewport: HTMLElement) {
        // The Home Screen garden can be shorter than the display after a
        // pinch. Extend only the repeating soil, leaving camera bounds, pins,
        // roots and the drawing surface in their original coordinates.
        if (viewport.ownerDocument.documentElement.dataset.standalone === 'iphone') {
            const extra = this.peeking()
                ? Math.ceil((viewport.clientHeight - this.currentTranslateY) / this.zoom - world.offsetHeight)
                : 0;
            world.toggleClass('garden-fill-soil', extra > 0);
            if (extra > 0) world.style.setProperty('--soil-extension', `${extra}px`);
            else world.style.removeProperty('--soil-extension');
        }
        // A transform alone can leave a backing layer at the full size of a
        // large garden on a high-DPI phone. Reduce its layout scale in powers
        // of two, leaving the smooth part of the pinch to the transform.
        const layoutScale = this.zoom < 0.5 && world.classList.contains('large-mobile-world') && CSS.supports('zoom', '0.5')
            ? 2 ** Math.ceil(Math.log2(this.zoom)) : 1;
        world.style.zoom = layoutScale === 1 ? '' : String(layoutScale);
        world.setCssStyles({ transformOrigin: '0 0' });
        world.style.transform = `translate(${this.currentTranslateX / layoutScale}px, ${this.currentTranslateY / layoutScale}px) scale(${this.zoom / layoutScale})`;
        this.notes.move(this.currentTranslateX, this.currentTranslateY + this._dynamicGroundLineY * this.zoom, this.zoom);
        this.followPeek();
    }

    // --- Scroll Position Preservation ---
    /** Boards with room on both sides save the offset from their centred position. */
    private boardOrigin(board: HTMLElement) {
        const space = board.ownerDocument.defaultView?.getComputedStyle(board, '::before').width;
        return space && parseFloat(space) > 0 ? (board.scrollWidth - board.clientWidth) / 2 : 0;
    }

    saveScrollPositions(): { scrollTop: number; selectors: { selector: string; scrollTop: number; scrollLeft: number }[] } {
        const selectors = ['.kanban-scroll-container', '.kanban-list', '.seed-content', '.column-body'];
        const entries: { selector: string; scrollTop: number; scrollLeft: number }[] = [];

        for (const selector of selectors) {
            this.containerEl.querySelectorAll(selector).forEach((el, i) => {
                const htmlEl = el as HTMLElement;
                const origin = selector === '.kanban-scroll-container' ? this.boardOrigin(htmlEl) : 0;
                entries.push({ selector: `${selector}[${i}]`, scrollTop: htmlEl.scrollTop, scrollLeft: htmlEl.scrollLeft - origin });
            });
        }

        return { scrollTop: 0, selectors: entries };
    }

    restoreScrollPositions(states: { scrollTop: number; selectors: { selector: string; scrollTop: number; scrollLeft: number }[] }) {
        const apply = () => {
            for (const entry of states.selectors) {
                const match = entry.selector.match(/^(.+)\[(\d+)\]$/);
                if (!match) continue;
                const els = this.containerEl.querySelectorAll(match[1]);
                const htmlEl = els[parseInt(match[2])] as HTMLElement | undefined;
                if (!htmlEl) continue;
                if (htmlEl.scrollTop !== entry.scrollTop) htmlEl.scrollTop = entry.scrollTop;
                const left = entry.scrollLeft + (match[1] === '.kanban-scroll-container' ? this.boardOrigin(htmlEl) : 0);
                if (htmlEl.scrollLeft !== left) htmlEl.scrollLeft = left;
            }
        };
        // At once, before the swapped-in board paints, or it shows at the top for a
        // frame and jumps back. Again after two frames for anything still settling.
        apply();
        const win = this.containerEl.ownerDocument.defaultView || window;
        win.requestAnimationFrame(() => win.requestAnimationFrame(apply));
    }

    private lastFocus: string | null = null;
    private beforeFocus: { key: string; zoom: number; x: number; ratio: number | null;
        scroll: ReturnType<GardenView['saveScrollPositions']> } | null = null;

    async renderGarden(container: HTMLElement) {

        container.empty();
        if (this.openCell) return this.renderGardenCanvas(container);
        const splitContainer = container.createDiv("garden-split-container");

        const canvasParent = splitContainer.createDiv("garden-canvas-area");
        canvasParent.setCssProps({ '--garden-canvas-flex': `0 0 ${this._splitRatio * 100}%` });
        await this.renderGardenCanvas(canvasParent);
        if (this.closed) return;
        if (EXTRAS && this.app.focusId) {
            const p = this.app.visibleProjects[0];
            const task = p?.minerals.find(item => item.id === this.app.focusTask);
            const exit = canvasParent.createEl('button', {
                type: 'button', cls: 'review-focus', text: 'Exit Focus · ' + (task?.content || p?.seed || 'Project'),
                attr: { 'aria-label': 'Exit focus' },
            });
            exit.onclick = () => this.app.setFocus();
        }

        const resizer = splitContainer.createDiv("garden-resizer");
        const bottomHalf = splitContainer.createDiv("garden-bottom-half");

        // A touch is translated by touch.ts. Keep this divider alive through
        // pending redraws and store the ratio on every move, not just on release.
        resizer.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            this._resizeCleanup?.();
            const doc = resizer.ownerDocument;
            const win = doc.defaultView || window;
            const previousCursor = doc.body.style.cursor;
            const previousSelection = doc.body.style.userSelect;
            const originalRatio = this._splitRatio;
            resizer.addClass('is-dragging');
            doc.body.setCssStyles({ cursor: 'row-resize', userSelect: 'none' });

            const resize = (ratio: number) => {
                this._splitRatio = ratio;
                canvasParent.setCssProps({ '--garden-canvas-flex': `0 0 ${ratio * 100}%` });
            };
            const onMouseMove = (ev: MouseEvent) => {
                const rect = splitContainer.getBoundingClientRect();
                if (!splitContainer.isConnected || rect.height <= 0) return;
                const y = splitHeight(rect.height, resizer.getBoundingClientRect().height, ev.clientY - rect.top);
                resize(y / rect.height);
            };
            const finish = (ev?: Event) => {
                resizer.removeClass('is-dragging');
                doc.body.setCssStyles({ cursor: previousCursor, userSelect: previousSelection });
                win.removeEventListener('mousemove', onMouseMove);
                win.removeEventListener('mouseup', finish);
                win.removeEventListener('blur', finish);
                this._resizeCleanup = null;
                if (!canvasGestures || !splitContainer.isConnected) return;
                if (!(ev instanceof MouseEvent) || ev.defaultPrevented || ev.button !== 0) {
                    resize(originalRatio);
                    return;
                }
                if (ev.clientY - e.clientY < 48 || ev.clientY < splitContainer.getBoundingClientRect().bottom - 56) return;
                const toggle = doc.querySelector<HTMLButtonElement>('.garden-board-toggle');
                if (toggle && !this.boardHidden()) {
                    resize(originalRatio);
                    toggle.click();
                }
            };
            this._resizeCleanup = finish;
            win.addEventListener('mousemove', onMouseMove);
            win.addEventListener('mouseup', finish);
            win.addEventListener('blur', finish);
        });

        const scrollContainer = bottomHalf.createDiv("kanban-scroll-container");
        
        // Attach the pan listener
        scrollContainer.addEventListener('mousedown', this.handleKanbanMouseDown);
        scrollContainer.addEventListener('scroll', () => this.scheduleViewStateSave(), { passive: true });
        scrollContainer.addEventListener('auxclick', (e) => e.preventDefault()); // Prevent middle-click autoscroll bug

        const addLeftBtn = scrollContainer.createEl('button', {
            cls: "add-column-btn",
            attr: { type: 'button', 'aria-label': 'Add plant on the left' },
        });
        addLeftBtn.createDiv({ cls: "add-column-btn-inner", text: "+" });
        addLeftBtn.onclick = () => this.createNewProject('left');

        if (this.app.gardenData.length === 0) {
            // The + buttons then fill the height, so they sit centred.
            scrollContainer.addClass("is-empty");
            const emptyMsg = scrollContainer.createDiv("kanban-empty-message");
            emptyMsg.createEl("h3", { text: "Your garden is empty" });
            emptyMsg.createEl("p", { text: "Click + to plant your first seed!" });
        } else {
            this.shownPlants().forEach(project => {
                if (project && project.stem && project.flowers) {
                    this.createProjectColumn(scrollContainer, project);
                }
            });
            this.createHiddenNote(scrollContainer);
        }

        const addRightBtn = scrollContainer.createEl('button', {
            cls: "add-column-btn",
            attr: { type: 'button', 'aria-label': 'Add plant on the right' },
        });
        addRightBtn.createDiv({ cls: "add-column-btn-inner", text: "+" });
        addRightBtn.onclick = () => this.createNewProject('right');

        this.syncKanbanSeedLine(scrollContainer);
        // Text wrapping/font metrics can settle one frame later (especially on iOS).
        // Re-anchor once more after layout so the seed horizon is exact.
        (this.containerEl.ownerDocument.defaultView || window).requestAnimationFrame(() => {
            if (scrollContainer.isConnected) this.syncKanbanSeedLine(scrollContainer);
        });

        Sortable.create(scrollContainer, {
            animation: 150,
            // Touch: hold to pick up, so a swipe still scrolls the board.
            delay: 250,
            delayOnTouchOnly: true,
            touchStartThreshold: 6,
            ghostClass: 'sortable-column-ghost',
            handle: '.column-drag-handle',
            // Only the plants move. The two + buttons are not items of the list,
            // so they stay put at either end and no plant can be dropped past them.
            draggable: '.project-column',
            onStart: () => { this._boardDragging = true; },
            onEnd: (evt: SortableEvent) => {
                this._boardDragging = false;
                void this.handleColumnDrop(evt);
            }
        });
    }



    
    /**
     * A kanban column is the plant abstracted into blocks:
     *
     *   Flowers / Stem  grow upward
     *   Seed            is the shared horizon
     *   Roots / Minerals grow downward
     *
     * Do not stretch the short plant's top stack to match a tall neighbour. That
     * creates the "blocks floating in the air" gap. Instead move the whole short
     * card down by exactly the difference between its natural above-ground height
     * and the tallest one. The blocks stay magnetically packed while every seed
     * lands on the same horizontal line.
     */
    private syncKanbanSeedLine(scrollContainer: HTMLElement) {
        const columns = Array.from(scrollContainer.querySelectorAll<HTMLElement>(':scope > .project-column'));
        scrollContainer.style.setProperty('--garden-column-count', String(columns.length));
        scrollContainer.toggleClass('is-single', columns.length === 1);
        if (columns.length === 0) {
            scrollContainer.setCssProps({ '--kanban-seed-offset': '' });
            return;
        }

        // Clear our previous offsets before measuring natural card heights.
        for (const column of columns) column.setCssStyles({ marginTop: '' });

        const above = columns.map(column => {
            const top = column.querySelector<HTMLElement>('.column-top-half');
            return { column, height: top?.getBoundingClientRect().height ?? 0 };
        });
        const tallestAbove = Math.max(0, ...above.map(({ height }) => height));

        for (const { column, height } of above) {
            column.setCssStyles({ marginTop: `${Math.max(0, tallestAbove - height)}px` });
        }

        const win = this.containerEl.ownerDocument.defaultView || window;
        const columnPaddingTop = parseFloat(win.getComputedStyle(columns[0]).paddingTop) || 0;
        scrollContainer.setCssProps({ '--kanban-seed-offset': `${columnPaddingTop + tallestAbove}px` });
    }


    private get exampleInset() {
        return this.example ? Math.max(0, 3 - this.shownPlants().length) * PLANT_SPACING / 2 : 0;
    }

    private async renderGardenCanvas(parent: HTMLElement) {
        // The old pane's watcher would fire as it leaves, against this world half built.
        this._viewportObserver?.disconnect();
        this._viewportObserver = null;
        const viewport = parent.createDiv("garden-canvas-viewport");
        const world = viewport.createDiv("garden-world");

        const shown = this.shownPlants();
        const inset = this.openCell ? Math.max(0, 3 - shown.length) * PLANT_SPACING / 2 : this.exampleInset;
        const calculatedWidth = Math.max(3, shown.length) * PLANT_SPACING + WORLD_PADDING * 2;
        world.style.width = `${calculatedWidth}px`;

        // The backdrops are measured before they are laid out: each is drawn at its
        // own size times PIXEL_SCALE, so the scene keeps its pixel grid.
        const [bgImg, cloudImg] = await Promise.all([loadImage(bgImageUrl), loadImage(cloudUrl)]);
        const bgScaledH = Math.round(bgImg.naturalHeight * PIXEL_SCALE);
        const cloudScaledH = Math.round(cloudImg.naturalHeight * PIXEL_SCALE);
        const cloudScaledW = Math.round(cloudImg.naturalWidth * PIXEL_SCALE);

        // --- Sky and ground grow to fit the tallest plant and the deepest roots ---
        let maxAbove = 0;
        let maxUnderground = 0;
        for (const project of shown) {
            const extents = this.calculateProjectExtents(project);
            maxAbove = Math.max(maxAbove, extents.aboveHeight);
            maxUnderground = Math.max(maxUnderground, extents.undergroundDepth);
        }

        // The sky never drops below BASE_SKY, the ground never below BASE_GROUND,
        // so a garden of seedlings still stands in a world with room around it.
        const skyHeight = Math.max(maxAbove + 208, BASE_SKY);
        const groundHeight = Math.max(maxUnderground + 160, BASE_GROUND);
        this._dynamicGroundLineY = skyHeight;
        world.style.height = `${skyHeight + groundHeight}px`;
        if (calculatedWidth * (skyHeight + groundHeight) > 4_000_000 &&
                (viewport.ownerDocument.documentElement.hasAttribute('data-lite') || window.matchMedia('(pointer: coarse)').matches)) {
            world.addClass('large-mobile-world');
        }
        // Every layer's placement is written against these two (see styles.css).
        world.style.setProperty('--sky', `${skyHeight}px`);
        world.style.setProperty('--ground', `${groundHeight}px`);

        const drawnOn = new Date();
        const weather = (date: Date) => EXTRAS ? seasonalWeather(date, window.location.search) : { ...weatherAt(date), rain: false, peak: false };
        const { snow, frost, rain, peak } = weather(drawnOn);
        world.toggleClass('is-snowing', snow);
        world.toggleClass('is-frosty', frost);
        const skyColorLayer = world.createDiv("garden-sky-color-layer");

        // The stars canvas is one screen pixel per art pixel; CSS scales it up.
        const shootingStarLayer = world.createDiv("garden-shooting-star-layer");
        // The lite stylesheet hides this layer. Avoid allocating or animating it.
        this.shootingStarCanvas = null;
        if (!viewport.ownerDocument.documentElement.hasAttribute('data-lite')) {
            const ssCanvas = shootingStarLayer.createEl('canvas');
            ssCanvas.width = Math.floor(calculatedWidth / PIXEL_SCALE);
            ssCanvas.height = Math.floor(skyHeight / PIXEL_SCALE);
            this.shootingStarCanvas = ssCanvas;
        }

        // Satellites are elements, not canvas, so they move smoothly.
        this.satelliteLayer = world.createDiv("garden-satellite-layer");

        const starsLayer = world.createDiv("garden-stars-layer");
        const starsImg = await loadImage(starsPatternUrl);
        starsLayer.style.backgroundImage = `url(${starsPatternUrl})`;
        const orbit = EXTRAS && this.app.settings.skyMode === 'cycle' ? world.createDiv('garden-daylight') : null;
        starsLayer.style.backgroundSize = `${Math.round(starsImg.naturalWidth * PIXEL_SCALE)}px ${Math.round(starsImg.naturalHeight * PIXEL_SCALE)}px`;

        const mountainsImg = await loadImage(mountainsUrl);
        const mountainsLayer = world.createDiv("garden-mountains-layer");
        mountainsLayer.style.backgroundImage = `url(${mountainsUrl})`;
        mountainsLayer.style.backgroundSize = `auto ${Math.round(mountainsImg.naturalHeight * PIXEL_SCALE)}px`;

        const cloudLayer = world.createDiv("garden-cloud-layer");
        cloudLayer.style.backgroundImage = `url(${cloudUrl})`;
        cloudLayer.style.backgroundSize = `${cloudScaledW}px ${cloudScaledH}px`;
        // A phone repaints only the strip the clouds actually fill, once per moving pixel.
        const timing = viewport.ownerDocument.documentElement.hasAttribute('data-lite') ? `steps(${cloudScaledW})` : 'linear';
        cloudLayer.setCssProps({
            '--garden-cloud-animation': `garden-cloud-scroll ${CLOUD_SCROLL_DURATION}s ${timing} infinite`,
            '--garden-cloud-height': `${cloudScaledH}px`,
        });
        // The keyframes scroll by the cloud's own width.
        cloudLayer.setCssProps({ '--garden-cloud-width': `${cloudScaledW}px` });

        const bgLayer = world.createDiv("garden-bg-layer");
        bgLayer.style.backgroundImage = `url(${bgImageUrl})`;
        bgLayer.style.backgroundSize = `auto ${bgScaledH}px`;

        const groundLayer = world.createDiv("garden-ground-layer");
        const tile = Math.round(STEM_ORIGIN_WIDTH * PIXEL_SCALE / 3);
        groundLayer.style.backgroundImage = `url(${groundUrl})`;
        groundLayer.style.backgroundSize = `${tile}px ${tile}px`;

        // The worm's tunnels, and whatever anyone drew: the ground only.
        world.createDiv("garden-worm-trail-layer");

        const wormLayer = world.createDiv("garden-worm-layer");
        const reducedMotion = this.motionPreference.matches;

        // What stands in the garden: the items, and one layer in front of them
        // the pets. Both wait for Max's approval, so only a build with the
        // extras has them.
        let itemsLayer: HTMLElement | null = null;
        if (EXTRAS) {
            itemsLayer = await renderGardenItems(world, this.app, {
                width: calculatedWidth,
                toWorld: slotToWorld,
                toSlot: worldToSlot,
                spriteSize: (url) => this.getImageDimensions(url),
                onDrag: (item) => { this._itemDrag = item; },
            });
            const shelterX = plantCentre(0) - PLANT_SPACING;
            drawShelter(world, this.app, shelterX, drawnOn);
            const pets = renderGardenPets(world, {
                app: this.app, shelterX,
                width: calculatedWidth,
                // The snow tile's walking surface is four art pixels above the soil.
                horizon: skyHeight - 4 * PIXEL_SCALE,
                plants: shown.map((_, i) => plantCentre(i) + inset),
                view: () => this.visibleSlice(),
                reducedMotion,
            }, this._petSpots);
            if (pets) this._pets.set(world, pets);
        }

        // Grass along the horizon, tiled like the tree line: behind the plants,
        // in front of whatever stands in the garden (its pets and items).
        const grassImg = await loadImage(grassUrl);
        const grassLayer = world.createDiv("garden-grass-layer");
        grassLayer.style.backgroundImage = `url(${grassUrl})`;
        grassLayer.style.backgroundSize = `${Math.round(grassImg.naturalWidth * PIXEL_SCALE)}px ${Math.round(grassImg.naturalHeight * PIXEL_SCALE)}px`;
        grassLayer.setCssProps({ '--grass-height': `${Math.round(grassImg.naturalHeight * PIXEL_SCALE)}px` });

        // A single light over the scenery. Masking it to the landscape leaves the
        // sky itself alone and keeps overlapping layers from darkening twice.
        const light = world.createDiv('garden-sky-light');
        // A tall garden can have a very deep sky. Only composite the rows with scenery.
        light.style.maxHeight = `${Math.max(mountainsImg.naturalHeight, bgImg.naturalHeight, grassImg.naturalHeight) * PIXEL_SCALE}px`;
        light.setCssProps({
            '--mountains-image': mountainsLayer.style.backgroundImage,
            '--trees-image': bgLayer.style.backgroundImage,
            '--grass-image': `url(${grassUrl})`,
        });
        light.style.maskSize = [mountainsLayer, grassLayer, bgLayer].map(layer => layer.style.backgroundSize).join(', ');

        if (snow && !reducedMotion) {
            world.createEl('canvas', { cls: 'garden-snow-back-layer' });
            world.createEl('canvas', { cls: 'garden-snow-layer' }).toggleClass('peak-snow', peak);
        }
        if (rain && !reducedMotion) world.createDiv('garden-rain');

        const plantsLayer = world.createDiv("garden-plants-layer");
        // The insects sleep through frost. The worm stays underground for drawing.
        const fireflyLayer = frost ? null : world.createDiv("garden-firefly-layer");
        if (fireflyLayer) this.createFireflies(fireflyLayer, skyHeight, calculatedWidth);
        else this.fireflyState = [];
        if (!frost) {
            const antEl = plantsLayer.createDiv("garden-ant");
            antEl.style.backgroundImage = `url(${ant1Url})`;
            antEl.style.bottom = `${groundHeight}px`;
            void loadImage(ant1Url).then((img) => {
                antEl.style.width = `${img.naturalWidth * PIXEL_SCALE}px`;
                antEl.style.height = `${img.naturalHeight * PIXEL_SCALE}px`;
            });
        }

        // The sky drifts through the day; a minute's resolution is plenty. The
        // old world's clock goes with it, or every redraw would leave one
        // running on a world nobody sees.
        const updateSky = () => {
            const { skyColor, starOpacity } = this.getDayNightState();
            if (orbit) {
                const now = new Date();
                const hour = now.getHours() + now.getMinutes() / 60;
                const night = hour < 6 || hour >= 20;
                const fraction = night ? ((hour + 4) % 24) / 10 : (hour - 6) / 14;
                orbit.toggleClass('is-night', night);
                orbit.style.left = (10 + 80 * fraction) + '%';
                orbit.style.bottom = 'calc(var(--ground) + ' + Math.round(210 + 315 * Math.sin(fraction * Math.PI)) + 'px)';
            }
            skyColorLayer.style.backgroundColor = skyColor;
            starsLayer.style.opacity = String(starOpacity);
            light.style.backgroundColor = skyColor;
            light.style.opacity = String(nightShade(starOpacity));
            fireflyLayer?.style.setProperty('--glow-opacity', String(starOpacity));
            fireflyLayer?.style.setProperty('--firefly-color', starOpacity > 0.1 ? '#7eb357' : '#5e7e50');
            // Lit items light up when the fireflies do.
            itemsLayer?.toggleClass('is-night', starOpacity > 0.1);
        };
        updateSky();
        this.updateSky = () => {
            const now = new Date();
            if (EXTRAS) {
                for (const el of this.contentEl.querySelectorAll<HTMLElement>('[data-due]')) {
                    if (el.dataset.due) markDue(el, el.dataset.due, now);
                }
            }
            const next = weather(now);
            const newDay = EXTRAS && now.toDateString() !== drawnOn.toDateString();
            if (newDay || next.snow !== snow || next.frost !== frost) this.scheduleRender();
            else updateSky();
        };

        this.createWormElements(wormLayer);

        // A plant stands in the middle of its slot, its top-left on the horizon:
        // renderPlantSprite grows the sprite up and down from there, a part at a
        // time, after the garden is swapped in. A pinned chip waits for it.
        if (this.closed) return;
        const drawn = shown.map((project, i) => {
            const wrapper = plantsLayer.createDiv("garden-plant-wrapper");
            wrapper.dataset.projectId = project.id;
            wrapper.style.left = `${plantCentre(i) + inset}px`;
            wrapper.style.top = `${skyHeight}px`;
            return this.renderPlantSprite(wrapper, project);
        });
        this._plantsDrawn.set(viewport, Promise.allSettled(drawn));
        if (EXTRAS && !this.openCell) drawLinks(plantsLayer, this.app, shown, i => plantCentre(i) + inset);


        // --- The borders between your plants and your friends' ---
        shown.forEach((project, i) => {
            const section = this.app.sectionOf(project);
            if (section !== 'own') {
                const band = world.createDiv('garden-friend-band');
                band.style.left = `${WORLD_PADDING + i * PLANT_SPACING}px`;
                band.style.width = `${PLANT_SPACING}px`;
            }
            const prev = shown[i - 1];
            if (prev && this.app.sectionOf(prev) !== section) {
                const border = world.createDiv('garden-section-border');
                border.style.left = `${WORLD_PADDING + i * PLANT_SPACING}px`;
            }
        });

        // Apply the restored pan/zoom transform.
        this.applyWorldTransform(world, viewport);
        this.settleCamera(false);
        if (!this._lastViewportSize && viewport.offsetWidth && viewport.offsetHeight) {
            this._lastViewportSize = { width: viewport.offsetWidth, height: viewport.offsetHeight };
        }
        // A divider drag, side-panel open/close, phone rotation or window resize
        // keeps the same horizon ratio instead of reusing stale pixel translateY.
        let hidden = this.boardHidden();
        this._viewportObserver = new ResizeObserver(() => {
            if (!viewport.isConnected) return;
            // The board covers the lower scene. Keep the camera in screen pixels
            // on toggle, while real resizes and divider drags still reframe it.
            const toggled = hidden !== this.boardHidden();
            hidden = this.boardHidden();
            if (EXTRAS && toggled && viewport.offsetWidth === this._lastViewportSize?.width) {
                this._lastViewportSize.height = viewport.offsetHeight;
                this.applyWorldTransform(world, viewport);
            } else {
                this.resizeCameraToViewport(viewport, world);
            }
            // The board shown again (its toggle, or B) takes the chip away; otherwise it keeps to its part.
            this.followPeek();
        });
        this._viewportObserver.observe(viewport);


        viewport.addEventListener('mousedown', this.handleMouseDown);
        viewport.addEventListener('wheel', this.handleWheel, { passive: false });
        viewport.addEventListener('mousemove', this.handleGardenMouseMove);
        if (!this.openCell) viewport.addEventListener('contextmenu', this.handleGardenContextMenu);
        viewport.addEventListener('mouseleave', this.handleGardenMouseLeave);
        viewport.addEventListener('click', (e) => {
            const down = this._mouseDownAt;
            if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) this.tapGarden(e.clientX, e.clientY, e.target);
        });

        // Mobile Touch Listeners
        viewport.addEventListener('touchstart', this.handleTouchStart, { passive: false });
        viewport.addEventListener('touchmove', this.handleTouchMove, { passive: false });
        viewport.addEventListener('touchend', this.handleTouchEnd);
        viewport.addEventListener('touchcancel', this.handleTouchEnd);
        
        // Clean up global listeners to prevent duplicates on re-render
        window.removeEventListener('mousemove', this.handleMouseMove);
        window.removeEventListener('mouseup', this.handleMouseUp);
        window.addEventListener('mousemove', this.handleMouseMove);
        window.addEventListener('mouseup', this.handleMouseUp);
    }

    // Pre-calculate above-ground height and underground depth for a project
    private calculateProjectExtents(project: ProjectData): { aboveHeight: number; undergroundDepth: number } {
        const defaultStep = (STEM_ORIGIN_HEIGHT - STEM_OVERLAP_ORIGIN) * PIXEL_SCALE;
        let aboveCount = project.stem.length + this.app.canvasFlowers(project).length;
        if (this.example) aboveCount = exampleShoots(aboveCount, this.shownPlants().length === 1)
            .reduce((height, part) => Math.max(height, part.row + 1), 0);
        const undergroundCount = 1 + project.roots.length + project.minerals.length; // +1 for seed
        return {
            aboveHeight: aboveCount * defaultStep,
            undergroundDepth: undergroundCount * defaultStep
        };
    }

    /** The sky right now: a colour and how far the stars have come out (the garden's sky settings). */
    private getDayNightState(): { skyColor: string; starOpacity: number } {
        const now = new Date();
        return skyAt(this.app.settings, now.getHours() + now.getMinutes() / 60);
    }

    /** A sprite's size on screen. A missing or unreadable one falls back to a stem's. */
    private async getImageDimensions(url: string | null): Promise<{ width: number; height: number }> {
        const img = url ? await loadImage(url) : null;
        if (!url || !img || img.naturalWidth === 0) {
            return { width: STEM_ORIGIN_WIDTH * PIXEL_SCALE, height: STEM_ORIGIN_HEIGHT * PIXEL_SCALE };
        }
        learnSprite(url, img);
        return { width: Math.round(img.naturalWidth * PIXEL_SCALE), height: Math.round(img.naturalHeight * PIXEL_SCALE) };
    }


    private scareFireflies(projectId: string) {
        for (const f of this.fireflyState) {
            if (f.perch?.closest<HTMLElement>('.garden-plant-wrapper')?.dataset.projectId === projectId) {
                f.perch = null;
                f.cx = f.landedX;
                f.cy = f.landedY;
                // Give them a gentle burst of speed to fly away
                f.vx = (Math.random() - 0.5) * 0.5;
                f.vy = -0.25; // Gently float upwards
                f.landedUntil = 0;
            }
        }
    }

    
    /** Find the board copy of one cell without relying on CSS-escaped ids. */
    private kanbanCell(itemId: string, projectId: string): HTMLElement | null {
        const board = this.contentEl.querySelector<HTMLElement>('.kanban-scroll-container');
        if (!board) return null;
        const column = Array.from(board.querySelectorAll<HTMLElement>('.project-column'))
            .find((el) => el.dataset.projectId === projectId);
        if (!column) return null;
        return Array.from(column.querySelectorAll<HTMLElement>('.garden-item, .seed-content'))
            .find((el) => el.dataset.id === itemId) ?? null;
    }

    /** Bring a plant part's corresponding card cell into view and make it unmistakable. */
    private focusKanbanCell(itemId: string, projectId: string): boolean {
        const cell = this.kanbanCell(itemId, projectId);
        if (!cell) return false;

        cell.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
        cell.addClass('is-focus-highlighted');
        // Tapped again mid-flash, it flashes again.
        cell.removeClass('is-click-flash');
        void cell.offsetWidth;
        cell.addClass('is-click-flash');

        // A later tap on the same cell owns the highlight timer.
        const token = String(performance.now());
        cell.dataset.focusToken = token;
        window.setTimeout(() => {
            if (cell.dataset.focusToken !== token) return;
            delete cell.dataset.focusToken;
            cell.removeClass('is-focus-highlighted');
            cell.removeClass('is-click-flash');
        }, 900);
        return true;
    }

    /**
     * Bring a notification's cell into view, as tapping its part does: on the
     * board, selected, or with the board hidden, its part's chip, pinned. A
     * shared plant is found by its row, which has another id in each garden.
     * The garden may still be drawing, or the plant still merging in the change
     * that made the cell: it waits a few seconds for the cell to be there, and
     * for a render on its way (a cold start brings several), which would swap
     * in a board without the selection.
     */
    async revealCell(target: CellTarget): Promise<boolean> {
        const deadline = Date.now() + 8000;
        const win = this.containerEl.ownerDocument.defaultView || window;
        for (;;) {
            const late = Date.now() > deadline;
            const project = (target.plantId ? this.app.gardenData.find(p => p.sharedPlantId === target.plantId) : undefined)
                ?? this.app.gardenData.find(p => p.id === target.projectId);
            const there = !!project && (['flowers', 'stem', 'roots', 'minerals'] as const).some(z => project[z].some(i => i.id === target.itemId));
            if (EXTRAS && project && there && this.app.isArchived(project)) {
                openProjectHistory(this.app, project);
                return true;
            }
            if (project && there && this.app.focusId && project.id !== this.app.focusId) this.app.setFocus();
            // A cell asked for by name is shown, even on a plant whose tag is hidden here.
            if (project && there && !this.app.focusId && isHidden(project, this.app.hiddenTags, this.app.soloTag)) {
                if (this.app.soloTag) this.app.setSoloTag('');
                for (const tag of tagsOf(project)) this.app.setTagHidden(tag, false);
            }
            if (project && there && (late || !this.renderPending()) && this.showCell(target.itemId, project.id)) return true;
            if (late) return false;
            await new Promise(resolve => win.setTimeout(resolve, 250));
        }
    }

    private showCell(itemId: string, projectId: string): boolean {
        if (this.panView.active) this.panView.exit();
        if (this.boardHidden()) {
            const viewport = this.viewport;
            const part = viewport ? this.findPart(viewport, itemId, projectId) : null;
            if (!part && this.app.pressedPage(projectId, itemId)) {
                if (EXTRAS) {
                    const project = this.app.gardenData.find(p => p.id === projectId);
                    const flower = project?.flowers.find(f => f.id === itemId);
                    if (!project || !flower) return false;
                    pressFlower(this.app, project, flower);
                    return true;
                }
                // A notification still leads to the result card after its bloom went into the book.
                this.containerEl.ownerDocument.querySelector<HTMLElement>('.garden-board-toggle')?.click();
                return false;
            }
            if (!part || !viewport) return false;
            const frame = viewport.getBoundingClientRect();
            const box = worldRect(part);
            if (box.right > frame.left && box.left < frame.right && box.bottom > frame.top && box.top < frame.bottom) {
                this.showPeek(part, true);
                return true;
            }
            // Keep the board closed even for a pinned note or a link to a distant plant.
            if (EXTRAS) {
                const world = this.world;
                if (!world) return false;
                this.currentTranslateX += frame.left + frame.width / 2 - (box.left + box.width / 2);
                this.currentTranslateY += frame.top + frame.height / 2 - (box.top + box.height / 2);
                this.applyWorldTransform(world, viewport);
                this.settleCamera(false);
                this.scheduleViewStateSave();
                this.showPeek(part, true);
                return true;
            }
            // Out of sight in the garden: the board shows it instead.
            this.containerEl.ownerDocument.querySelector<HTMLElement>('.garden-board-toggle')?.click();
            return false;
        }
        const cell = this.kanbanCell(itemId, projectId);
        if (!cell) return false;
        this.selectSingleCell(cell);
        return this.focusKanbanCell(itemId, projectId);
    }

    /**
     * A part's click and double-click. Hovering it is the garden's own
     * (handleGardenMouseMove), by the same pixels a click goes by.
     */
    private attachPlantPartEvents(partDiv: HTMLElement) {
        // The part a click means is the one drawn under the pointer, not merely the topmost box.
        partDiv.addEventListener('click', (e) => {
            e.stopPropagation();
            const part = this.partAt(e.clientX, e.clientY, e.target) ?? partDiv;
            if (!this.peeking()) this.focusPart(part);
            else if (!this.isDrawingMode) this.showPeek(part, true);
        });

        // With the board hidden a double-click writes in the part's chip, as it would in its cell.
        partDiv.addEventListener('dblclick', (e) => {
            if (!this.boardHidden() || this.panView.active || this.isDrawingMode) return;
            e.stopPropagation();
            this.showPeek(this.partAt(e.clientX, e.clientY, e.target) ?? partDiv, true);
            this.startPeekEdit();
        });
    }

    /**
     * One plant: flowers and stems stacked up from the horizon, the seed on it,
     * roots and minerals paired going down. Every part is one FIXED_STACK_STEP
     * from the one before it, so a taller sprite simply overlaps further.
     */
    private async renderPlantSprite(parent: HTMLElement, project: ProjectData) {
        if (EXTRAS && this.app.focusId === project.id && project.standby) project = { ...project, standby: false };
        else if (EXTRAS && this.app.isResting(project)) project = { ...project, standby: true };
        const assets = this.app.assetManager;
        // Every cell in a sprite of this plant's own, however its data came here (cell-sprites.ts).
        const cells = assets.fitPlant(project);
        const stemContainer = parent.createDiv("garden-stem-container");
        stemContainer.style.filter = spriteFilter(project.standby, project.hue ?? 0);
        stemContainer.toggleClass('is-standby-plant', !!project.standby);
        const settings = this.app.settings;
        if (project.standby && settings.silhouetteOpacity !== 100) {
            stemContainer.style.opacity = String(Math.min(100, Math.max(0, settings.silhouetteOpacity)) / 100);
        }
        // A silhouette in a colour of the garden's choosing: the sprite as a mask over that colour.
        const tint = project.standby && /^#[0-9a-f]{6}$/i.test(settings.silhouetteColor) ? settings.silhouetteColor : null;

        let maxWidth = 0;
        // On a snowy day snow lies on what grows above ground; a sleeping plant's silhouette stays bare.
        const snowy = !project.standby && !!parent.closest('.garden-world.is-snowing');

        /** Draw one cell's sprite at `top`, flipped on every other one of its kind. */
        const part = async (
            type: 'stem' | 'flower' | 'seed' | 'root' | 'mineral',
            item: { id: string; imagePath?: string; highlighted?: boolean },
            top: (height: number) => number,
            flipped: boolean,
        ) => {
            const el = stemContainer.createDiv(`garden-part garden-${type}-part`);
            el.dataset.itemId = item.id;
            this.attachPlantPartEvents(el);
            el.toggleClass('garden-part-slow-pulse', !!item.highlighted && !project.standby);

            let url = item.imagePath ? assets.getImageUrlSync(item.imagePath) : null;
            if (!url && (type === 'stem' || type === 'flower')) {
                // No sprite the pack has (none yet, or art it does not know): one of the plant's
                // own type, picked by the cell's id. plant_1, and a type the pack lacks, keep the
                // bundled plant_1 sprites a plant from before the art pack always fell back to.
                const own = project.plantType === 'plant_1' ? null : assets.ownSprite(item.id, type === 'stem' ? 'stem' : 'flowers', project.plantType);
                const hash = simpleHash(item.id);
                url = (own && assets.getImageUrlSync(own))
                    || (type === 'flower' ? (hash % 2 === 0 ? flower1Url : flower2Url) : stemParts[hash % stemParts.length]);
            }

            const { width, height } = await this.getImageDimensions(url);
            maxWidth = Math.max(maxWidth, width);
            if (tint && url && (type === 'stem' || type === 'flower')) {
                el.addClass('is-tinted');
                el.style.backgroundColor = tint;
                el.style.setProperty('mask-image', `url(${url})`);
            } else {
                el.style.backgroundImage = url ? `url(${url})` : 'none';
            }
            const cap = snowy && url && (type === 'stem' || type === 'flower') ? snowCapOf(url) : null;
            if (cap) {
                el.addClass('has-snow-cap');
                el.style.setProperty('--garden-snow-cap', `url(${cap})`);
            }
            el.style.width = `${width}px`;
            el.style.height = `${height}px`;
            el.style.top = `${top(height)}px`;
            el.style.transform = flipped ? 'translateX(-50%) scaleX(-1)' : 'translateX(-50%)';
            // A tap reads the sprite's pixels, mirrored on this one (drawnAt).
            if (flipped) el.dataset.flipped = 'true';
            return el;
        };

        // Above ground, nearest the horizon first: stems, then flowers on top.
        const above = [
            ...[...cells.stem].reverse().map(s => ({ type: 'stem' as const, item: s })),
            ...[...this.app.canvasFlowers(cells)].reverse().map(f => ({ type: 'flower' as const, item: f })),
        ];
        const shoots = this.example ? exampleShoots(above.length, this.shownPlants().length === 1) : undefined;
        for (const [i, block] of above.entries()) {
            const shoot = shoots?.[i];
            const row = shoot?.row ?? i;
            const el = await part(block.type, block.item, height => -(row * FIXED_STACK_STEP + height), shoot?.flipped ?? i % 2 !== 0);
            if (shoot?.offset) el.style.marginLeft = `${shoot.offset * PIXEL_SCALE}px`;
        }

        await part('seed', { id: project.id, imagePath: project.seedImagePath }, () => 0, false);

        // Below ground, a root and a mineral share each step. Standby keeps the roots only, unless the garden says otherwise.
        const depth = Math.max(cells.roots.length, cells.minerals.length);
        const showMinerals = !project.standby || !settings.standbyHidesMinerals;
        // Just one glint per active plant. Keep its position and timing stable across edits.
        const frost = !project.standby && parent.closest('.garden-world.is-frosty');
        const glintSeed = simpleHash(project.id);
        const glint = frost && project.minerals.length ? glintSeed % project.minerals.length : -1;
        for (let i = 0; i < depth; i++) {
            const y = (i + 1) * FIXED_STACK_STEP;
            if (cells.roots[i]) await part('root', cells.roots[i], () => y, i % 2 !== 0);
            if (cells.minerals[i] && showMinerals) {
                const el = await part('mineral', cells.minerals[i], () => y, i % 2 !== 0);
                const opacity = mineralOpacity(settings, i, cells.minerals.length);
                if (opacity < 1) el.style.opacity = String(opacity);
                if (i === glint) {
                    el.addClass('has-frost-glint');
                    el.style.setProperty('--glint-delay', `-${glintSeed % 12000}ms`);
                }
            }
        }

        // Centre the plant on its anchor and keep the width for the camera.
        stemContainer.style.width = `${maxWidth}px`;
        stemContainer.style.left = `${-maxWidth / 2}px`;
        parent.dataset.width = maxWidth.toString();
    }


    /** The sprite a cell grew: stem, flower, root, mineral or the seed itself. */
    private plantPart(itemId: string): HTMLElement | null {
        return this.containerEl.querySelector(`.garden-plants-layer [data-item-id="${itemId}"]`);
    }

    private highlightPlantPart(itemId: string) {
        const part = this.plantPart(itemId);
        if (!part) return;
        // The bounce keyframes scale the part, so they need the transform that
        // centres it (and flips every other one) to build on.
        part.style.setProperty('--original-transform', part.style.transform || 'scaleX(1)');
        // Restart the one-shot bounce even when it is already on.
        part.removeClass('garden-part-bounce');
        void part.offsetWidth;
        part.addClass('garden-part-bounce', 'garden-part-highlighted');
    }

    private unhighlightPlantPart(itemId: string) {
        this.plantPart(itemId)?.removeClass('garden-part-highlighted');
    }

    /** Write the garden and draw it again: what every edit from a menu or a key does. */
    private async save() {
        const saved = await this.app.saveGardenData();
        await this.onOpen();
        return saved;
    }

    /**
     * Store updates (another tab, another device) replace app.gardenData with fresh objects,
     * so a project captured by a modal or an event handler may be stale by the time it is used.
     * Always mutate the live object.
     */
    private live(project: ProjectData): ProjectData {
        return this.app.gardenData.find(p => p.id === project.id) ?? project;
    }

    /**
     * The plants drawn, in the garden and on the board: all of them but those
     * with a tag hidden on this device (tags.ts). They close ranks, so a plant's
     * place on screen is its index here, not in the garden.
     */
    private shownPlants(): ProjectData[] {
        return this.app.visibleProjects;
    }

    private liveItem(itemId: string): LayerItem | null {
        for (const p of this.app.gardenData) {
            for (const layer of ['stem', 'flowers', 'roots', 'minerals'] as const) {
                const found = p[layer].find(i => i.id === itemId);
                if (found) return found;
            }
        }
        return null;
    }

    private _highlightedItemId: string | null = null;

    // --- Keyboard shortcuts ---
    // On the document, so they work wherever focus is, and ignored while
    // typing into a field or a cell, in a menu, or while a dialog is open.

    private _shortcutsInstalled = false;
    /** Cells copied or cut here, so a paste keeps their art and state. */
    private _clipboardItems: LayerItem[] = [];

    private installShortcuts() {
        if (this._shortcutsInstalled) return;
        this._shortcutsInstalled = true;
        document.addEventListener('keydown', this.handleShortcut);
        if (systemClipboard) {
            document.addEventListener('copy', this.handleCopy);
            document.addEventListener('cut', this.handleCut);
            document.addEventListener('paste', this.handlePaste);
        }
    }

    private removeShortcuts() {
        this._shortcutsInstalled = false;
        document.removeEventListener('keydown', this.handleShortcut);
        if (systemClipboard) {
            document.removeEventListener('copy', this.handleCopy);
            document.removeEventListener('cut', this.handleCut);
            document.removeEventListener('paste', this.handlePaste);
        }
    }

    private shortcutsBlocked(target: EventTarget | null, leavingPan = false): boolean {
        if (document.documentElement.dataset.context === 'popup') return true;
        if (document.querySelector('.modal-container')) return true;
        if (EXTRAS && document.querySelector('.garden-context-menu, .garden-notifications-panel, dialog[open], .sortable-ghost, .sortable-column-ghost')) return true;
        const el = target as HTMLElement | null;
        if (!el || !el.closest) return false;
        // Pin controls keep board shortcuts out, but Escape can still leave
        // pan view once the note editor has closed.
        if (el.closest('.garden-pins, .garden-peek-pin')) return !leavingPan || !!el.closest('textarea');
        // A menu's arrows walk its rows; Escape there closes the menu alone.
        return !!el.closest('input, textarea, select, [contenteditable="true"], .garden-context-menu, .garden-notifications-panel');
    }

    /** Where a cell element lives in the garden. */
    private locateCell(el: HTMLElement) {
        const projectId = el.parentElement?.dataset.projectId;
        const arrayName = el.parentElement?.dataset.array as LayerName | undefined;
        const project = this.app.gardenData.find(p => p.id === projectId);
        if (!project || !arrayName || !el.dataset.id) return null;
        const index = project[arrayName].findIndex(i => i.id === el.dataset.id);
        if (index === -1) return null;
        return { project, arrayName, index, item: project[arrayName][index] };
    }

    private selectedLocations() {
        return this.selectedCells
            .filter(el => el.isConnected)
            .map(el => this.locateCell(el))
            .filter((l): l is NonNullable<typeof l> => l !== null);
    }

    /** After a re-render, select the cells with these ids again. */
    private async reselect(ids: string[]) {
        await this.onOpen();
        this.clearSelection();
        for (const id of ids) {
            const el = this.shownEl(`.garden-item[data-id="${id}"]`);
            if (el) this.select(el);
        }
        this.selectedCells[this.selectedCells.length - 1]?.focus();
    }

    private copyOf(item: LayerItem, n: number): LayerItem {
        return { ...item, id: `item_${Date.now()}_${n}` };
    }

    /**
     * Insert copies of items right after the last selected cell, or at the top
     * of its zone. A copy from another zone or another type of plant (a cut and
     * a paste is a move) is given a sprite of where it lands, as a new cell is.
     */
    private async insertItems(items: LayerItem[]) {
        const anchor = this.selectedLocations().pop();
        if (!anchor || items.length === 0) return;
        const assets = this.app.assetManager;
        const copies = items.map((item, n) => {
            const copy = this.copyOf(item, n);
            if (!assets.spriteFits(copy.imagePath, anchor.arrayName, anchor.project.plantType)) {
                copy.imagePath = assets.assignRandomImage(anchor.arrayName, anchor.project.plantType) || undefined;
            }
            return copy;
        });
        anchor.project[anchor.arrayName].splice(anchor.index + 1, 0, ...copies);
        await this.app.saveGardenData();
        await this.reselect(copies.map(c => c.id));
    }

    private handleCopy = (e: ClipboardEvent) => {
        if (!systemClipboard || this.shortcutsBlocked(e.target)) return;
        if (EXTRAS && (this.peeking() || !window.getSelection()?.isCollapsed)) return;
        const locs = this.selectedLocations();
        if (locs.length === 0) return;
        e.preventDefault();
        this._clipboardItems = locs.map(l => ({ ...l.item }));
        e.clipboardData?.setData('text/plain', this._clipboardItems.map(i => i.content).join('\n'));
    };

    private handleCut = (e: ClipboardEvent) => {
        if (!systemClipboard || this.shortcutsBlocked(e.target)) return;
        if (EXTRAS && (this.peeking() || !window.getSelection()?.isCollapsed)) return;
        if (this.selectedLocations().length === 0) return;
        this.handleCopy(e);
        void this.deleteSelectedCells();
    };

    private handlePaste = (e: ClipboardEvent) => {
        if (!systemClipboard || this.shortcutsBlocked(e.target)) return;
        if (EXTRAS && this.peeking()) return;
        if (this.selectedLocations().length === 0) return;
        const text = e.clipboardData?.getData('text/plain') ?? '';
        const ours = this._clipboardItems.map(i => i.content).join('\n');
        let items: LayerItem[];
        if (this._clipboardItems.length > 0 && text === ours) {
            items = this._clipboardItems;
        } else {
            const anchor = this.selectedLocations().pop()!;
            items = text.split(/\r?\n/).map(t => t.trim()).filter(Boolean).map((content, n) => ({
                id: `item_${Date.now()}_${n}`,
                content,
                isComplete: anchor.arrayName === 'flowers',
                imagePath: this.app.assetManager.assignRandomImage(anchor.arrayName, anchor.project.plantType) || undefined,
            }));
        }
        if (items.length === 0) return;
        e.preventDefault();
        void this.insertItems(items);
    };

    /** Move the selection to the next cell up or down its zone, or across to the next plant. */
    private moveSelection(key: string, extend = false) {
        const focused = EXTRAS && document.activeElement instanceof HTMLElement && document.activeElement.matches('.garden-item[data-id]')
            ? document.activeElement : null;
        const current = focused ?? this.selectedCells[this.selectedCells.length - 1];
        const all = Array.from(this.contentEl.querySelectorAll<HTMLElement>('.garden-item[data-id]'));
        if (all.length === 0) return;
        if (!current || !current.isConnected) {
            const column = EXTRAS ? document.activeElement?.closest('.project-column') : null;
            const candidates = column ? all.filter(el => column.contains(el)) : all;
            const first = (key === 'End' ? candidates.at(-1) : candidates[0]) ?? all[0];
            this.selectSingleCell(first);
            first.focus();
            return;
        }
        let next: HTMLElement | undefined;
        if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'Home' || key === 'End') {
            const column = current.closest('.project-column');
            const inColumn = all.filter(el => el.closest('.project-column') === column);
            const i = inColumn.indexOf(current);
            next = key === 'Home' ? inColumn[0] : key === 'End' ? inColumn.at(-1) : inColumn[key === 'ArrowUp' ? i - 1 : i + 1];
        } else {
            const columns = Array.from(this.contentEl.querySelectorAll('.project-column'));
            const col = columns.indexOf(current.closest('.project-column')!);
            const zone = current.parentElement?.dataset.array;
            const row = current.parentElement ? Array.from(current.parentElement.children).indexOf(current) : 0;
            for (let c = col + (key === 'ArrowLeft' ? -1 : 1); c >= 0 && c < columns.length; c += key === 'ArrowLeft' ? -1 : 1) {
                const cells = Array.from(columns[c].querySelectorAll<HTMLElement>('.garden-item[data-id]'));
                const siblings = cells.filter(el => el.parentElement?.dataset.array === zone);
                next = siblings[EXTRAS ? Math.min(row, siblings.length - 1) : 0] ?? cells[0];
                if (next) break;
            }
        }
        if (!next) return;
        if (extend) {
            if (next.parentElement !== current.parentElement) return;
            const anchor = this.selectedCells.includes(current) ? this.selectedCells[0] : current;
            const from = all.indexOf(anchor.parentElement === current.parentElement ? anchor : current);
            const to = all.indexOf(next);
            this.clearSelection();
            const range = all.slice(Math.min(from, to), Math.max(from, to) + 1);
            next.focus({ preventScroll: true });
            for (const cell of from > to ? range.reverse() : range) this.select(cell);
        } else {
            this.selectSingleCell(next);
            next.focus({ preventScroll: true });
        }
        next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    /** The plant a shortcut acts on: the selected cell's, or the first one. */
    private shortcutProject(): ProjectData | undefined {
        // With the board hidden nothing on it is selected: the plant whose part is pinned.
        const pinned = this._peekPinned ? this._peek?.projectId : undefined;
        if (EXTRAS) {
            const visible = this.shownPlants();
            const selected = this.boardHidden() ? pinned
                : document.activeElement?.closest<HTMLElement>('.project-column')?.dataset.projectId
                  ?? this.selectedLocations().pop()?.project.id
                  ?? this.contentEl.querySelector<HTMLElement>('.seed-content.is-selected')?.dataset.id;
            return visible.find(p => p.id === selected) ?? visible[0];
        }
        return this.selectedLocations().pop()?.project
            ?? this.app.gardenData.find(p => p.id === pinned)
            ?? this.shownPlants()[0];
    }

    async flyPip(projectId: string | undefined, signal: AbortSignal, seed?: string) {
        if (!projectId) {
            if (this.app.focusId) this.app.setFocus();
            if (this.app.soloTag) this.app.setSoloTag('');
        }
        const deadline = performance.now() + 1800;
        while (this.renderPending() && !signal.aborted && performance.now() < deadline) {
            await new Promise(resolve => window.setTimeout(resolve, 40));
        }
        if (signal.aborted || this.closed) return false;
        const shown = this.shownPlants();
        const slot = projectId ? shown.findIndex(p => p.id === projectId)
            : shown.findIndex(p => this.app.sectionOf(p) === 'right');
        if (projectId && slot < 0) return false;
        const world = this.world, viewport = this.viewport;
        const perform = world && this._pets.get(world)?.perform;
        if (!world || !viewport || !perform || this.motionPreference.matches) return true;
        const target = plantCentre(slot < 0 ? shown.length : slot) + this.exampleInset;
        this.cancelSettle();
        this.hidePeek();
        const start = performance.now();
        const zoom = this.zoom, left = this.currentTranslateX, top = this.currentTranslateY;
        const follow = (x: number) => {
            const t = 1 - (1 - Math.min(1, (performance.now() - start) / 520)) ** 3;
            const bounds = this.cameraBounds(world, viewport);
            const aim = viewport.offsetWidth / 2 - (x + 8 * PIXEL_SCALE) * zoom;
            const ground = viewport.offsetHeight * .64 - this._dynamicGroundLineY * zoom;
            this.currentTranslateX = Math.max(bounds.x.min, Math.min(bounds.x.max, left + (aim - left) * t));
            this.currentTranslateY = Math.max(bounds.y.min, Math.min(bounds.y.max, top + (ground - top) * t));
            this.applyWorldTransform(world, viewport);
        };
        const arrived = await perform(target, follow, signal, seed && this.app.assetManager.getImageUrlSync(seed) || undefined);
        if (arrived && projectId) this.kanbanCell(projectId, projectId)?.scrollIntoView({ block: 'nearest', inline: 'center' });
        return arrived;
    }

    async showPipProject(projectId: string) {
        const store = this.app.store;
        const deadline = performance.now() + 1800;
        while (this.renderPending() && performance.now() < deadline) {
            await new Promise(resolve => window.setTimeout(resolve, 40));
        }
        if (this.closed || this.app.store !== store) return;
        const cell = this.kanbanCell(projectId, projectId);
        cell?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: this.motionPreference.matches ? 'instant' : 'smooth' });
        if (this.motionPreference.matches) this.focusProject(this.app.gardenData.findIndex(p => p.id === projectId));
        else if (cell) this.focusKanbanCell(projectId, projectId);
        this.scheduleViewStateSave();
    }

    private jumpTo(projectId: string, itemId?: string) {
        const project = this.shownPlants().find(p => p.id === projectId);
        if (!project) return;
        this.hidePeek();
        this.focusProject(this.app.gardenData.indexOf(project));
        if (this.boardHidden()) {
            if (itemId) void this.revealCell({ projectId, itemId });
            return;
        }
        const cell = this.kanbanCell(itemId ?? projectId, projectId);
        if (!cell) return;
        if (itemId) this.selectSingleCell(cell);
        else this.selectCell(cell);
        cell.focus({ preventScroll: true });
        cell.scrollIntoView({ block: 'nearest', inline: 'center', behavior: this.motionPreference.matches ? 'instant' : 'smooth' });
    }

    /** The palette and the direct keys share the same target and actions.
     * Resolve IDs again on activation in case the board synced while searching. */
    gardenActions(): QuickAction[] {
        const app = this.app;
        const current = this.shortcutProject();
        const target = this.boardHidden() ? (this._peekPinned ? this._peek?.itemId : undefined)
            : document.activeElement?.closest<HTMLElement>('.garden-item')?.dataset.id ?? this.selectedLocations().pop()?.item.id;
        const actions: QuickAction[] = [
            { label: 'Ask Pip', key: 'P', run: () => openPip(app, this.shownPlants().find(p => p.id === current?.id)) },
            { label: 'Logbook', key: 'L', run: () => openLogbook(app) },
            { label: 'Shortcuts & gestures', key: '?', run: () => new ShortcutsModal().open() },
        ];
        if (current) {
            const projectAction = (label: string, key: string, run: (project: ProjectData, item?: LayerItem) => void) => {
                actions.push({ label, key, detail: current.seed || current.name, run: () => {
                    const project = this.shownPlants().find(p => p.id === current.id);
                    if (!project) return;
                    const item = target && (['stem', 'roots', 'flowers', 'minerals'] as const)
                        .map(zone => project[zone].find(i => i.id === target)).find(Boolean);
                    run(project, item || undefined);
                } });
            };
            projectAction('Jump to plant', 'J', p => this.jumpTo(p.id));
            if (!app.isResting(current)) {
                projectAction(app.focusId ? 'Leave focus' : 'Focus', 'Shift F', (p, item) => {
                    if (app.focusId) app.setFocus();
                    else if (!app.isResting(p)) app.setFocus(p, item);
                });
            }
            projectAction('Press flower', 'Shift P', (p, item) => pressFlower(app, p, item && p.flowers.includes(item) ? item : undefined));
            for (const [zone, name, key] of [
                ['flowers', 'flower', 'F'], ['stem', 'stem', 'S'], ['roots', 'root', 'R'], ['minerals', 'mineral', 'M'],
            ] as const) projectAction('New ' + name, key, p => this.newCell(p, zone));
        }
        actions.push(
            { label: 'New plant', key: 'N', run: () => void this.createNewProject('right') },
            { label: 'Seeds and drafts', run: () => openIdea(app) },
            { label: 'Project archive', run: () => openArchive(app) },
            { label: this.boardHidden() ? 'Show board' : 'Hide board', key: 'B', run: () => {
                if (this.isDrawingMode) this.exitDrawingMode();
                document.querySelector<HTMLElement>('.garden-board-toggle')?.click();
            } },
            { label: 'Fit garden', key: '0', run: () => this.fitGarden() },
            { label: 'Drawing mode', key: 'D', run: () => { this.enterDrawingMode(); this.selectTool(false); } },
            { label: 'Eraser', key: 'E', run: () => { this.enterDrawingMode(); this.selectTool(true); } },
        );
        return actions;
    }

    openQuickActions() {
        if (!EXTRAS || this.closed || !privateReady(this.app) || document.querySelector('.modal-container')) return;
        const projects: QuickAction[] = [], cells: QuickAction[] = [];
        for (const project of this.shownPlants()) {
            const { id } = project;
            const name = project.seed || project.name;
            projects.push({ label: name, detail: 'Project', run: () => this.jumpTo(id) });
            for (const zone of ['flowers', 'stem', 'roots', 'minerals'] as const) {
                for (const item of project[zone]) {
                    if (item.content.trim()) cells.push({ label: item.content, detail: name, run: () => this.jumpTo(id, item.id) });
                }
            }
        }
        new QuickActions(this.app, this.gardenActions(), projects, cells).open();
    }

    private moveCamera(key: string) {
        if (key === '0') return this.fitGarden();
        const viewport = this.viewport, world = this.world;
        if (!viewport || !world) return;
        this.hidePeek();
        if (key.startsWith('Arrow')) {
            const step = Math.min(96, Math.min(viewport.clientWidth, viewport.clientHeight) / 4);
            if (key === 'ArrowLeft') this.currentTranslateX += step;
            if (key === 'ArrowRight') this.currentTranslateX -= step;
            if (key === 'ArrowUp') this.currentTranslateY += step;
            if (key === 'ArrowDown') this.currentTranslateY -= step;
        } else {
            const next = Math.max(this.minZoomFor(world, viewport), Math.min(this.zoomMax, this.zoom * (key === '-' ? 0.8 : 1.25)));
            const x = viewport.clientWidth / 2, y = viewport.clientHeight / 2;
            this.currentTranslateX = x - (x - this.currentTranslateX) * next / this.zoom;
            this.currentTranslateY = y - (y - this.currentTranslateY) * next / this.zoom;
            this.zoom = next;
        }
        this.applyWorldTransform(world, viewport);
        this.settleCamera(false);
        this.scheduleViewStateSave();
    }

    private handleShortcut = (e: KeyboardEvent) => {
        if (e.defaultPrevented || isComposing(e)) return;
        if (this.shortcutsBlocked(e.target, this.panView.active && e.key === 'Escape')) return;
        const mod = e.ctrlKey || e.metaKey;
        const key = e.key;
        if (EXTRAS) {
            if (!privateReady(this.app) || e.altKey || key === 'Dead') return;
            const lower = key.toLowerCase();
            const enabled = singleKeys();
            if (!mod && key === 'Escape' && this.isDrawingMode) {
                e.preventDefault();
                if (!e.repeat) this.exitDrawingMode();
                return;
            }
            if (!mod && ((this.peeking() && key.startsWith('Arrow')) || (enabled && ['+', '=', '-', '0'].includes(key)))) {
                e.preventDefault();
                this.moveCamera(key);
                return;
            }
            if (!this.panView.active) {
                if ((mod && !e.shiftKey && lower === 'k') || (!mod && enabled && key === '/')) {
                    e.preventDefault();
                    if (!e.repeat) this.openQuickActions();
                    return;
                }
                if (!mod && (key === 'ContextMenu' || (e.shiftKey && key === 'F10'))) {
                    const cell = (e.target instanceof HTMLElement && e.target.closest<HTMLElement>('.garden-item, .seed-content'))
                        || this.selectedCells.at(-1);
                    if (!cell?.isConnected || this.boardHidden()) return;
                    e.preventDefault();
                    if (e.repeat) return;
                    const box = cell.getBoundingClientRect();
                    this.forwardMenu(cell, box.left + 12, box.bottom);
                    document.querySelector<HTMLElement>('.garden-context-menu button:not(:disabled)')?.focus({ preventScroll: true });
                    return;
                }
                if (!mod && !this.boardHidden() && (key === 'Home' || key === 'End' || key.startsWith('Arrow'))) {
                    e.preventDefault();
                    this.moveSelection(key, e.shiftKey && (key === 'ArrowUp' || key === 'ArrowDown'));
                    return;
                }
                if (!mod && key.length === 1) {
                    if (!enabled || e.repeat) return;
                    const chord = key === '?' ? key : (e.shiftKey ? 'Shift ' : '') + key.toUpperCase();
                    const action = this.gardenActions().find(a => a.key === chord);
                    if (action) {
                        e.preventDefault();
                        action.run();
                        return;
                    }
                    if (chord !== 'Shift D' || this.boardHidden()) return;
                }
            }
        }

        // Pan view shows the garden alone: Escape leaves it, and the board's
        // shortcuts wait until the board is back on screen.
        if (this.panView.active) {
            if (key === 'Escape') {
                e.preventDefault();
                this.panView.exit();
            }
            return;
        }

        if (e.shiftKey && !mod && key.toLowerCase() === 'd') {
            const locs = this.selectedLocations();
            if (locs.length === 0) return;
            e.preventDefault();
            void this.insertItems(locs.map(l => l.item));
            return;
        }
        if (mod && key.toLowerCase() === 'a') {
            if (EXTRAS && (this.boardHidden() || e.shiftKey)) return;
            const current = this.selectedCells[this.selectedCells.length - 1];
            const list = current?.parentElement;
            if (!list) return;
            e.preventDefault();
            this.clearSelection();
            (Array.from(list.querySelectorAll<HTMLElement>('.garden-item[data-id]'))).forEach(el => this.select(el));
            return;
        }
        // The Obsidian build deliberately never touches the system clipboard.
        // Cmd/Ctrl+C/X/V still work there through this internal cell buffer.
        if (mod && !systemClipboard) {
            const lower = key.toLowerCase();
            if (lower === 'c' || lower === 'x') {
                const locs = this.selectedLocations();
                if (locs.length === 0) return;
                e.preventDefault();
                this._clipboardItems = locs.map(l => ({ ...l.item }));
                if (lower === 'x') void this.deleteSelectedCells();
                return;
            }
            if (lower === 'v' && this._clipboardItems.length > 0 && this.selectedLocations().length > 0) {
                e.preventDefault();
                void this.insertItems(this._clipboardItems);
                return;
            }
        }
        if (mod || e.altKey) return;

        if (key.startsWith('Arrow')) {
            e.preventDefault();
            this.moveSelection(key);
            return;
        }
        if (key === 'Escape') {
            this.hidePeek();
            this.clearSelection();
            (document.activeElement as HTMLElement | null)?.blur?.();
            return;
        }
        if (e.shiftKey && key !== '?') return;

        const zones: Record<string, LayerName> = { f: 'flowers', s: 'stem', r: 'roots', m: 'minerals' };
        const lower = key.toLowerCase();
        if (zones[lower]) {
            const project = this.shortcutProject();
            if (!project) return;
            e.preventDefault();
            this.newCell(project, zones[lower]);
        } else if (lower === 'n') {
            e.preventDefault();
            void this.createNewProject('right');
        } else if (lower === 'b') {
            e.preventDefault();
            (document.querySelector<HTMLElement>('.garden-board-toggle'))?.click();
        } else if (key === '?') {
            e.preventDefault();
            new ShortcutsModal().open();
        }
    };

    private selectedCells: HTMLElement[] = [];

    private clearSelection() {
        if (EXTRAS) this.contentEl.querySelector('.seed-content.is-selected')?.removeClass('is-selected');
        this.selectedCells.forEach(c => {
            c.removeClass("is-selected");
            const itemId = c.dataset.id;
            if (itemId) this.unhighlightPlantPart(itemId); // Unhighlight plant part!
        });
        this.selectedCells = [];
        if (this._highlightedItemId) {
            this.unhighlightPlantPart(this._highlightedItemId);
            this._highlightedItemId = null;
        }
    }

    /** Add a cell to the selection and light up the sprite it grew. */
    private select(el: HTMLElement) {
        if (el.hasClass('is-selected')) return;
        el.addClass('is-selected');
        this.selectedCells.push(el);
        if (el.dataset.id) this.highlightPlantPart(el.dataset.id);
    }

    private unselect(el: HTMLElement) {
        el.removeClass('is-selected');
        this.selectedCells = this.selectedCells.filter(c => c !== el);
        if (el.dataset.id) this.unhighlightPlantPart(el.dataset.id);
    }

    private selectSingleCell(el: HTMLElement) {
        this.clearSelection();
        el.addClass("is-selected");
        this.selectedCells.push(el);
        const itemId = el.dataset.id;
        if (itemId) {
            this._highlightedItemId = itemId;
            this.highlightPlantPart(itemId);
        }
    }

    private async deleteSelectedCells() {
        const locations = this.selectedLocations();
        if (locations.length === 0) return;
        for (const { project, arrayName, item } of locations) {
            project[arrayName] = project[arrayName].filter(i => i.id !== item.id);
        }
        this.clearSelection();
        await this.save();
    }

    /** Select the seed's cell: the board's own cells go through selectSingleCell. */
    private selectCell(el: HTMLElement) {
        if (EXTRAS) this.clearSelection();
        if (this._highlightedItemId) this.unhighlightPlantPart(this._highlightedItemId);
        this.containerEl.querySelectorAll('.garden-item.is-selected').forEach(s => s.removeClass('is-selected'));
        el.addClass('is-selected');
        this._highlightedItemId = el.dataset.id ?? null;
        if (this._highlightedItemId) this.highlightPlantPart(this._highlightedItemId);
    }

    private deselectCell(el: HTMLElement) {
        el.removeClass('is-selected');
        const itemId = el.dataset.id;
        if (itemId && this._highlightedItemId === itemId) {
            this.unhighlightPlantPart(itemId);
            this._highlightedItemId = null;
        }
    }

    private startEditing(el: HTMLElement) {
        if (el.hasClass('is-editing')) return;
        if (EXTRAS) this.clearSelection();
        el.removeClass('is-selected');
        // Only the text is written in: the pictures of its people wait outside until it is kept.
        el.querySelector(':scope > .garden-assignees')?.remove();
        el.addClass('is-editing');
        el.contentEditable = "true";
        el.focus();
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        const account = this.app.account;
        const cell = this.locateCell(el);
        if (account && cell) editMentions(el, account, cell.project, id => {
            const current = this.locateCell(el);
            if (!current || this.app.account !== account) return;
            this.keepText(current.item, readTitle(el));
            if (!assigneesOf(current.item).includes(id)) {
                void this.toggleAssignment(current.project, [current.item.id], id, () => {});
            }
        });
    }

    private stopEditing(el: HTMLElement, item: LayerItem, keep = true) {
        el.removeClass('is-editing');
        el.contentEditable = "false";
        if (keep) this.keepText(item, readTitle(el));
        const live = this.liveItem(item.id) ?? item;
        drawTitle(el, live);
        this.paintAssignees(el, live);
    }

    /**
     * A cell's people: their pictures at its trailing edge, and room kept for
     * them so its text never runs under them. Nobody assigned, no room. The
     * pictures take no height, so the cell is as tall as its text alone.
     */
    private paintAssignees(el: HTMLElement, item: LayerItem | null) {
        el.querySelector(':scope > .garden-assignees')?.remove();
        const ids = assigneesOf(item);
        el.toggleClass('has-assignees', ids.length > 0);
        if (ids.length === 0) {
            el.style.removeProperty('--garden-assignee-room');
            return;
        }
        el.setCssProps({ '--garden-assignee-room': `${assigneeRoom(ids.length)}px` });
        el.appendChild(this.assigneesEl(ids));
    }

    private assigneesEl(ids: string[]): HTMLElement {
        const account = this.app.account;
        return assigneeStack(ids, (id) => account?.person(id), account?.userId ?? null);
    }

    /** Draw the people again on the cells with these ids, and on the chip when it shows one of them. */
    private repaintAssignees(itemIds: string[], projectId: string) {
        for (const id of itemIds) {
            const cell = this.kanbanCell(id, projectId);
            if (cell && !cell.hasClass('is-editing')) this.paintAssignees(cell, this.liveItem(id));
        }
        const chip = this._peekEl;
        const peek = this._peek;
        if (!chip || !peek || !itemIds.includes(peek.itemId) || chip.hasClass('is-editing')) return;
        const cell = this.peekCell(peek.itemId, peek.projectId);
        if (!cell) return;
        this.fillPeekChip(chip, cell);
        this.placePeek();
    }

    /**
     * Someone's name or picture became known or changed: draw the people on
     * every cell again, and on the chip, and nothing else of the garden.
     */
    refreshAssignees() {
        const cells = Array.from(this.contentEl.querySelectorAll<HTMLElement>('.garden-item.has-assignees'));
        for (const cell of cells) {
            if (!cell.hasClass('is-editing') && cell.dataset.id) this.paintAssignees(cell, this.liveItem(cell.dataset.id));
        }
        const peek = this._peek;
        if (peek) this.repaintAssignees([peek.itemId], peek.projectId);
    }

    /**
     * The Assign row of a cell's menu: everyone who can see the cell, each a
     * row that assigns them to the whole selection, or takes them off it again.
     * Saved at once, and the people just added are told. A build without
     * accounts has no row.
     */
    private assignMenuItem(project: ProjectData, itemIds: string[]): MenuItem | null {
        if (!this.app.accounts) return null;
        const account = this.app.account;
        if (!account) return { label: 'Assign', sub: 'Sign in to assign', disabled: true };
        const known = account.peopleFor(project);
        const one = itemIds.length === 1 ? this.liveItem(itemIds[0]) : null;
        const count = one ? assigneesOf(one).length : 0;
        return {
            label: 'Assign',
            sub: count ? String(count) : undefined,
            panel: (panel, menu) => this.fillAssignPanel(panel, menu, project, itemIds, known),
        };
    }

    private fillAssignPanel(panel: HTMLElement, menu: MenuControls, project: ProjectData, itemIds: string[], known: Person[] | null) {
        const account = this.app.account;
        if (!account) return;
        panel.addClass('garden-assign-panel');
        const items = () => itemIds.map(id => this.liveItem(id)).filter((i): i is LayerItem => i !== null);
        const note = (text: string) => {
            panel.empty();
            panel.createDiv({ cls: 'garden-menu-note', text });
            menu.refit();
        };
        const mark = () => {
            const now = items();
            for (const row of Array.from(panel.querySelectorAll<HTMLElement>('.garden-assign-person'))) {
                const on = allAssigned(now, row.dataset.userId ?? '');
                row.toggleClass('is-active', on);
                row.setAttribute('aria-pressed', String(on));
                row.querySelector('.garden-menu-check')?.setText(on ? '✓' : '');
            }
            const one = itemIds.length === 1 ? now[0] : null;
            const count = one ? assigneesOf(one).length : 0;
            menu.setSub(count ? String(count) : '');
        };
        let shown = '';
        const draw = (people: Person[]) => {
            const key = people.map(p => `${p.id}:${p.name}:${p.avatar}`).join('|');
            if (key === shown) return;
            shown = key;
            panel.empty();
            for (const person of people) {
                const row = menuRow(
                    panel,
                    { label: person.name, sub: person.id === account.userId ? 'you' : undefined, active: false },
                    (slot) => slot.appendChild(avatarEl(person.avatar, 18, 'garden-assignee')),
                );
                row.addClass('garden-assign-person');
                row.dataset.userId = person.id;
                row.onclick = (e) => {
                    e.stopPropagation();
                    void this.toggleAssignment(project, itemIds, person.id, mark);
                };
            }
            mark();
            menu.refit();
        };
        if (known) draw(known);
        else note('Loading…');
        // Answered from memory within a minute of the last time; after that the list is checked again.
        account.loadPeopleFor(project)
            .then((people) => {
                if (panel.isConnected) draw(people);
            })
            .catch(() => {
                if (!known && panel.isConnected) note('Could not load people.');
            });
    }

    /** One tap in the Assign panel: saved at once, and whoever was just added is told. */
    private async toggleAssignment(project: ProjectData, itemIds: string[], userId: string, marked: () => void) {
        const account = this.app.account;
        const items = itemIds.map(id => this.liveItem(id)).filter((i): i is LayerItem => i !== null);
        if (!account || items.length === 0) return;
        const gained = toggleAssignee(items, userId);
        marked();
        this.repaintAssignees(itemIds, this.live(project).id);
        const saved = await this.app.saveGardenData();
        if (!saved || userId === account.userId) return;
        const live = this.live(project);
        for (const item of gained) account.assigned(live, item, [userId]);
    }

    /** Keep a cell's new text: how a board cell and the garden's chip both write it. */
    private keepText(item: LayerItem, { content, bold }: Pick<LayerItem, 'content' | 'bold'>) {
        if (content === item.content && JSON.stringify(bold) === JSON.stringify(item.bold)) return;
        const live = this.liveItem(item.id);
        for (const target of live && live !== item ? [item, live] : [item]) {
            target.content = content;
            if (bold) target.bold = bold;
            else delete target.bold;
        }
        this.drawPins();
        void this.app.saveGardenData();
    }

    /** Give a plant a new name, its seed's text: from its card's header or from the seed's chip. */
    private renameSeed(project: ProjectData, name: string) {
        const live = this.live(project);
        live.seed = live.name = project.seed = project.name = name;
        void this.app.saveGardenData();
    }

    private async deleteCell(item: LayerItem, project: ProjectData, arrayName: LayerName) {
        const target = this.live(project);
        const index = target[arrayName].findIndex(i => i.id === item.id);
        if (index !== -1) {
            target[arrayName].splice(index, 1);
            await this.save();
        }
    }


// --- Divider ratio saves after edit ---
private _splitRatio = 0.5; // persisted divider position (0 = top, 1 = bottom)


    openPlantMenu(project: ProjectData) {
        const anchor = this.kanbanCell(project.id, project.id)?.getBoundingClientRect();
        this.showSeedContextMenu(new MouseEvent('contextmenu', {
            clientX: anchor?.width ? anchor.left + anchor.width / 2 : window.innerWidth / 2,
            clientY: anchor?.height ? anchor.bottom : window.innerHeight / 2,
        }), project);
    }

    /**
     * A plant's menu, from its dots or a right-click or hold on its seed. Plant
     * type, seed and hue open their lists in the menu itself, under their rows.
     */
    private showSeedContextMenu(e: MouseEvent, project: ProjectData) {
        const assets = this.app.assetManager;
        const live = this.live(project);
        // The type list's stems wear the hue being picked, so it is kept at hand.
        let typeList: HTMLElement | null = null;

        const items: MenuItem[] = [];
        // A cell in any zone, so a plant grows from its seed with the board hidden too.
        // Not while it sleeps: its card hides the zones' + then.
        if (!live.standby) {
            items.push({
                label: 'Add',
                panel: (panel, menu) => {
                    for (const zone of ['flowers', 'stem', 'roots', 'minerals'] as const) {
                        const row = menuRow(panel, { label: ZONE_ONE[zone] }, (slot) => zoneIcon(slot, zone));
                        row.dataset.zone = zone;
                        row.onclick = (event) => {
                            event.stopPropagation();
                            menu.close();
                            this.newCell(project, zone);
                        };
                    }
                },
            });
        }
        items.push(
            {
                label: live.standby ? 'Wake up' : 'Standby',
                onClick: () => {
                    const target = this.live(project);
                    target.standby = project.standby = !target.standby;
                    void this.save();
                },
            },
        );

        if (EXTRAS) items.push(...projectMenu(this.app, live));
        if (PLANT_TYPES.length > 1) {
            items.push({
                label: 'Plant type',
                sub: plantTypeName(live.plantType),
                panel: (panel, menu) => {
                    typeList = panel;
                    panel.addClass('garden-menu-plant-types');
                    panel.setCssProps({ '--plant-filter': spriteFilter(live.standby, live.hue ?? 0) });
                    for (const type of PLANT_TYPES) {
                        // One stem, the very one the plant's first stem becomes.
                        const path = assets.getPlantTypeImagePath('stem', type, 0);
                        const url = path ? assets.getImageUrlSync(path) : null;
                        const row = menuRow(panel, { label: plantTypeName(type), active: type === live.plantType }, (slot) => {
                            if (!path || !url) return;
                            slot.createEl('img', {
                                cls: 'garden-menu-sprite',
                                attr: { src: url, alt: '', draggable: 'false', 'data-path': path },
                            });
                        });
                        row.dataset.plantType = type;
                        row.onclick = (event) => {
                            event.stopPropagation();
                            menu.close();
                            void this.changePlantType(project, type);
                        };
                    }
                },
            });
        }

        const seeds = assets.getSeedChoices();
        if (seeds.length) {
            items.push({
                label: 'Seed',
                panel: (panel, menu) => {
                    panel.addClass('garden-menu-seeds');
                    for (const seed of seeds) {
                        const row = menuRow(panel, { label: '', active: seed.path === live.seedImagePath }, (slot) => {
                            slot.createSpan('garden-menu-seed-icon').setCssProps({ '--seed-icon': `url("${seed.iconUrl}")` });
                        });
                        row.setAttribute('aria-label', seed.name);
                        row.dataset.seed = seed.path;
                        row.onclick = (event) => {
                            event.stopPropagation();
                            menu.close();
                            void this.changeSeed(project, seed.path);
                        };
                    }
                },
            });
        }

        items.push(
            {
                label: 'Plant hue',
                sub: `${live.hue ?? 0}°`,
                panel: (panel, menu) => {
                    // The garden shows every hue as it is picked; the store gets it on
                    // Enter, on leaving the field, on letting go of the slider or on the
                    // menu closing. Escape puts back the hue the menu opened with.
                    const start = live.hue ?? 0;
                    const row = panel.createDiv('garden-menu-hue');
                    const field = row.createEl('input', {
                        cls: 'garden-menu-hue-field',
                        type: 'number',
                        attr: { min: '0', max: '359', step: '1', inputmode: 'numeric', 'aria-label': 'Hue' },
                    });
                    const slider = row.createEl('input', {
                        cls: 'garden-menu-hue-slider',
                        type: 'range',
                        attr: { min: '0', max: '359', step: '1', 'aria-label': 'Hue' },
                    });
                    field.value = slider.value = String(start);

                    let shown = start;
                    let kept = start;
                    /** Paint `hue` everywhere it shows. The field is left alone while it is being typed in. */
                    const show = (hue: number, typing = false) => {
                        shown = hue;
                        if (!typing) field.value = String(hue);
                        slider.value = String(hue);
                        this.paintHue(project, hue);
                        typeList?.setCssProps({ '--plant-filter': spriteFilter(this.live(project).standby, hue) });
                        menu.setSub(`${hue}°`);
                    };
                    const keep = () => {
                        if (shown === kept) return;
                        kept = shown;
                        const target = this.live(project);
                        target.hue = project.hue = shown;
                        void this.app.saveGardenData();
                    };

                    // A number past either end is held at that end; a half-typed one waits.
                    field.addEventListener('input', () => {
                        const typed = Math.round(Number(field.value));
                        if (field.value === '' || !Number.isFinite(typed)) return;
                        const hue = Math.min(359, Math.max(0, typed));
                        show(hue, hue === typed);
                    });
                    // The arrows go round the colour wheel, 359 up to 0; with Shift in tens.
                    field.addEventListener('keydown', (event) => {
                        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                        event.preventDefault();
                        const step = (event.shiftKey ? 10 : 1) * (event.key === 'ArrowUp' ? 1 : -1);
                        show((((shown + step) % 360) + 360) % 360);
                    });
                    field.addEventListener('blur', () => {
                        field.value = String(shown);
                        keep();
                    });
                    slider.addEventListener('input', () => show(Number(slider.value)));
                    slider.addEventListener('change', keep);
                    row.addEventListener('keydown', (event) => {
                        if (event.key !== 'Enter') return;
                        event.preventDefault();
                        menu.close();
                    });

                    return (cancelled) => {
                        if (cancelled) show(start);
                        keep();
                    };
                },
            },
            { label: 'Recycle plant', danger: true, onClick: () => this.confirmRecycle(project) },
        );

        // Opened from the keyboard (Enter on the dots) the click has no point: the menu
        // opens under the dots and takes the focus, so the arrows work in it.
        const dots = e.type === 'click' && e.detail === 0 && e.currentTarget instanceof HTMLElement ? e.currentTarget : null;
        const menu = openMenu(items, dots ?? { x: e.clientX, y: e.clientY }, this.containerEl.ownerDocument);
        if (dots) menu.querySelector<HTMLElement>('.garden-menu-item')?.focus();
    }

    /** Give a plant another type: its stems and flowers take that type's sprites, the ones its menu shows. */
    private async changePlantType(project: ProjectData, type: string) {
        const live = this.live(project);
        if (type === live.plantType) return;
        live.plantType = project.plantType = type;
        for (const layer of ['stem', 'flowers'] as const) {
            for (const [index, item] of live[layer].entries()) {
                item.imagePath = this.app.assetManager.getPlantTypeImagePath(layer, type, index) || undefined;
            }
        }
        await this.save();
    }

    /** Plant another seed: the sprite on the horizon the plant grows from. */
    private async changeSeed(project: ProjectData, path: string) {
        const live = this.live(project);
        if (path === live.seedImagePath) return;
        live.seedImagePath = project.seedImagePath = path;
        await this.save();
    }

    /**
     * Show a plant in another hue on what is on screen, its sprite and its board
     * cards, without drawing the garden again: the hue field previews with this.
     */
    private paintHue(project: ProjectData, hue: number) {
        const standby = this.live(project).standby;
        for (const wrapper of Array.from(this.contentEl.querySelectorAll<HTMLElement>('.garden-plant-wrapper'))) {
            if (wrapper.dataset.projectId !== project.id) continue;
            const sprite = wrapper.querySelector<HTMLElement>('.garden-stem-container');
            if (sprite) sprite.style.filter = spriteFilter(standby, hue);
        }
        for (const column of Array.from(this.contentEl.querySelectorAll<HTMLElement>('.project-column'))) {
            if (column.dataset.projectId !== project.id) continue;
            const seed = column.querySelector<HTMLElement>('.seed-content');
            if (seed) seed.style.filter = `hue-rotate(${hue}deg)`;
        }
    }

    /** The menu on a cell, acting on the whole selection when there is one. */
    private showCellContextMenu(
        e: MouseEvent,
        cells: HTMLElement[],
        one: { item: LayerItem; project: ProjectData; arrayName: LayerName },
    ) {
        const multi = cells.length > 1;
        const locations = () => cells.map(c => this.locateCell(c)).filter((l): l is NonNullable<typeof l> => l !== null);
        const highlighted = cells.every(c => c.hasClass('garden-item-highlighted'));
        const allMinerals = cells.every(c => c.parentElement?.dataset.array === 'minerals');
        // A selection never spans two plants, so its people are the one plant's.
        const assign = this.assignMenuItem(one.project, locations().map(l => l.item.id));
        // Another cell like this one: with the board hidden it grows right here in the garden.
        const grow: MenuItem[] = this.live(one.project).standby || one.arrayName === 'stem' ? [] : [{
            label: `New ${ZONE_ONE[one.arrayName].toLowerCase()}`,
            onClick: () => this.newCell(one.project, one.arrayName),
        }];

        openMenu([
            ...grow,
            ...(EXTRAS && !multi ? ideaMenu(this.app, one.project, one.item, one.arrayName) : []),
            ...multi ? [] : [{
                label: this.notes.has(one.project.id, one.item.id) ? 'Unpin from garden' : 'Pin to garden',
                onClick: () => this.togglePin(one.project.id, one.item.id),
            }],
            {
                label: 'Delete',
                onClick: () => {
                    if (multi) void this.deleteSelectedCells();
                    else void this.deleteCell(one.item, one.project, one.arrayName);
                },
            },
            {
                label: highlighted ? 'Remove highlight' : 'Highlight',
                onClick: async () => {
                    for (const { item } of locations()) item.highlighted = !highlighted || undefined;
                    await this.save();
                },
            },
            ...(assign ? [assign] : []),
            ...(allMinerals ? [this.mineralMenu(cells)] : []),
            {
                label: 'Move to',
                panel: (panel, menu) => {
                    for (const zone of ['minerals', 'roots', 'stem', 'flowers'] as const) {
                        const row = menuRow(panel, { label: ZONE_LABELS[zone] });
                        row.onclick = () => {
                            for (const location of locations()) {
                                if (location.arrayName === zone) continue;
                                const project = this.live(location.project);
                                const from = project[location.arrayName];
                                const at = from.findIndex(item => item.id === location.item.id);
                                if (at === -1) continue;
                                const [item] = from.splice(at, 1);
                                item.isComplete = zone === 'flowers';
                                item.imagePath = this.app.assetManager.assignRandomImage(zone, project.plantType) || undefined;
                                project[zone].push(item);
                            }
                            menu.close();
                            this.clearSelection();
                            void this.save();
                        };
                    }
                },
            },
            {
                label: 'Convert to stem',
                disabled: !allMinerals,
                onClick: async () => {
                    // By id, not by index: each move renumbers the list behind it.
                    for (const { project, item } of locations()) {
                        const at = project.minerals.findIndex(m => m.id === item.id);
                        if (at === -1) continue;
                        project.minerals.splice(at, 1);
                        item.imagePath = this.app.assetManager.assignRandomImage('stem', project.plantType) || undefined;
                        project.stem.push(item);
                    }
                    this.clearSelection();
                    await this.save();
                },
            },
        ], { x: e.clientX, y: e.clientY });
    }

    private mineralMenu(cells: HTMLElement[]): MenuItem {
        const assets = this.app.assetManager;
        return {
            label: 'Mineral icon',
            panel: (panel, menu) => {
                panel.addClass('garden-menu-minerals');
                const current = cells.map(cell => this.locateCell(cell)?.item.imagePath);
                for (const path of assets.getMineralChoices()) {
                    const src = assets.getImageUrlSync(path);
                    if (!src) continue;
                    const name = path.split('/').pop()!.replace(/\.png$/, '').replace(/^mineral/, 'Mineral ');
                    const button = panel.createEl('button', {
                        cls: 'garden-menu-item',
                        attr: { type: 'button', title: name, 'aria-label': name, 'aria-pressed': String(current.every(p => p === path)) },
                    });
                    button.createEl('img', { cls: 'garden-menu-sprite', attr: { src, alt: '', draggable: 'false' } });
                    button.onclick = event => {
                        event.stopPropagation();
                        for (const cell of cells) {
                            const target = this.locateCell(cell);
                            if (target?.arrayName === 'minerals') target.item.imagePath = path;
                        }
                        menu.close();
                        void this.save();
                    };
                }
            },
        };
    }

    private confirmRecycle(project: ProjectData) {
        new ConfirmDeleteModal(project.seed, async () => {
            const index = this.app.gardenData.findIndex(p => p.id === project.id);
            if (index === -1) return;
            this.app.gardenData.splice(index, 1);
            if (this.app.focusId === project.id) this.app.setFocus();
            await this.save();
        }).open();
    }

    /**
     * With a tag hidden, the board says how many plants are out of sight, and
     * its menu brings them back, a tag at a time or all at once.
     */
    private createHiddenNote(parent: HTMLElement) {
        if (this.app.focusId) return;
        if (EXTRAS && this.app.gardenData.some(p => this.app.isArchived(p))) {
            const archived = parent.createEl('button', { type: 'button', cls: 'kanban-hidden-note', text: 'Project archive' });
            archived.onclick = () => openArchive(this.app);
        }
        if (this.app.soloTag) {
            const note = parent.createEl('button', {
                cls: 'kanban-hidden-note', text: 'Exit solo',
                attr: { type: 'button', title: 'Showing only ' + this.app.soloTag },
            });
            note.onclick = () => this.app.setSoloTag('');
            return;
        }
        const hidden = this.app.gardenData.filter(p => !this.app.isArchived(p) && isHidden(p, this.app.hiddenTags));
        if (hidden.length === 0) return;
        const tags = gardenTags(hidden).filter(tag => this.app.hiddenTags.has(tagKey(tag)));
        const note = parent.createEl('button', {
            cls: 'kanban-hidden-note',
            text: hidden.length === 1 ? '1 plant hidden' : `${hidden.length} plants hidden`,
            attr: { type: 'button', title: `Hidden: ${tags.join(', ')}` },
        });
        note.onclick = (e) => {
            e.stopPropagation();
            openMenu([
                { label: 'Show', heading: true },
                ...tags.map(tag => ({ label: tag, onClick: () => this.app.setTagHidden(tag, false) })),
                ...(tags.length > 1 ? [{ label: 'Show all', onClick: () => this.app.showAllTags() }] : []),
            ], note, this.containerEl.ownerDocument);
        };
    }

    // --- Under a plant's name: its description and its tags ---
    // The seed cell shows them only when the plant has them, so a plain plant
    // looks as it always has. Selecting the name, or moving the focus into the
    // cell, makes the cell active (is-active): it then also offers "Add a
    // description" and "+ tag", and a × on each tag. A press anywhere outside
    // the cell, or the focus landing somewhere outside it, ends that again. A
    // tag's chip opens its menu: hide the plants with it on this device, the
    // way the pill menu's Tags does (a build without accounts has no pill), or
    // take it off this plant.
    //
    // It is a press, not the focus, that ends it on a touch screen. iOS gives a
    // tapped button no focus, so tapping "+ tag" takes the focus off the name
    // without putting it anywhere; were that the end of the cell, "+ tag" would
    // be gone before the tap reached it. So focus that goes nowhere leaves the
    // cell as it is.
    //
    // Nothing here changes the cell's size while a press is under way. The
    // cell grows as it starts and shrinks as it ends, and a field is not the
    // height of the text it stands in for, so what stands below them moves. A
    // press and its click land on what is under them each time, so moved in
    // between, the click is lost or goes to something else: a tap on Roots'
    // "+" just under the cell would open a cell in Minerals, a tap on "+ tag"
    // with the description still open would only close the description. So
    // each such change waits until the press is over and its click has found
    // what it clicks (afterSeedPress). A key has no press: Enter and Escape
    // close a field at once, and the focus moving with Tab a moment later.
    //
    // Every change is saved at once, the way a new name is (renameSeed), and
    // drawn into this cell alone. Only a tag hidden on this device draws the
    // garden again, so the plant goes out of sight as hiding the tag takes it,
    // and the board's hidden-plants note counts it.

    /** The plant whose seed cell is active, so a redraw of the board draws it active again. */
    private _activeSeedId: string | null = null;
    /** The document whose presses are watched (watchSeedPointer), from the first drawing of the board. */
    private _seedWatchDoc: Document | null = null;
    /** The pointers pressed down on that document now, so a change of a seed cell's size can wait for them. */
    private readonly _seedPresses = new Set<number>();

    private activateSeed(cell: HTMLElement, projectId: string) {
        if (this._activeSeedId === projectId && cell.hasClass('is-active')) return;
        this.deactivateSeed();
        cell.addClass('is-active');
        this._activeSeedId = projectId;
    }

    /** End the active seed cell, at once. A field still open in it closes, and keeps what was written in it. */
    private deactivateSeed() {
        this._activeSeedId = null;
        const doc = this._seedWatchDoc ?? this.containerEl.ownerDocument;
        for (const cell of Array.from(doc.querySelectorAll<HTMLElement>('.seed-cell.is-active'))) {
            cell.removeClass('is-active');
            const focused = doc.activeElement as HTMLElement | null;
            if (focused && focused.tagName === 'INPUT' && cell.contains(focused)) focused.blur();
        }
    }

    /** End this plant's seed cell once the press under way is over, unless another cell has been made active by then. */
    private deactivateSeedAfterPress(projectId: string) {
        this.afterSeedPress(() => {
            if (this._activeSeedId === projectId) this.deactivateSeed();
        });
    }

    /**
     * Run `then` once the press now under way is over and the click it brings
     * has found what it clicks: a change of size after that moves nothing out
     * from under it. A press that brings no click (a hold, a drag, a swipe the
     * browser takes for a scroll) is over a moment after it lifts. With no
     * press down, `then` runs once the event at hand is done: a key, or the
     * focus moving as a tap's click arrives, which comes after the finger has
     * lifted, with the click itself still to come in the same go.
     */
    private afterSeedPress(then: () => void) {
        const doc = this._seedWatchDoc ?? this.containerEl.ownerDocument;
        const win = doc.defaultView ?? window;
        if (this._seedPresses.size === 0) {
            win.setTimeout(then, 0);
            return;
        }
        let lifted: number | null = null;
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            if (lifted !== null) win.clearTimeout(lifted);
            doc.removeEventListener('click', onClick, true);
            doc.removeEventListener('pointerup', onUp, true);
            doc.removeEventListener('pointercancel', onCancel, true);
            then();
        };
        // By the time a click reaches the document, what it clicks is settled.
        const onClick = () => win.setTimeout(finish, 0);
        const onUp = () => {
            if (lifted !== null) win.clearTimeout(lifted);
            lifted = win.setTimeout(finish, SEED_CLICK_WAIT_MS);
        };
        const onCancel = () => win.setTimeout(finish, 0);
        doc.addEventListener('click', onClick, true);
        doc.addEventListener('pointerup', onUp, true);
        doc.addEventListener('pointercancel', onCancel, true);
    }

    private onSeedPointerDown = (e: PointerEvent) => {
        // A first finger or a mouse press starts afresh: a release that was never seen
        // (it happened outside the window) leaves no press behind that is still down.
        if (e.isPrimary) this._seedPresses.clear();
        this._seedPresses.add(e.pointerId);
        const id = this._activeSeedId;
        if (id === null) return;
        const target = e.target as Element | null;
        if (target?.closest?.('.seed-cell.is-active')) return;
        this.deactivateSeedAfterPress(id);
    };

    private onSeedPointerUp = (e: PointerEvent) => {
        this._seedPresses.delete(e.pointerId);
    };

    /** The presses on the board's document, watched from its first drawing until the view closes. */
    private watchSeedPointer(doc: Document) {
        if (this._seedWatchDoc === doc) return;
        this.unwatchSeedPointer();
        // Capturing, so a control that keeps its press to itself is still seen.
        doc.addEventListener('pointerdown', this.onSeedPointerDown, true);
        doc.addEventListener('pointerup', this.onSeedPointerUp, true);
        doc.addEventListener('pointercancel', this.onSeedPointerUp, true);
        this._seedWatchDoc = doc;
    }

    private unwatchSeedPointer() {
        const doc = this._seedWatchDoc;
        doc?.removeEventListener('pointerdown', this.onSeedPointerDown, true);
        doc?.removeEventListener('pointerup', this.onSeedPointerUp, true);
        doc?.removeEventListener('pointercancel', this.onSeedPointerUp, true);
        this._seedWatchDoc = null;
        this._seedPresses.clear();
    }

    /** Give a plant a new description, or none, saved at once like a new name (renameSeed). */
    private keepDescription(project: ProjectData, text: string) {
        const live = this.live(project);
        if (!setDescription(live, text)) return;
        if (live !== project) setDescription(project, text);
        void this.app.saveGardenData();
    }

    /**
     * Put a tag on a plant or take it off, saved at once. False when the tag
     * is one hidden on this device: the plant goes out of sight, and the
     * garden is drawn again without it, as hiding the tag does, once any
     * press is over.
     */
    private keepTag(project: ProjectData, tag: string, on: boolean): boolean {
        const live = this.live(project);
        if (hasTag(live, tag) === on) return true;
        setTag(live, tag, on);
        if (live !== project) setTag(project, tag, on);
        if (EXTRAS) {
            const layer = this.world?.querySelector<HTMLElement>('.garden-plants-layer');
            if (layer) drawLinks(layer, this.app, this.shownPlants(), i => plantCentre(i) + this.exampleInset);
        }
        if (isHidden(live, this.app.hiddenTags, this.app.soloTag)) {
            this._activeSeedId = null;
            this.afterSeedPress(() => void this.save());
            return false;
        }
        void this.app.saveGardenData();
        return true;
    }

    /**
     * The description and tags under a plant's name, and while the cell is
     * active the ways to write them. Built with the column; each change
     * redraws this part of the cell alone, never the board.
     */
    private createSeedMeta(seedCell: HTMLElement, project: ProjectData) {
        const doc = seedCell.ownerDocument;
        const meta = seedCell.createDiv('seed-meta');
        // The text itself is what to tap to write it again; a keyboard reaches it with Tab.
        const description = meta.createDiv({
            cls: 'seed-description',
            attr: { role: 'button', tabindex: '0', title: 'Edit the description' },
        });
        const addDescription = meta.createEl('button', {
            cls: 'seed-description-add',
            text: 'Add a description',
            attr: { type: 'button' },
        });
        const tags = meta.createDiv('seed-tags');
        const addTag = tags.createEl('button', {
            cls: 'seed-tag-add',
            text: '+ tag',
            attr: { type: 'button', 'aria-label': 'Add a tag' },
        });

        /** What the plant holds now, as the classes its cell is shown by. */
        const mark = () => {
            const live = this.live(project);
            const described = descriptionOf(live) !== '';
            const tagged = tagsOf(live).length > 0;
            seedCell.toggleClass('has-description', described);
            seedCell.toggleClass('has-tags', tagged);
            seedCell.toggleClass('has-meta', described || tagged);
        };

        const drawDescription = () => {
            description.setText(descriptionOf(this.live(project)));
            mark();
        };

        /** A tag's own menu, from its chip: hide every plant with it here, or take it off this plant. */
        const tagMenu = (tag: string, chip: HTMLElement) => {
            openMenu([
                { label: tag, heading: true },
                {
                    label: 'Hide in the garden',
                    sub: 'This device',
                    onClick: () => {
                        this._activeSeedId = null;
                        this.app.setTagHidden(tag, true);
                    },
                },
                {
                    label: tagKey(this.app.soloTag) === tagKey(tag) ? 'Exit solo' : 'Solo',
                    sub: 'This view',
                    onClick: () => {
                        this._activeSeedId = null;
                        this.app.setSoloTag(tagKey(this.app.soloTag) === tagKey(tag) ? '' : tag);
                    },
                },
                { label: 'Remove from this plant', onClick: () => takeOff(tag, chip) },
            ], chip, doc);
        };

        // Made in the cell's own document (a popped-out window has its own); drawTags puts it in place.
        const chipFor = (tag: string) => {
            const chip = tags.createSpan({ cls: 'seed-tag' });
            chip.dataset.tag = tag;
            const label = chip.createEl('button', {
                cls: 'seed-tag-label',
                text: tag,
                attr: { type: 'button', 'aria-haspopup': 'menu', title: `Hide, solo or remove ${tag}` },
            });
            label.onclick = (e) => {
                e.stopPropagation();
                tagMenu(tag, chip);
            };
            const remove = chip.createEl('button', {
                cls: 'seed-tag-remove',
                text: '×',
                attr: { type: 'button', 'aria-label': `Remove tag ${tag}`, title: 'Remove this tag' },
            });
            remove.onclick = (e) => {
                e.stopPropagation();
                takeOff(tag, chip);
            };
            return chip;
        };
        // The chips stand before "+ tag" and the field for a new one after it,
        // so drawing them never touches the field being typed in. A chip that
        // stays is the same element, left where it is: a press on its × that is
        // still on its way to a click is never pulled out from under it.
        const drawTags = () => {
            const wanted = tagsOf(this.live(project));
            const chips = new Map<string, HTMLElement>();
            for (const chip of Array.from(tags.querySelectorAll<HTMLElement>(':scope > .seed-tag'))) {
                if (wanted.includes(chip.dataset.tag ?? '')) chips.set(chip.dataset.tag ?? '', chip);
                else chip.remove();
            }
            let next: Element = addTag;
            for (const tag of [...wanted].reverse()) {
                const chip = chips.get(tag) ?? chipFor(tag);
                if (chip.nextElementSibling !== next || chip.parentElement !== tags) tags.insertBefore(chip, next);
                next = chip;
            }
            mark();
        };

        /** Take a tag off. A keyboard that was on its chip goes on to the next ×, or to "+ tag". */
        const takeOff = (tag: string, chip: HTMLElement) => {
            const held = chip.contains(doc.activeElement);
            const at = Array.from(tags.querySelectorAll(':scope > .seed-tag')).indexOf(chip);
            this.keepTag(project, tag, false);
            drawTags();
            if (!held) return;
            const next = tags.querySelectorAll<HTMLElement>(':scope > .seed-tag .seed-tag-remove')[at];
            (next ?? addTag).focus();
        };

        // --- Writing the description, in place of the text ---
        const editDescription = () => {
            if (meta.hasClass('is-describing')) return;
            meta.addClass('is-describing');
            const field = meta.createEl('input', {
                cls: 'seed-description-field',
                type: 'text',
                attr: {
                    maxlength: String(MAX_DESCRIPTION_LENGTH),
                    placeholder: 'Add a description',
                    'aria-label': 'Description',
                    enterkeyhint: 'done',
                    autocomplete: 'off',
                },
            });
            field.value = descriptionOf(this.live(project));
            meta.insertBefore(field, tags);
            let open = true;
            /**
             * Close the field, keeping what was written or not. From a key it goes
             * at once, and the focus goes back to the text or its button; left for
             * a press (a tap on "+ tag", on a ×, anywhere), what was written is kept
             * at once and the text takes the field's place once that press is over.
             */
            const close = (keep: boolean, refocus: boolean) => {
                if (!open) return;
                open = false;
                if (keep) this.keepDescription(project, field.value);
                const swap = () => {
                    // Back in it before it went: it stays open, its text already kept.
                    if (!refocus && field.isConnected && doc.activeElement === field) {
                        open = true;
                        return;
                    }
                    field.remove();
                    meta.removeClass('is-describing');
                    drawDescription();
                    if (refocus) (descriptionOf(this.live(project)) ? description : addDescription).focus();
                };
                if (refocus) swap();
                else this.afterSeedPress(swap);
            };
            field.addEventListener('keydown', (e) => {
                if (isComposing(e) || (e.key !== 'Enter' && e.key !== 'Escape')) return;
                e.preventDefault();
                e.stopPropagation();
                close(e.key === 'Enter', true);
            });
            // Leaving keeps what was written: a tap elsewhere, Tab, or the cell ending.
            // focusout rather than blur, so the cell still hears where the focus went.
            field.addEventListener('focusout', () => close(true, false));
            // As the name is when it is written in: the whole text, ready to be replaced or changed.
            field.focus();
            field.select();
        };
        description.addEventListener('click', (e) => {
            e.stopPropagation();
            editDescription();
        });
        description.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            editDescription();
        });
        addDescription.onclick = (e) => {
            e.stopPropagation();
            editDescription();
        };

        // --- Putting tags on, one after another ---
        const openTagField = () => {
            const already = tags.querySelector<HTMLInputElement>('.seed-tag-field');
            if (already) return already.focus();
            tags.addClass('is-adding');
            // The garden's other tags, offered as the field is typed in.
            const suggestions = tags.createEl('datalist');
            suggestions.id = `seed-tag-options-${++seedFieldCount}`;
            const field = tags.createEl('input', {
                cls: 'seed-tag-field',
                type: 'text',
                attr: {
                    maxlength: String(MAX_TAG_LENGTH),
                    list: suggestions.id,
                    placeholder: 'Tag',
                    'aria-label': 'New tag',
                    enterkeyhint: 'enter',
                    autocomplete: 'off',
                },
            });
            const suggest = () => {
                suggestions.empty();
                const live = this.live(project);
                for (const tag of gardenTags(this.app.gardenData)) {
                    if (!hasTag(live, tag)) suggestions.createEl('option', { value: tag });
                }
            };
            let open = true;
            /**
             * Close the field. Kept, what is still in it goes on as a tag too. From a
             * key it goes at once and the focus goes back to "+ tag"; left for a
             * press, the tag goes on at once and the field gives its place back
             * once that press is over, as the description's does.
             */
            const close = (keep: boolean, refocus: boolean) => {
                if (!open) return;
                open = false;
                const rest = keep ? field.value : '';
                field.value = '';
                // The plant went out of sight: the garden is being drawn without it.
                if (rest.trim() && !put([rest])) return;
                const swap = () => {
                    // Back in it before it went: it stays, ready for the next tag.
                    if (!refocus && field.isConnected && doc.activeElement === field) {
                        open = true;
                        drawTags();
                        suggest();
                        return;
                    }
                    field.remove();
                    suggestions.remove();
                    tags.removeClass('is-adding');
                    drawTags();
                    if (refocus) addTag.focus();
                };
                if (refocus) swap();
                else this.afterSeedPress(swap);
            };
            /** Put tags on the plant. False when one of them hid it here: the garden is being drawn without it. */
            const put = (texts: string[]): boolean => {
                for (const text of texts) {
                    const tag = cleanTag(text);
                    if (tag && !this.keepTag(project, tag, true)) return false;
                }
                return true;
            };
            /** Put tags on and keep the field open for the next one, unless the plant just went out of sight. */
            const putAndGoOn = (texts: string[]) => {
                if (!put(texts)) {
                    open = false;
                    return;
                }
                drawTags();
                suggest();
            };
            field.addEventListener('keydown', (e) => {
                if (isComposing(e)) return;
                if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    const text = field.value;
                    field.value = '';
                    putAndGoOn([text]);
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    close(false, true);
                }
            });
            field.addEventListener('input', (e) => {
                const input = e as InputEvent;
                if (input.isComposing) return;
                // A comma ends a tag, typed or pasted. The field is read rather than the key,
                // since a phone's keyboard does not always say which key it was.
                if (field.value.includes(',')) {
                    const parts = field.value.split(',');
                    field.value = parts.pop() ?? '';
                    putAndGoOn(parts);
                    return;
                }
                // One of the garden's tags picked from the suggestions goes on at once.
                const picked = input.inputType === 'insertReplacementText'
                    && Array.from(suggestions.options).some(option => tagKey(option.value) === tagKey(field.value));
                if (!picked) return;
                const text = field.value;
                field.value = '';
                putAndGoOn([text]);
            });
            // Leaving closes the field. A tag typed but not yet ended with Enter still goes
            // on, so a phone keyboard's Done, which only leaves the field, never loses it.
            field.addEventListener('focusout', () => close(true, false));
            suggest();
            field.focus();
        };
        addTag.onclick = (e) => {
            e.stopPropagation();
            openTagField();
        };

        drawDescription();
        drawTags();
    }

    createProjectColumn(parent: HTMLElement, project: ProjectData) {

        const column = parent.createDiv({ cls: "project-column" });
        column.dataset.projectId = project.id;
        // Where your garden ends and your friends' plants begin.
        const section = this.app.sectionOf(project);
        if (section !== 'own') column.addClass('is-friend-plant');
        const shown = this.shownPlants();
        const next = shown[shown.indexOf(project) + 1];
        if (next && this.app.sectionOf(next) !== section) column.addClass('is-section-end');

        const columnCard = column.createDiv("column-card");
        const columnBody = columnCard.createDiv("column-body");

        // --- TOP HALF (Flowers, Stem) ---
        const topHalf = columnBody.createDiv("column-top-half");
        this.createZone(topHalf, project, 'flowers');
        this.createZone(topHalf, project, 'stem');

        // --- SEED (Now acts as the header) ---
        const seedCell = columnBody.createDiv("garden-zone seed-cell");
        
        seedCell.createDiv({ cls: "column-drag-handle", text: "⠿" });
        const seedContent = seedCell.createDiv({ text: project.seed, cls: "seed-content draggable-cell", attr: { tabindex: "0" } });
        seedContent.dataset.id = project.id;
        if (EXTRAS) showDates(seedContent, project);
        seedContent.contentEditable = "false";
        
        // Apply Hue Filter
        seedContent.setCssStyles({ color: '#6e7f9c' });
        seedContent.style.filter = `hue-rotate(${project.hue ?? 0}deg)`;

        seedContent.addEventListener("click", (e) => {
            if (seedContent.hasClass("is-editing")) return;
            e.stopPropagation();
            this.selectCell(seedContent);
            this.activateSeed(seedCell, project.id);
        });

        seedContent.addEventListener("dblclick", () => this.startEditing(seedContent));

        seedContent.addEventListener("blur", () => {
            if (!seedContent.hasClass("is-editing")) {
                this.deselectCell(seedContent);
                return;
            }
            seedContent.removeClass("is-editing");
            seedContent.contentEditable = "false";
            const seed = seedContent.getText().trim();
            // An emptied name is not a name: put the old one back.
            if (!seed) {
                seedContent.setText(project.seed);
                return;
            }
            if (seed === project.seed) return;
            this.renameSeed(project, seed);
        });

        seedContent.addEventListener("keydown", (e: KeyboardEvent) => {
            if (e.defaultPrevented || isComposing(e) || e.repeat) return;
            if (EXTRAS && e.key === 'Escape' && seedContent.hasClass('is-editing')) {
                e.preventDefault();
                seedContent.removeClass('is-editing');
                seedContent.contentEditable = 'false';
                seedContent.setText(this.live(project).seed);
                this.selectCell(seedContent);
                return;
            }
            if (e.key !== "Enter") return;
            if (EXTRAS && !seedContent.hasClass('is-editing')) this.selectCell(seedContent);
            if (seedContent.hasClass("is-editing")) {
                e.preventDefault();
                seedContent.blur();
            } else if (seedContent.hasClass("is-selected")) {
                e.preventDefault();
                this.startEditing(seedContent);
            }
        });

        // --- Share: only where sharing is possible ---
        if (this.app.onSharePlant) {
            const shareBtn = seedCell.createEl('button', {
                cls: 'seed-context-btn seed-share-btn',
                attr: { type: 'button', title: 'Share this plant', 'aria-label': 'Share this plant' },
            });
            setIcon(shareBtn, ICONS.share);
            shareBtn.toggleClass('is-shared', !!project.sharedPlantId);
            shareBtn.onclick = (e) => {
                e.stopPropagation();
                this.app.onSharePlant?.(project.id);
            };
        }

        // --- Standby, and the menu ---
        const menuBtn = seedCell.createEl('button', { cls: 'seed-context-btn', attr: { type: 'button' } });
        const updateMenuBtn = () => {
            setIcon(menuBtn, project.standby ? ICONS.eyeClosed : ICONS.dots);
            menuBtn.setAttribute('aria-label', (project.standby ? 'Wake up ' : 'Project menu for ') + project.seed);
            menuBtn.toggleClass('is-standby-eye', !!project.standby);
            column.toggleClass('is-standby', this.app.focusId !== project.id && (!!project.standby || this.app.isResting(project)));
        };

        // Clicking the eye toggles standby off. Clicking the dots opens the menu.
        menuBtn.onclick = (e) => {
            e.stopPropagation();
            if (project.standby) {
                project.standby = false;
                this.live(project).standby = false;
                void this.save();
            } else {
                this.showSeedContextMenu(e, project);
            }
        };

        // Hover effect: swap to open eye
        // On a sleeping plant the shut eye opens under the pointer: click to wake it.
        menuBtn.addEventListener('mouseenter', () => {
            if (project.standby) setIcon(menuBtn, ICONS.eyeOpen);
        });
        menuBtn.addEventListener('mouseleave', () => {
            if (project.standby) setIcon(menuBtn, ICONS.eyeClosed);
        });

        // Right-click on seed text also opens the menu
        seedContent.addEventListener("contextmenu", (e: MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            this.showSeedContextMenu(e, project);
        });

        updateMenuBtn(); // Set initial state
        if (EXTRAS && this.app.isResting(project)) {
            const rest = seedCell.createEl('button', { type: 'button', cls: 'review-state', attr: { 'aria-label': 'Resume ' + project.seed } });
            rest.createEl('img', { attr: { src: restUrl, alt: 'Resting' } });
            rest.onclick = () => openProjectHistory(this.app, this.live(project));
        }

        // --- The description and tags under the name, and when the cell is active ---
        this.createSeedMeta(seedCell, project);
        this.watchSeedPointer(seedCell.ownerDocument);
        if (this._activeSeedId === project.id) seedCell.addClass('is-active');
        // Both wait for the press that moved the focus, if any (see the note above activateSeed):
        // a chip pressed in a cell that is not active yet must not move before its click.
        seedCell.addEventListener('focusin', () => this.afterSeedPress(() => {
            if (seedCell.isConnected && seedCell.contains(seedCell.ownerDocument.activeElement)) this.activateSeed(seedCell, project.id);
        }));
        seedCell.addEventListener('focusout', (e) => {
            const next = e.relatedTarget as Node | null;
            // Focus that goes nowhere is left to the press that took it.
            if (!next || seedCell.contains(next)) return;
            if (this._activeSeedId === project.id) this.deactivateSeedAfterPress(project.id);
        });
        // Escape on the name puts the cell back as it was; the shortcut lets go of the focus.
        seedCell.addEventListener('keydown', (e) => {
            if (e.defaultPrevented || isComposing(e)) return;
            if (e.key === 'Escape' && e.target === seedContent && !seedContent.hasClass('is-editing')) this.deactivateSeed();
        });

        // --- BOTTOM HALF (Roots, Minerals) ---
        const bottomHalf = columnBody.createDiv("column-bottom-half");
        this.createZone(bottomHalf, project, 'roots');
        this.createZone(bottomHalf, project, 'minerals');
    }

    /** One zone of a card: its label, its + and its list. The four differ only in name. */
    private createZone(parent: HTMLElement, project: ProjectData, arrayName: LayerName) {
        const zone = parent.createDiv(`garden-zone ${arrayName}-zone`);
        const label = zone.createDiv("garden-zone-label-row");
        const name = label.createDiv({ cls: "zone-label" });
        zoneIcon(name, arrayName);
        name.createSpan({ text: ZONE_LABELS[arrayName] });
        const add = label.createEl('button', { cls: 'zone-add-btn', text: '+' });
        add.onclick = () => this.addNewItem(project, arrayName);
        this.createSortableList(zone, project, arrayName);
    }

    createSortableList(parent: HTMLElement, project: ProjectData, arrayName: LayerName) {
        const listContainer = parent.createDiv({ cls: "kanban-list" });
        listContainer.dataset.projectId = project.id;
        listContainer.dataset.array = arrayName;

        project[arrayName].forEach(item => {
            const el = listContainer.createDiv({ cls: "garden-item draggable-cell", attr: { tabindex: "0" } });
            el.dataset.id = item.id;
            if (EXTRAS && item.id === this.app.focusTask && project.id === this.app.focusId) el.addClass('garden-item-highlighted');
            drawTitle(el, item);
            if (EXTRAS) showDates(el, item);
            this.paintAssignees(el, item);
            if (item.highlighted) {
                el.addClass('garden-item-highlighted');
            }
            
            el.addEventListener("mouseenter", () => {
                if (arrayName === 'stem' || arrayName === 'flowers') this.scareFireflies(project.id);
                this.highlightPlantPart(item.id);
            });

            el.addEventListener("mouseleave", () => {
                // Only remove brightness if the cell isn't selected
                if (!el.hasClass("is-selected")) {
                    this.unhighlightPlantPart(item.id);
                }
            });

            el.addEventListener("click", (e) => {
                // The second click of a double-click belongs to editing, not selecting.
                if (e.detail === 2 || el.hasClass("is-editing")) return;
                e.stopPropagation();
                if (arrayName === 'stem' || arrayName === 'flowers') this.scareFireflies(project.id);

                const list = el.parentElement;
                const last = this.selectedCells[this.selectedCells.length - 1];

                if (e.ctrlKey || e.metaKey) {
                    // A selection never spans two plants.
                    const open = this.selectedCells[0]?.parentElement?.dataset.projectId;
                    if (open !== undefined && open !== list?.dataset.projectId) this.clearSelection();
                    if (el.hasClass("is-selected")) this.unselect(el);
                    else this.select(el);
                    return;
                }

                if (e.shiftKey && list && last?.parentElement === list) {
                    // Everything from the cell selected last to this one, in this zone.
                    const cells = (Array.from(list.children) as HTMLElement[]).filter(c => c.hasClass('garden-item'));
                    const [from, to] = [cells.indexOf(last), cells.indexOf(el)].sort((a, b) => a - b);
                    for (const cell of cells.slice(from, to + 1)) this.select(cell);
                    return;
                }

                this.selectSingleCell(el);
            });

            el.addEventListener("dblclick", () => this.startEditing(el));

            el.addEventListener("blur", () => {
                if (el.hasClass("is-editing")) this.stopEditing(el, item);
                else if (!EXTRAS || !this.selectedCells.includes(el)) this.deselectCell(el);
            });

            el.addEventListener("keydown", (e: KeyboardEvent) => {
                if (e.defaultPrevented || isComposing(e)) return;
                if (el.isContentEditable && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
                    // Let the editor format its selection without triggering a host shortcut.
                    e.stopPropagation();
                    return;
                }
                if (EXTRAS && e.key === 'Escape' && el.hasClass('is-editing')) {
                    e.preventDefault();
                    this.stopEditing(el, item, false);
                    this.selectSingleCell(el);
                    return;
                }
                const erase = e.key === "Backspace" || e.key === "Delete";
                if (e.key !== "Enter" && !erase) return;
                const editing = el.hasClass("is-editing");
                if (EXTRAS && !editing && e.repeat) return;
                if (EXTRAS && !editing && !erase && !el.hasClass('is-selected')) this.selectSingleCell(el);
                if (!editing && !el.hasClass("is-selected")) return;

                if (e.key === "Enter") {
                    e.preventDefault();
                    if (!editing) return this.startEditing(el);
                    this.stopEditing(el, item);
                    if (EXTRAS) this.selectSingleCell(el);
                    else el.blur();
                    return;
                }
                // Backspace in an emptied cell deletes it, as it does on the board.
                if (editing && el.getText().trim() !== "") return;
                e.preventDefault();
                if (!editing && this.selectedCells.length > 1) void this.deleteSelectedCells();
                else void this.deleteCell(item, project, arrayName);
            });

            el.addEventListener("contextmenu", (e: MouseEvent) => {
                e.preventDefault();
                e.stopPropagation();
                const multi = this.selectedCells.includes(el) && this.selectedCells.length > 1;
                if (!multi) this.selectSingleCell(el);
                this.showCellContextMenu(e, multi ? this.selectedCells : [el], { item, project, arrayName });
            });
        });

        Sortable.create(listContainer, {
            group: 'garden-items',
            animation: 150,
            // Touch: hold to pick up, so a swipe still scrolls the board.
            delay: 250,
            delayOnTouchOnly: true,
            touchStartThreshold: 6,
            ghostClass: 'sortable-ghost',
            onStart: () => { this._boardDragging = true; },
            onEnd: (evt: SortableEvent) => {
                this._boardDragging = false;
                void this.handleDrop(evt);
            }
        });
    }

    async handleDrop(evt: SortableEvent) {
        const targetProjectId = evt.to.dataset.projectId;
        const sourceProjectId = evt.from.dataset.projectId;
        const targetArrayName = evt.to.dataset.array as LayerName;
        const sourceArrayName = evt.from.dataset.array as LayerName;
        const itemId = evt.item.dataset.id;

        if (!targetProjectId || !sourceProjectId || !targetArrayName || !sourceArrayName || !itemId) return;

        const sourceProject = this.app.gardenData.find(p => p.id === sourceProjectId);
        const targetProject = this.app.gardenData.find(p => p.id === targetProjectId);
        if (!sourceProject || !targetProject) return;

        const sourceArray = sourceProject[sourceArrayName];
        const itemIndex = sourceArray.findIndex(i => i.id === itemId);
        if (itemIndex === -1) return;

        const movedItem = sourceArray.splice(itemIndex, 1)[0];
        if (!movedItem) return;

        // A cell takes the look of where it lands: a sprite of its new zone, of
        // its new plant's type, picked as a new cell's is. No chimeras.
        const assets = this.app.assetManager;
        if (sourceArrayName !== targetArrayName || !assets.spriteFits(movedItem.imagePath, targetArrayName, targetProject.plantType)) {
            movedItem.imagePath = assets.assignRandomImage(targetArrayName, targetProject.plantType) || undefined;
        }

        const targetArray = targetProject[targetArrayName];
        movedItem.isComplete = targetArrayName === 'flowers';
        const newIndex = evt.newIndex ?? 0;
        targetArray.splice(newIndex, 0, movedItem);

        await this.app.saveGardenData();

        // --- TARGETED UPDATE ---
        // If reordering within the exact same list, the Kanban DOM is already correct (Sortable moved it).
        // We just need to redraw the plant sprite on the canvas to match the new order.
        // This prevents the scrollbar from jumping!
        if (sourceProjectId === targetProjectId && sourceArrayName === targetArrayName) {
            const wrapper = this.containerEl.querySelector<HTMLElement>(`.garden-plant-wrapper[data-project-id="${targetProjectId}"]`);
            if (wrapper) {
                wrapper.empty();
                await this.renderPlantSprite(wrapper, targetProject);
                return; // Skip the full re-render!
            }
        }

        // If moving between different columns or categories, extents might change. Do a full render.
        this.scheduleRender();
    }

    async handleColumnDrop(evt: SortableEvent) {
        // Counted over the plants alone: the + buttons are not draggable, so they are not counted.
        const oldIdx = evt.oldDraggableIndex;
        const newIdx = evt.newDraggableIndex;
        if (oldIdx === undefined || newIdx === undefined || oldIdx === newIdx) return;

        // Counted over the plants the board shows: with a tag hidden, fewer than the garden holds.
        const shown = this.shownPlants();
        const maxIdx = shown.length - 1;
        if (oldIdx < 0 || newIdx < 0 || oldIdx > maxIdx || newIdx > maxIdx) {
            // Out of step with the board (a sync landed mid-drag): draw it from the data again.
            this.scheduleRender();
            return;
        }

        // newIdx is where the plant ends up, counted after it left its old place,
        // so no correction: shifting it by one made every move to the right land
        // back where it started. It goes beside the shown plant it lands next to,
        // so the hidden ones keep their places among the others.
        // A sync can replace or reorder the data while the dragged DOM stays put.
        // Resolve the dragged plant and its neighbours by id, never an old index.
        const movedProject = this.app.gardenData.find(p => p.id === evt.item.dataset.projectId);
        if (!movedProject) { this.scheduleRender(); return; }
        const order = Array.from(evt.to.querySelectorAll<HTMLElement>('.project-column'))
            .map(el => this.app.gardenData.find(p => p.id === el.dataset.projectId))
            .filter((p): p is ProjectData => !!p);
        const position = order.indexOf(movedProject);
        const next = order[position + 1];
        const previous = order[position - 1];
        if (position < 0 || (!next && !previous)) { this.scheduleRender(); return; }
        const from = this.app.gardenData.indexOf(movedProject);
        if (from === -1) return;
        this.app.gardenData.splice(from, 1);
        const at = next ? this.app.gardenData.indexOf(next) : this.app.gardenData.indexOf(previous) + 1;
        this.app.gardenData.splice(at, 0, movedProject);

        // UPDATE ALL ORDERS: Assign 0, 1, 2, 3... based on current array position
        this.app.gardenData.forEach((proj, idx) => {
            proj.order = idx;
        });

        await this.save();
    }

     async createNewProject(position: 'left' | 'right' = 'right') {
        if (this.app.requirePlantSignIn?.()) return;
        const store = this.app.store;
        new CreateProjectModal(async (seed) => {
            if (store !== this.app.store || this.app.requirePlantSignIn?.()) return;
            if (this.app.focusId) this.app.setFocus();
            const seedImagePath = this.app.assetManager.assignRandomImage('seeds'); 

             const newProject: ProjectData = {
                id: 'proj_' + Date.now(),
                name: seed,
                seed: seed,
                seedImagePath: seedImagePath || undefined,
                standby: false,
                hue: Math.floor(Math.random() * 360),
                order: this.app.gardenData.length,
                plantType: PLANT_TYPES[Math.floor(Math.random() * PLANT_TYPES.length)],
                roots: [],
                stem: [],
                flowers: [],
                minerals: []
            };

            if (position === 'left') {
                this.app.gardenData.unshift(newProject);
            } else {
                this.app.gardenData.push(newProject);
            }
            // Renumber so a plant added on the left stays on the left after reload (data is sorted by order)
            this.app.gardenData.forEach((proj, idx) => { proj.order = idx; });

            await this.save();
        }).open();
    }

    /**
     * The + on a zone opens an empty cell right there at the top of the zone,
     * ready to type into. Enter or clicking away keeps it; Escape, or leaving it
     * empty, drops it. Only planting a seed still goes through a dialog.
     */
    async addNewItem(project: ProjectData, arrayName: 'flowers' | 'minerals' | 'roots' | 'stem') {
        const list = this.shownEl(`.project-column[data-project-id="${project.id}"] .${arrayName}-zone .kanban-list`);
        if (!list) return;
        list.querySelector('.garden-item.is-draft')?.remove();

        const draft = createDiv('garden-item draggable-cell is-editing is-draft');
        draft.dataset.placeholder = ZONE_PLACEHOLDERS[arrayName];
        draft.contentEditable = 'true';
        list.prepend(draft);
        draft.focus();
        draft.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const account = this.app.account;
        const assignees = new Set<string>();
        if (account) editMentions(draft, account, this.live(project), id => assignees.add(id));

        let done = false;
        const finish = async (keep: boolean) => {
            if (done) return;
            done = true;
            const title = readTitle(draft);
            if (!keep || !title.content) {
                draft.remove();
                return;
            }
            // Ask the manager for a random image from the matching vault folder
            const randomImagePath = this.app.assetManager.assignRandomImage(arrayName, project.plantType);
            const newItem: LayerItem = {
                id: 'item_' + Date.now(),
                ...title,
                isComplete: arrayName === 'flowers',
                imagePath: randomImagePath || undefined
            };
            const live = this.live(project);
            if (account && account === this.app.account && assignees.size) newItem.assignees = [...assignees];
            live[arrayName].unshift(newItem);
            const saved = await this.save();
            if (saved && account && account === this.app.account && newItem.assignees) {
                account.assigned(live, newItem, newItem.assignees);
            }
        };

        draft.addEventListener('keydown', (e) => {
            e.stopPropagation();
            if (isComposing(e) || e.defaultPrevented) return;
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void finish(true);
            } else if (e.key === 'Escape') {
                e.preventDefault();
                void finish(false);
            }
        });
        draft.addEventListener('blur', () => { void finish(true); });
        // A tap inside the draft must not start a drag or select a cell.
        for (const type of ['mousedown', 'pointerdown', 'touchstart', 'click', 'dblclick']) {
            draft.addEventListener(type, (e) => e.stopPropagation());
        }
    }
}
