/**
 * Falling snow, drawn flake by flake on the garden's own pixel grid: the canvas
 * holds one pixel per art pixel and the page scales it up, pixelated, like
 * every sprite. Three depths make the snow fall through the scene rather than
 * over it: every flake one art pixel, far ones dimmer and slower, near ones bright.
 * Every flake sways on its own, and a slow wind gusts through all of them.
 */

interface Depth {
    /** Art pixels of sky for each flake at this depth. */
    area: number;
    /** Falling speed in art pixels a second, lowest and highest. */
    speed: [number, number];
    /** How far a flake sways to either side, in art pixels. */
    sway: number;
    /** How much of the wind reaches it. */
    wind: number;
    /** The nearest flakes cross the leaves. The rest can disappear behind them. */
    foreground: boolean;
    alpha: number;
    colour: string;
}

const DEPTHS: readonly Depth[] = [
    { area: 320, speed: [1.5, 2.5], sway: 0.6, wind: 0.3, foreground: false, alpha: 0.65, colour: '#c9d3f0' },
    { area: 750, speed: [2.5, 4], sway: 1, wind: 0.5, foreground: false, alpha: 0.85, colour: '#eef2ff' },
    { area: 1600, speed: [4, 6], sway: 1.4, wind: 0.7, foreground: true, alpha: 1, colour: '#ffffff' },
];

interface Flake {
    depth: Depth;
    x: number;
    y: number;
    speed: number;
    phase: number;
    /** How quickly it sways, in turns a second. */
    rate: number;
}

/** A frame at most this often: snow on a pixel grid moves a pixel at a time, so more would only cost battery. */
const FRAME_MS = 1000 / 30;

/** The wind at a time, in art pixels a second: a slow breeze one way and the other, with gusts on top. */
export function windAt(seconds: number): number {
    return 1.6 * Math.sin(seconds / 9) + 0.8 * Math.sin(seconds / 3.7 + 1.3);
}

/** How many flakes of each depth fill a sky of this many art pixels. */
export function flakeCounts(width: number, height: number, density = 1): number[] {
    return DEPTHS.map(d => Math.round((width * height * density) / d.area));
}

/**
 * The two sides of the plants share one flake budget, pixel grid and clock.
 * The page sizes both canvases alike. Stop when either leaves the page.
 */
export function startSnowfall(back: HTMLCanvasElement, front: HTMLCanvasElement, scale: number, density = 1): () => void {
    const win = front.ownerDocument.defaultView || window;
    const behind = back.getContext('2d');
    const ahead = front.getContext('2d');
    if (!behind || !ahead) return () => {};
    let flakes: Flake[] = [];
    let frame = 0;
    let last = 0;
    let stopped = false;

    const spawn = (depth: Depth, width: number, y: number): Flake => ({
        depth,
        x: Math.random() * width,
        y,
        speed: depth.speed[0] + Math.random() * (depth.speed[1] - depth.speed[0]),
        phase: Math.random() * Math.PI * 2,
        rate: 0.15 + Math.random() * 0.25,
    });

    /** Fit the grid to the canvas's box, keeping the flakes already falling where they still fit. */
    const fit = () => {
        const width = Math.max(1, Math.ceil(front.clientWidth / scale));
        const height = Math.max(1, Math.ceil(front.clientHeight / scale));
        if (width === front.width && height === front.height && flakes.length) return;
        front.width = back.width = width;
        front.height = back.height = height;
        const counts = flakeCounts(width, height, density);
        const kept: Flake[] = [];
        DEPTHS.forEach((depth, i) => {
            const mine = flakes.filter(f => f.depth === depth && f.x < width && f.y < height).slice(0, counts[i]);
            while (mine.length < counts[i]) mine.push(spawn(depth, width, Math.random() * height));
            kept.push(...mine);
        });
        // Far flakes first, so the near ones pass in front of them.
        flakes = kept;
    };

    const draw = (time: number) => {
        const { width, height } = front;
        const seconds = time / 1000;
        const dt = last ? Math.min(0.1, (time - last) / 1000) : 0;
        last = time;
        const wind = windAt(seconds);
        behind.clearRect(0, 0, width, height);
        ahead.clearRect(0, 0, width, height);
        let depth: Depth | undefined;
        for (const f of flakes) {
            const d = f.depth;
            const ctx = d.foreground ? ahead : behind;
            // fit() groups the flakes by depth, so change paint only three times a frame.
            if (d !== depth) {
                ctx.globalAlpha = d.alpha;
                ctx.fillStyle = d.colour;
                depth = d;
            }
            f.y += f.speed * dt;
            f.x += wind * d.wind * dt;
            if (f.y >= height) Object.assign(f, spawn(d, width, -1));
            const sway = Math.sin(seconds * f.rate * Math.PI * 2 + f.phase) * d.sway;
            // Wrap round the sides, so the wind never empties one edge of the sky.
            const x = ((Math.round(f.x + sway) % width) + width) % width;
            const y = Math.round(f.y);
            ctx.fillRect(x, y, 1, 1);
        }
        ahead.globalAlpha = behind.globalAlpha = 1;
    };

    const tick = (time: number) => {
        if (stopped) return;
        if (!front.isConnected || !back.isConnected) { stopped = true; return; }
        frame = win.requestAnimationFrame(tick);
        if (last && time - last < FRAME_MS) return;
        fit();
        draw(time);
    };

    fit();
    frame = win.requestAnimationFrame(tick);
    return () => {
        stopped = true;
        win.cancelAnimationFrame(frame);
    };
}
