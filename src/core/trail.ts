/**
 * The worm and the drawing tools share tiles allocated on first use. A single
 * full-width canvas for a 48-plant garden previously needed 66 MiB.
 * Every tile repeats one pixel of its neighbours to prevent seams under zoom.
 * The parent layer controls opacity so overlapping edges stay the same shade.
 */

import type {} from './shim';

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
    private readonly tiles = new Map<string, CanvasRenderingContext2D>();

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
        for (const { canvas } of this.tiles.values()) {
            canvas.width = 0;
            canvas.remove();
        }
        this.tiles.clear();
    }

    /** Move the existing tiles when the view changes. Coordinates start at the horizon. */
    adopt(old: Trail) {
        for (const [key, ctx] of old.tiles) {
            const [column, row] = key.split(',').map(Number);
            if (column * TILE >= this.width || row * TILE >= this.height) {
                ctx.canvas.width = 0;
                continue;
            }
            this.layer.appendChild(ctx.canvas);
            this.tiles.set(key, ctx);
        }
        old.tiles.clear();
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
