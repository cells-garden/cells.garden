export type Season = 'spring' | 'summer' | 'fall' | 'winter';

const SEASONS: readonly Season[] = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'fall', 'fall', 'fall', 'winter'];

export function seasonOf(date: Date): Season {
    return SEASONS[date.getMonth()];
}

function dayRoll(date: Date): number {
    let hash = 2166136261;
    for (const char of `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`) {
        hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    }
    hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
    hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
    return ((hash ^ (hash >>> 16)) >>> 0) / 2 ** 32;
}

export function snowsOn(date: Date): boolean {
    if (seasonOf(date) !== 'winter') return false;
    const december = date.getMonth() === 11;
    if (december && date.getDate() === 1) return true;
    return dayRoll(date) < (december ? 0.5 : 0.25);
}

/**
 * Today, in the viewer's own calendar. ?today=2026-10-31 makes it another
 * day, to see the garden as it is then: its snow and its seasonal items.
 * What is done meanwhile is saved as if on that day.
 */
export function today(search = window.location.search): Date {
    const asked = /^(\d{4})-(\d{2})-(\d{2})$/.exec(new URLSearchParams(search).get('today') ?? '');
    if (!asked) return new Date();
    const [year, month, date] = asked.slice(1).map(Number);
    const day = new Date(year, month - 1, date, 12);
    // Not a day of the calendar (2026-02-30): the real today.
    return day.getFullYear() === year && day.getMonth() === month - 1 && day.getDate() === date ? day : new Date();
}

export function snowing(date = today(), search = window.location.search): boolean {
    const asked = new URLSearchParams(search).get('snow');
    if (asked !== null) return asked !== '0';
    return snowsOn(date);
}

/** The snow on top of a surface, and the shaded snow under it where it lies deep. */
const SNOW = [255, 255, 255] as const;
const SNOW_SHADE = [218, 222, 228] as const;

/**
 * The snow that settles on a sprite, as RGBA pixels the size of the sprite, or
 * null where none settles. Snow falls straight down, so it lies on the first
 * drawn pixel of each column: on top of it, leaving the art and its outline as
 * drawn. Art that reaches the sprite's top row carries on into the part above
 * (a stem into the next stem), so none lies there. Where the surface runs flat
 * for two pixels either side it lies two deep.
 */
export function snowCap(width: number, height: number, alpha: ArrayLike<number>, opaque = 32): Uint8ClampedArray | null {
    const top = new Int32Array(width).fill(-1);
    for (let x = 0; x < width; x++) {
        for (let y = 0; y < height; y++) {
            if (alpha[y * width + x] > opaque) { top[x] = y; break; }
        }
    }
    const cap = new Uint8ClampedArray(width * height * 4);
    let any = false;
    const paint = (x: number, y: number, colour: readonly number[]) => {
        const i = (y * width + x) * 4;
        cap[i] = colour[0]; cap[i + 1] = colour[1]; cap[i + 2] = colour[2]; cap[i + 3] = 255;
        any = true;
    };
    for (let x = 0; x < width; x++) {
        const y = top[x];
        if (y <= 0) continue;
        let flat = true;
        for (let dx = -2; dx <= 2 && flat; dx++) flat = top[x + dx] === y;
        if (flat && y >= 2) {
            paint(x, y - 2, SNOW);
            paint(x, y - 1, SNOW_SHADE);
        } else {
            paint(x, y - 1, SNOW);
        }
    }
    return any ? cap : null;
}
