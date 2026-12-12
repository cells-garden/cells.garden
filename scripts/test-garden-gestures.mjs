// Real multi-contact events in disposable, local-only gardens.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const near = (a, b, label) => assert.ok(Math.abs(a - b) < 2, label + ' expected ' + b + ', got ' + a);
const phone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const tablet = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

// Never invoke a real recognizer or request microphone access. Control the
// final result and end separately, as either can arrive after finger release.
function mockSpeech(prefixed) {
    const speech = window.speech = { calls: [] };
    class Recognition {
        start() {
            speech.active = this;
            speech.calls.push('start');
            this.onstart?.();
        }
        stop() { speech.calls.push('stop'); }
        abort() { speech.calls.push('abort'); }
        result(transcript, isFinal) {
            const result = Object.assign([{ transcript }], { isFinal });
            this.onresult?.({ resultIndex: 0, results: [result] });
        }
    }
    Object.defineProperties(window, {
        SpeechRecognition: { configurable: true, value: prefixed ? undefined : Recognition },
        webkitSpeechRecognition: { configurable: true, value: prefixed ? Recognition : undefined },
    });
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => {
        speech.calls.push('unexpected microphone access');
        throw new Error('Tests never use a microphone');
    };
}

async function checkPip(page, { start, move, end, cancel, sky, frame }, prefixed) {
    const pip = page.locator('.garden-pet-crow');
    const composer = page.locator('.pip-composer');
    const field = composer.getByLabel('Message Pip', { exact: true });
    const send = composer.getByRole('button', { name: 'Send', exact: true });
    const log = composer.locator('.pip-chat-log');
    const tasks = log.filter({ hasText: /#1 Water the rose/ });
    const flowers = log.filter({ hasText: /#1 Painting/ });
    const status = composer.locator('.pip-status');
    const open = async () => {
        await field.waitFor();
        assert.equal(await composer.count(), 1);
        assert.equal(await page.locator('.modal-container, .pip-journal, .garden-context-menu').count(), 0);
    };
    const closed = async () => {
        await composer.waitFor({ state: 'hidden' });
        assert.equal(await page.locator('.modal-container, .pip-journal, .garden-context-menu').count(), 0);
    };
    const escape = async () => {
        await page.keyboard.press('Escape');
        await closed();
    };
    const point = async () => {
        const box = await pip.boundingBox();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 0 };
    };
    const calls = () => page.evaluate(() => window.speech.calls);
    const hold = async () => {
        const origin = await point();
        await start([origin]);
        await status.filter({ hasText: /Listening/i }).waitFor();
        return origin;
    };
    await pip.waitFor();
    await pip.tap();
    await page.waitForTimeout(460);
    await closed();
    const tap = await point();
    for (let i = 0; i < 2; i++) {
        await start([tap]);
        await end();
    }
    await open();
    const belowPip = async () => {
        await frame();
        await frame();
        const crow = await pip.boundingBox();
        const input = await field.boundingBox();
        assert.ok(input.y >= crow.y + crow.height, 'Input sits below Pip');
        assert.ok(input.y + input.height <= await page.evaluate(() => window.visualViewport.height), 'Input stays above the keyboard');
    };
    await belowPip();
    await page.evaluate(() => Object.defineProperty(window.visualViewport, 'height', { value: 310, configurable: true }));
    await belowPip();
    await page.evaluate(() => { delete window.visualViewport.height; });
    await field.fill('list flowers');
    await send.tap();
    await flowers.waitFor();
    // On a phone the reply can cover the middle of the sky.
    const box = await composer.boundingBox();
    const { width } = page.viewportSize();
    const side = box.x + box.width / 2 > width / 2 ? 20 : width - 20;
    await page.touchscreen.tap(side, (await sky()).y);
    await closed();
    await pip.dblclick();
    await open();
    await escape();
    for (const key of ['Enter', 'Space']) {
        await pip.press(key);
        await open();
        await escape();
    }
    assert.deepEqual(await calls(), [], 'quick gestures never start voice input');

    await hold();
    // Pip replaces the previous reply. Count actual writes to detect a
    // duplicate submission even when both replies would contain the same text.
    await log.evaluate(el => {
        window.speech.replies = [];
        new MutationObserver(records => {
            for (const record of records) {
                for (const node of record.addedNodes) window.speech.replies.push(node.textContent);
            }
        }).observe(el, { childList: true });
    });
    await page.evaluate(() => window.speech.active.result('list', false));
    if (!prefixed) await page.evaluate(() => window.speech.active.result('list tasks', true));
    assert.equal(await tasks.count(), 0, 'no submission before release');
    await end();
    await status.filter({ hasText: /Finishing/i }).waitFor();
    assert.deepEqual(await calls(), ['start', 'stop']);
    await page.evaluate(late => {
        const active = window.speech.active;
        if (late) active.result('list tasks', true);
        active.onend();
        active.onend?.();
    }, prefixed);
    await open();
    await tasks.waitFor();
    await frame();
    assert.deepEqual(await page.evaluate(() => window.speech.replies), [await log.textContent()]);
    assert.equal(await field.inputValue(), '');
    await escape();

    const origin = await point();
    await start([origin]);
    await move([{ ...origin, y: origin.y + 28 }]);
    await status.filter({ hasText: /Listening/i }).waitFor();
    await page.evaluate(() => window.speech.active.result('list tasks', true));
    await move([{ ...origin, y: origin.y - 78 }]);
    await move([{ ...origin, x: side, y: origin.y + 52 }]);
    assert.deepEqual(await calls(), ['start', 'stop', 'start']);
    assert.equal(await tasks.count(), 0);
    await end();
    await page.evaluate(() => window.speech.active.onend?.());
    await tasks.waitFor();
    assert.deepEqual(await calls(), ['start', 'stop', 'start', 'stop']);
    await escape();

    await hold();
    await cancel();
    await page.evaluate(() => window.speech.active.onend?.());
    assert.deepEqual(await calls(), ['start', 'stop', 'start', 'stop', 'start', 'abort']);
    await closed();
    if (prefixed) {
        await page.evaluate(() => {
            Object.defineProperties(window, {
                SpeechRecognition: { value: undefined },
                webkitSpeechRecognition: { value: undefined },
            });
        });
        await start([await point()]);
        await field.waitFor();
        assert.equal(await status.innerText(), '');
        await end();
    } else {
        await hold();
        await page.evaluate(() => {
            const active = window.speech.active;
            active.onerror({ error: 'not-allowed' });
            active.onend?.();
        });
        await end();
        await status.filter({ hasText: /microphone access/i }).waitFor();
    }
    await open();
    assert.equal(await tasks.count(), 0);
    await field.fill('list flowers');
    await field.press('Enter');
    await flowers.waitFor();
    await escape();
}

async function check(browser, base, userAgent, width, height) {
    const page = await browser.newPage({
        viewport: { width, height }, userAgent, hasTouch: true, isMobile: true, serviceWorkers: 'block',
        reducedMotion: 'reduce', // Keep Pip perched while testing gestures and the camera separately.
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(8000);
    await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.pathname.startsWith('/api/')) {
            errors.push('Unexpected online request');
            return route.abort();
        }
        return url.origin === base.origin ? route.continue() : route.abort();
    });
    await page.addInitScript(mockSpeech, userAgent === tablet);
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
    });
    await page.goto(new URL('/garden/local', base).href);
    await page.waitForFunction(() => window.garden?.view);
    await page.evaluate(async () => {
        const app = window.garden;
        if (app.account || app.askPip) throw new Error('Tests require an anonymous, local garden');
        await app.replaceGarden({
            ...app.toGarden(),
            projects: [{
                id: 'one', name: 'Spring', seed: 'Spring', standby: false, hue: 0, order: 0, plantType: 'plant_1',
                minerals: [{ id: 'rose', content: 'Water the rose', isComplete: false }],
                flowers: [{ id: 'bell', content: 'Painting', isComplete: true }], roots: [],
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
    const sky = async () => {
        const box = await viewport.boundingBox();
        return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height * 0.3) };
    };
    const pair = ({ x, y }, radius = 52) => [{ x: x - radius, y, id: 0 }, { x: x + radius, y, id: 1 }];
    const fit = async () => {
        await start(pair(await sky()));
        await end();
        const box = await viewport.boundingBox();
        const view = await camera();
        near(view.x + view.width / 2, box.x + box.width / 2, 'horizontal center');
        near(view.y + view.height / 2, box.y + box.height / 2, 'vertical center');
        near(Math.max(view.width / box.width, view.height / box.height) * 100, 90, 'fit');
    };

    if (userAgent === phone) await fit();
    const perched = await camera();
    await checkPip(page, { start, move, end, cancel, sky, frame }, userAgent === tablet);
    assert.deepEqual(await camera(), perched, 'Pip interactions do not move the garden');
    assert.equal(await snapshot(), original, 'local read commands do not change the garden');

    if (userAgent === phone) {
        await page.locator('.garden-worm-hitbox').waitFor();
        const worm = await page.locator('.garden-worm-hitbox').boundingBox();
        const account = page.locator('.auth-pill, .garden-files-button').first();
        const frameBounds = await account.boundingBox();
        await page.touchscreen.tap(worm.x + worm.width / 2, worm.y + worm.height / 2);
        const toolbar = page.locator('.drawing-toolbar');
        await toolbar.waitFor();
        assert.equal(await account.isVisible(), false);
        const toolsBounds = await toolbar.boundingBox();
        for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(toolsBounds[key] - frameBounds[key]) <= 1);
        assert.equal(await toolbar.locator('button').count(), 4);
        const tool = name => toolbar.getByRole('button', { name }).tap();
        // The worm paints tunnels on the same tiles as the pen.
        await page.evaluate(() => clearInterval(window.garden.view.wormInterval));
        await tool('Clear canvas');
        const soil = await page.locator('.garden-worm-trail-layer').boundingBox();
        const box = await viewport.boundingBox();
        const y = Math.round((soil.y + Math.min(soil.y + soil.height, box.y + box.height)) / 2);
        const ink = () => page.locator('.garden-worm-trail-layer canvas').evaluateAll(tiles =>
            tiles.reduce((n, c) => n + c.getContext('2d').getImageData(0, 0, c.width, c.height).data.filter(v => v).length, 0));
        await start(pair({ x: 180, y }));
        await move(pair({ x: 198, y }, 80));
        await cancel();
        await page.waitForTimeout(400); // Let the zoom settle before measuring the next stroke.
        assert.equal(await ink(), 0, 'a pinch leaves no dot or line');
        const before = await camera();
        await start([{ x: 120, y, id: 0 }]);
        await move([{ x: 210, y, id: 0 }]);
        await end();
        assert.ok(await ink() > 100, 'single finger can draw again');
        assert.deepEqual(await camera(), before, 'drawing does not move the garden');
        await tool('Exit drawing mode');
    }

    if (userAgent === phone) {
        const toggle = page.locator('.garden-board-toggle');
        assert.equal(await toggle.getAttribute('aria-label'), 'Show the board');
        await frame();
        const closed = await camera();
        await toggle.tap();
        await frame();
        assert.deepEqual(await camera(), closed, 'opening the board leaves the camera in place');
    }
    assert.equal(await page.locator('.garden-pan-toggle, .garden-pan-layer').count(), 0);
    {
        await fit();
        const origin = await sky();
        const before = await camera();
        await start(pair(origin, 36));
        await move(pair(origin, 90));
        const enlarged = await camera();
        assert.ok(enlarged.width > before.width, 'pinch zooms only the garden');
        const shifted = { x: origin.x + 16, y: origin.y - 12 };
        await move(pair(shifted, 108));
        const zoomed = await camera();
        assert.ok(zoomed.width >= enlarged.width, 'pinch continues zooming');
        await end();
        await frame();
        assert.deepEqual(await page.evaluate(() => [scrollX, scrollY, visualViewport.scale]), [0, 0, 1]);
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
        {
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
        near((await camera()).x, initial.x + 16, 'one finger pans again');
        await end();
        await fit();
    }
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
    assert.equal(await page.evaluate(() => visualViewport.scale), 1, 'a board pinch leaves the page at native scale');
    assert.equal(await snapshot(), original);
    const boardToggle = page.locator('.garden-board-toggle');
    const grip = page.locator('.garden-resizer');
    const divider = await grip.boundingBox();
    const handle = { x: divider.x + divider.width / 2, y: divider.y + divider.height / 2, id: 0 };
    const edge = { ...handle, y: height - 24 };
    await start([handle]);
    await move([edge]);
    await cancel();
    await frame();
    near((await grip.boundingBox()).y, divider.y, 'cancel restores the divider');
    await start([handle]);
    await move([edge]);
    await end();
    await page.locator('.garden-bottom-half').waitFor({ state: 'hidden' });
    assert.equal(await boardToggle.getAttribute('aria-label'), 'Show the board');
    await boardToggle.tap();
    await grip.waitFor();
    near((await grip.boundingBox()).y, divider.y, 'reopening restores the divider');
    await boardToggle.tap();
    await page.locator('.garden-bottom-half').waitFor({ state: 'hidden' });
    await frame();
    await fit();
    const point = await page.evaluate(() => {
        for (const part of document.querySelectorAll('.garden-part[data-item-id="bell"]')) {
            const box = part.getBoundingClientRect();
            for (let y = Math.ceil(box.top); y < box.bottom; y++) {
                for (let x = Math.ceil(box.left); x < box.right; x++) {
                    if (window.garden.view.partAt(x, y, document.elementFromPoint(x, y)) === part) return { x, y };
                }
            }
        }
    });
    assert.ok(point);
    await page.touchscreen.tap(point.x, point.y);
    await page.locator('.garden-peek-chip.is-visible').waitFor();
    assert.equal(await boardToggle.getAttribute('aria-label'), 'Show the board');
    await page.locator('.garden-peek-pin').tap();
    await page.locator('.garden-pin-jump').tap();
    await frame();
    assert.equal(await boardToggle.getAttribute('aria-label'), 'Show the board');
    assert.equal(await page.locator('.garden-bottom-half').isVisible(), false);
    await boardToggle.tap();
    await page.locator('.garden-bottom-half').waitFor();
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
