// Real multi-contact events in disposable, local-only gardens.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const near = (a, b, label) => assert.ok(Math.abs(a - b) < 2, label + ' expected ' + b + ', got ' + a);
const phone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const tablet = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

async function check(browser, base, userAgent, width, height) {
    const page = await browser.newPage({ viewport: { width, height }, userAgent, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(8000);
    await page.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
    });
    await page.goto(new URL('/garden/local', base).href);
    await page.waitForFunction(() => window.garden?.view);
    await page.evaluate(async () => {
        const app = window.garden;
        if (app.account) throw new Error('Tests require an anonymous garden');
        await app.replaceGarden({
            ...app.toGarden(),
            projects: [{
                id: 'one', name: 'Spring', seed: 'Spring', standby: false, hue: 0, order: 0, plantType: 'plant_1',
                minerals: [], flowers: [{ id: 'bell', content: 'Painting', isComplete: true }], roots: [],
                stem: Array.from({ length: 5 }, (_, i) => ({ id: 'leaf-' + i, content: 'Sketch ' + i, isComplete: false })),
            }],
        });
    });
    await page.waitForFunction(() => document.querySelector('.garden-plant-wrapper[data-project-id="one"]') &&
        !document.querySelector('.garden-render-stage'));
    const viewport = page.locator('.garden-canvas-viewport');
    const world = page.locator('.garden-world');
    const camera = () => world.boundingBox();
    const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await frame();
    const snapshot = () => page.evaluate(() => JSON.stringify(window.garden.toGarden().projects));
    const original = await snapshot();
    const session = await page.context().newCDPSession(page);
    const touch = (type, touchPoints = []) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    const start = fingers => touch('touchStart', fingers);
    const move = fingers => touch('touchMove', fingers);
    const end = () => touch('touchEnd');
    const cancel = () => touch('touchCancel');
    const center = async () => {
        const box = await viewport.boundingBox();
        return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
    };
    const pair = ({ x, y }, radius = 52) => [{ x: x - radius, y, id: 0 }, { x: x + radius, y, id: 1 }];
    const fit = async () => {
        await start(pair(await center()));
        await end();
        const box = await viewport.boundingBox();
        const view = await camera();
        near(view.x + view.width / 2, box.x + box.width / 2, 'horizontal center');
        near(view.y + view.height / 2, box.y + box.height / 2, 'vertical center');
        near(Math.max(view.width / box.width, view.height / box.height) * 100, 90, 'fit');
    };

    if (userAgent === phone) {
        await page.locator('.garden-worm-hitbox').waitFor();
        const worm = await page.locator('.garden-worm-hitbox').boundingBox();
        await page.touchscreen.tap(worm.x + worm.width / 2, worm.y + worm.height / 2);
        const toolbar = page.locator('.drawing-toolbar');
        const tool = name => toolbar.getByRole('button', { name }).tap();
        await tool('Clear canvas');
        const soil = await page.locator('.garden-worm-trail-layer').boundingBox();
        const box = await viewport.boundingBox();
        const y = Math.round((soil.y + Math.min(soil.y + soil.height, box.y + box.height)) / 2);
        const ink = () => page.locator('.garden-worm-trail-layer canvas').evaluateAll(tiles =>
            tiles.reduce((n, c) => n + c.getContext('2d').getImageData(0, 0, c.width, c.height).data.filter(v => v).length, 0));
        await start(pair({ x: 180, y }));
        await move(pair({ x: 198, y }, 80));
        await cancel();
        assert.equal(await ink(), 0, 'a pinch leaves no dot or line');
        const before = await camera();
        await start([{ x: 120, y, id: 0 }]);
        await move([{ x: 210, y, id: 0 }]);
        await end();
        assert.ok(await ink() > 100, 'single finger can draw again');
        assert.deepEqual(await camera(), before, 'drawing does not move the garden');
        await tool('Exit drawing mode');
    }

    for (const panView of [false, true]) {
        if (panView) {
            await page.locator('.garden-pan-toggle').tap();
            await page.locator('.garden-pan-layer .garden-world').waitFor();
            await frame();
        }
        await fit();
        const origin = await center();
        const before = await camera();
        await start(pair(origin, 36));
        await move(pair(origin, 90));
        const enlarged = await camera();
        near(enlarged.width, before.width * 2.5, 'pinch scale');
        const shifted = { x: origin.x + 30, y: origin.y - 20 };
        await move(pair(shifted, 90));
        const panned = await camera();
        near(panned.x, enlarged.x + 30, 'two-finger pan x');
        near(panned.y, enlarged.y - 20, 'two-finger pan y');
        await move(pair(shifted, 108));
        const zoomed = await camera();
        near(zoomed.x, shifted.x - (origin.x - before.x) * 3, 'pinch anchor x');
        near(zoomed.y, shifted.y - (origin.y - before.y) * 3, 'pinch anchor y');
        await end();
        await frame();
        near((await camera()).width, zoomed.width, 'pinch release');

        await start(pair(origin));
        await move(pair(origin, 70));
        await move(pair(origin));
        await end();
        near((await camera()).width, zoomed.width, 'returning to the start is not a tap');
        await start(pair(origin));
        await cancel();
        near((await camera()).width, zoomed.width, 'cancellation cannot fit the garden');
        await start([...pair(origin), { x: origin.x, y: origin.y + 55, id: 2 }]);
        await end();
        near((await camera()).width, zoomed.width, 'a third finger cancels the tap');
        if (!panView) {
            const board = await page.locator('.kanban-scroll-container').boundingBox();
            await start([...pair(origin), { x: board.x + 12, y: board.y + 60, id: 2 }]);
            await end();
            assert.equal(await page.evaluate(() => {
                const view = window.garden.view;
                return view.isPinching || view.isTouchPanning || !!view.touchStroke;
            }), false, 'a third contact outside the canvas cannot leave a gesture running');
        }
        await start(pair(origin));
        await page.waitForTimeout(480);
        await end();
        near((await camera()).width, zoomed.width, 'a hold is not a tap');
        assert.equal(await page.locator('.garden-context-menu, .garden-peek-chip.is-visible, .is-panning').count(), 0);
        const initial = await camera();
        await start([{ ...origin, id: 0 }]);
        await move([{ ...shifted, id: 0 }]);
        await frame();
        near((await camera()).x, initial.x + 30, 'one finger pans again');
        await end();
        await fit();
    }
    await page.locator('.garden-pan-exit').tap();
    await frame();
    const list = page.locator('.stem-zone .garden-item');
    await list.nth(1).evaluate(el => el.scrollIntoView({ block: 'center', inline: 'center' }));
    await frame();
    const at = async (index, id) => {
        const box = await list.nth(index).boundingBox();
        return { x: box.x + box.width * (id ? 0.7 : 0.3), y: box.y + box.height / 2, id };
    };
    const selected = () => page.locator('.garden-item.is-selected').evaluateAll(cells => cells.map(c => c.dataset.id));
    const range = [await at(0, 0), await at(2, 1)];
    const toggle = [await at(1, 0), await at(1, 1)];
    const expectSelection = async (...indices) => {
        await frame();
        assert.deepEqual(await selected(), indices.map(i => 'leaf-' + i));
        assert.equal(await page.locator('.garden-context-menu, .is-editing, .is-draft, .sortable-chosen, .sortable-ghost').count(), 0);
    };
    await start(range);
    await end();
    await expectSelection(0, 1, 2);
    await start(toggle);
    await end();
    await expectSelection(0, 2);
    await start(toggle);
    await end();
    await expectSelection(0, 1, 2);
    await start(toggle);
    await cancel();
    await expectSelection(0, 1, 2);
    await start([...toggle, await at(2, 2)]);
    await end();
    await expectSelection(0, 1, 2);
    await start(toggle);
    await page.waitForTimeout(480);
    await end();
    await expectSelection(0, 1, 2);
    await start(toggle);
    await page.waitForTimeout(290);
    await move(toggle.map(p => ({ ...p, y: p.y + 48 })));
    await frame();
    assert.equal(await page.locator('.sortable-ghost, .sortable-fallback').count(), 0, 'two fingers cannot pick up a cell');
    await end();
    await expectSelection(0, 1, 2);
    await start(toggle);
    await move(toggle.map(p => ({ ...p, x: p.x + 25 })));
    await end();
    await expectSelection(0, 1, 2);
    await page.keyboard.press('Escape');
    await expectSelection();
    const flower = page.locator('.flowers-zone .garden-item');
    await flower.scrollIntoViewIfNeeded();
    const otherZone = await flower.boundingBox();
    await start([await at(0, 0), { x: otherZone.x + otherZone.width / 2, y: otherZone.y + otherZone.height / 2, id: 1 }]);
    await end();
    await expectSelection();
    await list.nth(1).tap();
    await expectSelection(1);
    await list.nth(1).tap();
    await page.locator('.garden-item[data-id="leaf-1"].is-editing').waitFor();
    await start([await at(0, 0), await at(2, 1)]);
    await end();
    assert.deepEqual(await selected(), []);
    assert.equal(await page.locator('.garden-item.is-editing').count(), 1);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await frame();
    const pinch = [await at(0, 0), await at(2, 1)];
    await start(pinch);
    await move(pinch.map(p => ({ ...p, x: p.x + (p.id ? 20 : -20) })));
    await end();
    await expectSelection();
    assert.equal(await snapshot(), original);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(width + 'px garden taps, cancellation, pan, pinch and board selection passed.');
}

const server = await createServer({ server: { host: '127.0.0.1', port: 5196, strictPort: true, hmr: false } });
let browser;
try {
    await server.listen();
    browser = await chromium.launch();
    const base = new URL(server.resolvedUrls.local[0]);
    await check(browser, base, phone, 390, 844);
    await check(browser, base, tablet, 820, 1180);
} finally {
    await browser?.close();
    await server.close();
}
