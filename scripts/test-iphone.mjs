// A Home Screen window can grow by one status bar before WebKit updates vh.
// Check the pixels as well as the boxes. A clipped viewport can look correct
// in the layout tree while the bottom rows of the screenshot are transparent.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { webkit } from 'playwright';
import { preview } from 'vite';

const width = 461, height = 997, gap = 55;
const shots = process.env.SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = await preview({
    configFile: false, preview: { host: '127.0.0.1', port: 4197 },
});
let browser;
try {
    browser = await webkit.launch();
    const page = await browser.newPage({
        viewport: { width, height: height - gap }, screen: { width, height },
        hasTouch: true, isMobile: true, deviceScaleFactor: 1, colorScheme: 'dark', serviceWorkers: 'block',
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'standalone', { value: true });
        // A second render can begin before two animation frames have passed.
        // Capture the first visible frame, excluding the off-screen stage.
        const measure = () => {
            const world = document.querySelector('.garden-container > .garden-split-container .garden-world');
            if (!world) return requestAnimationFrame(measure);
            window.firstGardenFrame = world.getBoundingClientRect().toJSON();
        };
        requestAnimationFrame(measure);
    });
    await page.goto(server.resolvedUrls.local[0] + '?snow', { waitUntil: 'networkidle' });
    const board = page.locator('.garden-board-toggle');
    assert.equal(await board.getAttribute('aria-expanded'), 'false');
    const scene = page.locator('.garden-world');
    await scene.waitFor();
    await page.waitForFunction(() => window.firstGardenFrame);
    const launch = await scene.boundingBox();
    const first = await page.evaluate(() => window.firstGardenFrame);
    assert.equal(first.y, 0, 'the first visible frame must already fill the Home Screen');
    assert.equal(launch.y, first.y, 'a redraw during launch must not shift the view');
    assert.equal(await page.locator('.garden-canvas-viewport').evaluate(el => el.clientHeight), height);
    await page.setViewportSize({ width, height });
    await page.waitForFunction(h => innerHeight === h, height);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.deepEqual(await scene.boundingBox(), launch, 'expanding the visual viewport must keep the camera still');
    for (const selector of ['html', 'body', '#app', '.garden-canvas-viewport', '.garden-ground-layer']) {
        const bottom = await page.locator(selector).evaluate(el => el.getBoundingClientRect().bottom);
        assert(bottom >= height - 1, selector + ' stopped at ' + bottom);
    }
    const png = await page.screenshot({ path: shots && join(shots, 'iphone-home-screen.png') });
    const rows = await page.evaluate(async ({ image, gap }) => {
        const source = new Image();
        source.src = image;
        await source.decode();
        const canvas = document.createElement('canvas');
        canvas.width = source.width;
        canvas.height = gap;
        const context = canvas.getContext('2d');
        context.drawImage(source, 0, gap - source.height);
        const pixels = context.getImageData(0, 0, canvas.width, gap).data;
        return Array.from({ length: gap }, (_, y) => {
            const colors = new Set();
            for (let x = 0; x < canvas.width; x++) {
                const offset = (y * canvas.width + x) * 4;
                if (pixels[offset + 3] !== 255) return false;
                colors.add(pixels[offset] * 65536 + pixels[offset + 1] * 256 + pixels[offset + 2]);
            }
            return colors.size > 1;
        });
    }, { image: 'data:image/png;base64,' + png.toString('base64'), gap });
    assert(rows.every(Boolean), 'every row through the bottom of the screen must show textured soil');
    const flipped = page.locator('.garden-stem-part[data-flipped]').first();
    assert(await flipped.evaluate(part => part.parentElement.offsetHeight > 0),
        'WebKit needs a measurable filter box to paint the mirrored stems');
    for (const expanded of ['true', 'false']) {
        await board.tap();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await board.getAttribute('aria-expanded'), expanded);
        assert.deepEqual(await scene.boundingBox(), launch);
        if (expanded === 'true') {
            const column = await page.locator('.project-column').boundingBox();
            assert(Math.abs(column.x + column.width / 2 - width / 2) <= 1,
                'the first reveal must centre a single column without clipping its text');
            const seed = await page.locator('.seed-cell').boundingBox();
            const add = await page.locator('.add-column-btn').first().boundingBox();
            assert(Math.abs(add.y - seed.y) <= 1, 'the add button must line up with the seed when the board opens');
        }
    }
    await checkMovingPin(page);
    assert.deepEqual(errors, []);
    console.log('WebKit Home Screen passed. The bottom rows show soil, the camera stays still and pin drags leave no shadow trail.');
} finally {
    await browser?.close();
    await server.close();
}

async function checkMovingPin(page) {
    // The tutorial gives one random mineral a glint. It can sit directly
    // behind the translucent note, so hold its brightness while comparing.
    await page.locator('.has-frost-glint').evaluateAll(parts => {
        for (const part of parts) for (const animation of part.getAnimations()) animation.pause();
    });
    // Sample the soil beside the same tutorial note before and after each drag.
    // Both the moving worm and its independently painted tunnels can show
    // through the paper. Keep the note and its surroundings pixel-exact.
    const soil = clip => page.screenshot({
        clip, style: '.garden-worm-layer, .garden-worm-trail-layer { visibility: hidden }',
    });
    const beside = { x: 65, y: 708, width: 25, height: 140 };
    const under = { x: 90, y: 708, width: 240, height: 225 };
    const plainEdge = await soil(beside);
    const plainSoil = await soil(under);
    const stem = await page.locator('.garden-stem-part[data-item-id$="_stem_2"]').boundingBox();
    await page.touchscreen.tap(Math.floor(stem.x + stem.width / 2), Math.floor(stem.y + stem.height / 2));
    await page.locator('.garden-peek-pin').tap();
    const note = page.locator('.garden-pin');
    const title = note.locator('button.garden-pin-title');
    await title.waitFor();
    await page.evaluate(() => document.fonts.ready);
    const drag = async (x, y) => {
        const grip = await note.locator('.garden-pin-remove').boundingBox();
        const origin = await note.boundingBox();
        await page.mouse.move(grip.x + 12, grip.y + 13);
        await page.mouse.down();
        await page.mouse.move(grip.x + 12 + x - origin.x, grip.y + 13 + y - origin.y, { steps: 8 });
        await page.mouse.up();
        await page.mouse.move(450, 930);
        assert.equal(await page.locator('.garden-pin').count(), 1);
    };
    await drag(90, 671);
    assert(plainEdge.equals(await soil(beside)), 'the moving frame must not paint an extra shadow onto the soil');
    const opened = await soil(under);
    assert(!plainSoil.equals(opened));
    const head = await note.locator('.garden-pin-head').boundingBox();
    const edge = { x: head.x + 70, y: head.y + head.height - 5, width: 100, height: 1 };
    const rim = await soil(edge);
    if (shots) await page.screenshot({ path: join(shots, 'iphone-pinned-note.png') });
    for (let turn = 0; turn < 3; turn++) {
        await drag(25 + turn * 20, 282);
        assert(plainSoil.equals(await soil(under)), 'a previous pin position must show only the original soil');
        await drag(90, 671);
        await title.tap();
        assert.equal(await title.getAttribute('aria-expanded'), 'false');
        assert(rim.equals(await soil(edge)), 'folding must preserve the dark edge below the title');
        await title.tap();
        assert(opened.equals(await soil(under)), 'returning the note must not darken it');
        assert(plainEdge.equals(await soil(beside)), 'the paper must not darken its surroundings');
    }
}
