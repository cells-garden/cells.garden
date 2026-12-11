/**
 * The worm's tunnels, and whatever anyone drew on the ground: one canvas pixel
 * per world pixel, as ever, but in small square tiles, each made the first time
 * something is drawn on it. Most of a large garden's ground is never touched,
 * so its trail costs what has been drawn, not the whole ground at once: a phone
 * allows a page only so much canvas, and one canvas as big as a large garden's
 * ground was more than an iPhone allows.
 *
 * The tiles are CPU canvases (willReadFrequently), so they paint with the rest
 * of the ground. A canvas the browser keeps on the GPU is a layer of its own,
 * and a layer inside the zoomed world makes the browser keep the whole world
 * as one more layer, at its full size.
 *
 * Every tile reaches PAD pixels into its neighbours and gets whatever is drawn
 * there too, so where two tiles meet each has the other's edge under its own,
 * and no seam shows when the camera zooms them. The layer, not each tile, is
 * see-through (styles.css), so where they overlap they are still one drawing.
 */

/** A tile's own square, in world pixels. With PAD on every side a tile is 256 pixels a side. */
export const TILE = 254;
export const PAD = 1;

export interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * The tiles a box touches, padding included, as [column, row]: none outside a
 * trail `width` by `height`, which is all of it there is to see.
 */
export function tilesUnder(box: Box, width: number, height: number): [number, number][] {
    const span = (from: number, to: number, size: number): [number, number] => [
        Math.max(0, Math.floor((from - PAD) / TILE)),
        Math.min(Math.ceil(size / TILE) - 1, Math.ceil((to + PAD) / TILE) - 1),
    ];
    const [left, right] = span(box.x, box.x + box.width, width);
    const [top, bottom] = span(box.y, box.y + box.height, height);
    const tiles: [number, number][] = [];
    for (let row = top; row <= bottom; row++) {
        for (let column = left; column <= right; column++) tiles.push([column, row]);
    }
    return tiles;
}

export class Trail {
    readonly layer: HTMLElement;
    private readonly width: number;
    private readonly height: number;
    private tiles = new Map<string, CanvasRenderingContext2D>();

    /** The trail on `layer`, the ground: `width` by `height` world pixels. */
    constructor(layer: HTMLElement, width: number, height: number) {
        this.layer = layer;
        this.width = width;
        this.height = height;
    }

    /**
     * Draw on the trail in its own pixels: `paint` runs once for every tile
     * under `box`, which holds all it draws. Drawing makes the tiles it needs;
     * rubbing out (`grow` false) only touches the ones there are.
     */
    draw(box: Box, paint: (ctx: CanvasRenderingContext2D) => void, grow = true) {
        for (const [column, row] of tilesUnder(box, this.width, this.height)) {
            const ctx = this.tile(column, row, grow);
            if (!ctx) continue;
            ctx.save();
            ctx.translate(PAD - column * TILE, PAD - row * TILE);
            paint(ctx);
            ctx.restore();
        }
    }

    /** Rub it all out, and give back what the tiles held. */
    clear() {
        for (const ctx of this.tiles.values()) ctx.canvas.remove();
        this.tiles.clear();
    }

    /**
     * Take the tiles of the trail in the garden drawn before this one, moved
     * `dy` pixels down; what falls outside this ground goes.
     */
    adopt(old: Trail, dy: number) {
        for (const [key, ctx] of old.tiles) {
            const [column, row] = key.split(',').map(Number);
            const x = column * TILE, y = row * TILE + dy;
            if (dy === 0) {
                // Where it was: the tile itself moves over, as it is.
                if (x >= this.width || y >= this.height) continue;
                this.layer.appendChild(ctx.canvas);
                this.tiles.set(key, ctx);
            } else {
                // Its own square, not the edges it shares, so nothing is drawn twice.
                this.draw({ x, y, width: TILE, height: TILE }, (into) => into.drawImage(ctx.canvas, PAD, PAD, TILE, TILE, x, y, TILE, TILE));
            }
        }
        old.tiles = new Map();
    }

    private tile(column: number, row: number, grow: boolean): CanvasRenderingContext2D | null {
        const key = `${column},${row}`;
        const had = this.tiles.get(key);
        if (had || !grow) return had ?? null;
        const canvas = this.layer.createEl('canvas');
        canvas.width = canvas.height = TILE + 2 * PAD;
        canvas.style.left = `${column * TILE - PAD}px`;
        canvas.style.top = `${row * TILE - PAD}px`;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
            canvas.remove();
            return null;
        }
        this.tiles.set(key, ctx);
        return ctx;
    }
}
