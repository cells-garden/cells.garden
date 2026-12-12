import type { GardenApp } from './app';
import type { Spread } from './logbook-data';
import { FIXED_STACK_STEP, PIXEL_SCALE } from './model';
import pagesUrl from '../assets/reflections/pages.png';
import ribbonUrl from '../assets/reflections/ribbon.png';

const font = '"Pixelify Sans Variable", system-ui';
const step = FIXED_STACK_STEP / PIXEL_SCALE;
const textWidth = 436;
const noteRows = [210, 285, 365, 445];

async function image(src: string) {
    const img = new Image();
    img.src = src;
    await img.decode();
    return img;
}

function canvas(width: number, height: number) {
    const el = createEl('canvas');
    el.width = width;
    el.height = height;
    const ctx = el.getContext('2d');
    if (!ctx) throw new Error('No texture surface');
    ctx.imageSmoothingEnabled = false;
    return ctx;
}

function ellipsis(ctx: CanvasRenderingContext2D, text: string) {
    const chars = Array.from(text);
    while (chars.length && ctx.measureText(chars.join('') + '…').width > textWidth) chars.pop();
    return chars.join('').trimEnd() + '…';
}

/** Preserve paragraph breaks. Split a word only if it cannot fit on an
 * empty line. One extra line tells the last printed row to show an ellipsis. */
function wrap(ctx: CanvasRenderingContext2D, text: string) {
    const lines: string[] = [];
    for (const paragraph of text.split('\n')) {
        let line = '';
        for (const word of paragraph.trim().split(/\s+/)) {
            const next = line ? line + ' ' + word : word;
            if (ctx.measureText(next).width <= textWidth) {
                line = next;
                continue;
            }
            if (line) lines.push(line);
            line = '';
            for (const char of word) {
                if (line && ctx.measureText(line + char).width > textWidth) {
                    lines.push(line);
                    line = '';
                }
                line += char;
            }
            if (lines.length > noteRows.length) return lines;
        }
        lines.push(line);
        if (lines.length > noteRows.length) break;
    }
    return lines;
}

function print(ctx: CanvasRenderingContext2D, page: Spread, number: number) {
    // At 10× the native rules start at 90, 170, 240, 320, 400 and 480.
    // The final row ends at 560, just above the page edges.
    ctx.fillStyle = '#081412';
    ctx.textBaseline = 'middle';
    ctx.font = '500 23px ' + font;
    const date = new Date(page.date + 'T12:00:00').toLocaleDateString('en-GB', {
        day: '2-digit', month: 'short', year: 'numeric',
    });
    ctx.fillText(date.toUpperCase(), 129, 55);
    const title = page.cutting.title.slice(0, 100).trim().replace(/\s+/g, ' ');
    for (const size of [45, 42, 39, 36]) {
        ctx.font = '600 ' + size + 'px ' + font;
        if (ctx.measureText(title).width <= textWidth) break;
    }
    ctx.fillText(ctx.measureText(title).width <= textWidth ? title : ellipsis(ctx, title), 129, 135);

    let lines: string[] = [];
    for (const size of [34, 32, 30]) {
        ctx.font = '400 ' + size + 'px ' + font;
        lines = wrap(ctx, page.note.slice(0, 500));
        if (lines.length <= noteRows.length) break;
    }
    noteRows.forEach((y, i) => {
        if (lines[i] === undefined) return;
        const more = i === noteRows.length - 1 && (lines.length > noteRows.length || page.note.length > 500);
        ctx.fillText(more ? ellipsis(ctx, lines[i]) : lines[i], 129, y);
    });
    ctx.textAlign = 'right';
    ctx.font = '500 25px ' + font;
    ctx.fillText(String(number).padStart(2, '0'), 565, 525);
}

function specimens(ctx: CanvasRenderingContext2D, parts: (HTMLImageElement | null)[]) {
    // Stack once at native resolution, bottom first. The same cutting serves
    // as the small left-page mark and the full specimen on the right.
    const width = Math.max(0, ...parts.map(img => img?.naturalWidth ?? 0));
    const height = Math.max(0, ...parts.map((img, i) => img ? i * step + img.naturalHeight : 0));
    if (!width || !height) return;
    const stack = canvas(width, height);
    parts.forEach((img, i) => {
        if (!img) return;
        stack.setTransform(i % 2 ? -1 : 1, 0, 0, 1, i % 2 ? width : 0, 0);
        stack.drawImage(img, Math.floor((width - img.naturalWidth) / 2), height - i * step - img.naturalHeight);
    });

    // Sprites have different transparent margins. Measure only visible ink.
    const pixels = stack.getImageData(0, 0, width, height).data;
    const right = new Array<number>(height).fill(0);
    let left = width, top = height, bottom = 0;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (!pixels[(y * width + x) * 4 + 3]) continue;
            left = Math.min(left, x);
            top = Math.min(top, y);
            bottom = y + 1;
            right[y] = x + 1;
        }
    }
    if (bottom <= top) return;
    const w = Math.max(...right) - left, h = bottom - top;
    const mark = Math.min(58 / w, 52 / h);
    ctx.drawImage(stack.canvas, left, top, w, h, 129, Math.round(525 - h * mark / 2), Math.round(w * mark), Math.round(h * mark));

    // Use whole pixels. A low branch can use the space beneath the ribbon
    // (1060..1132 × 0..180), while a wide bloom must clear its left edge.
    for (let scale = Math.floor(Math.min(460 / w, 486 / h)); scale >= 1; scale--) {
        const x = Math.round(930 - w * scale / 2);
        const y = Math.round(285 - h * scale / 2);
        for (let dy = 0; dy <= 40 && y + dy + h * scale <= 528; dy++) {
            const rows = Math.max(0, Math.ceil((196 - y - dy) / scale));
            const extent = Math.max(left, ...right.slice(top, top + rows)) - left;
            const start = Math.min(x, 1044 - extent * scale);
            if (start < 700 || x - start > 36) continue;
            ctx.drawImage(stack.canvas, left, top, w, h, start, y + dy, w * scale, h * scale);
            return;
        }
    }
}

/** A private in-memory texture. The reader supplies the one-based page number
 * and keeps the complete text accessible in the DOM. */
export async function surface(garden: GardenApp, page: Spread, number: number) {
    const [paper, ribbon, parts] = await Promise.all([
        image(pagesUrl), image(ribbonUrl),
        Promise.all(page.cutting.sprites.map(path => {
            const src = garden.assetManager.getImageUrlSync(path);
            return src ? image(src) : Promise.resolve(null);
        })),
        document.fonts.load('400 34px ' + font),
        document.fonts.load('500 23px ' + font),
        document.fonts.load('600 45px ' + font),
    ]);
    const ctx = canvas(1260, 670);
    ctx.drawImage(paper, 0, 0, 1260, 670);
    ctx.drawImage(ribbon, 1060, 0, 72, 180);
    print(ctx, page, number);
    specimens(ctx, parts);
    return ctx.canvas;
}
