// Exercise the local collection with native touch events and controlled rotation signals.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { createServer } from 'vite';

const core = '/@fs/' + fileURLToPath(new URL('../src/core/', import.meta.url)).replaceAll('\\', '/');
const phone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const shots = process.env.SCREENSHOTS;
const useWebKit = process.env.TEST_WEBKIT === '1';
if (shots) mkdirSync(shots, { recursive: true });

const pages = [
    { name: 'Picture book', date: '2026-10-25', note: 'Pip the crow has red boots.', flower: 'Our picture book' },
    { name: 'Winter garden', date: '2026-03-10', note: 'The first flower opened.', flower: 'First snowdrop' },
    { name: 'Orchard', date: '2025-09-11', note: 'We shared the last apple.', flower: 'Apple harvest' },
    { name: 'Birdsong', date: '2025-04-04', note: 'I heard the blackbird at dawn.', flower: 'Dawn chorus' },
];

async function seed(page, count = 2) {
    await page.waitForFunction(() => window.garden?.view);
    await page.evaluate(async ({ core, records }) => {
        const app = window.garden;
        if (app.account) throw new Error('Tests require an anonymous garden');
        const { pressing } = await import(core + 'logbook-data.ts');
        const { writePrivate } = await import(core + 'private-garden.ts');
        const projects = records.map(({ name: seed, flower }, order) => ({
            id: 'plant-' + order, name: seed, seed, order, plantType: 'plant_' + (order + 1), standby: false, hue: 0,
            roots: [], stem: [], minerals: [{ id: 'task-' + order, content: 'Draw a bird', isComplete: false }],
            flowers: [{ id: 'flower-' + order, content: flower, isComplete: true }],
        }));
        await app.replaceGarden({ ...app.toGarden(), projects });
        const entries = app.gardenData.map((project, index) => ({
            id: 'entry-' + index, date: records[index].date, note: records[index].note,
            cutting: pressing(app.assetManager, project, project.flowers[0]),
        }));
        if (!writePrivate(app, 'logbook', entries)) throw new Error('Could not seed the private logbook');
        app.refreshLogbook();
    }, { core, records: pages.slice(0, count) });
}

// Inspect composited pixels since WebGL can discard its drawing buffer after presentation.
async function sample(page, mesh, name) {
    const box = await mesh.boundingBox();
    assert.ok(box?.width > 100 && box.height > 100, 'The collection needs a visible canvas');
    const png = await page.screenshot({ scale: 'css', ...(shots ? { path: join(shots, name + '.png') } : {}) });
    const pixels = await page.evaluate(async ({ box, png }) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = 80;
        canvas.height = 48;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, box.x, box.y, box.width, box.height, 0, 0, 80, 48);
        const pixels = ctx.getImageData(0, 0, 80, 48).data;
        return Array.from(new Uint32Array(pixels.buffer));
    }, { box, png: png.toString('base64') });
    assert.ok(new Set(pixels).size > 12, name + ' rendered a blank book');
    return pixels;
}

async function swipe(page, mesh) {
    const box = await mesh.boundingBox();
    const session = await page.context().newCDPSession(page);
    try {
        for (let i = 0; i <= 8; i++) {
            await session.send('Input.dispatchTouchEvent', {
                type: i ? 'touchMove' : 'touchStart',
                touchPoints: [{ id: 0, x: box.x + box.width * (0.78 - i * 0.065), y: box.y + box.height * 0.5 }],
            });
        }
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
        await session.detach();
    }
}

async function camera(mesh) {
    return mesh.evaluate(async canvas => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const gl = canvas.getContext('webgl');
        const program = gl.getParameter(gl.CURRENT_PROGRAM);
        const read = name => gl.getUniform(program, gl.getUniformLocation(program, name));
        return { width: canvas.clientWidth * read('scale')[0], pan: [...read('pan')] };
    });
}

// Chromium can deliver real multi-touch. WebKit's driver only supports a
// single tap, so replay the matching pointer stream, including cancellation.
async function pinch(page, mesh, cancel) {
    const box = await mesh.boundingBox();
    const session = useWebKit ? null : await page.context().newCDPSession(page);
    const initial = await camera(mesh);
    const point = (id, t) => ({
        id, x: box.x + box.width * .5 + initial.width * (.12 + t * .045 + id * .095 * (1 + t)),
        y: box.y + box.height * .5 + initial.width * (.04 - t * .07),
    });
    try {
        for (let i = 0; i <= 8; i++) {
            const points = [point(-1, i / 8), point(1, i / 8)];
            if (session) {
                await session.send('Input.dispatchTouchEvent', {
                    type: i ? 'touchMove' : 'touchStart', touchPoints: points.map((p, id) => ({ ...p, id })),
                });
            } else {
                for (const p of points) await mesh.dispatchEvent(i ? 'pointermove' : 'pointerdown', {
                    pointerId: 3 + p.id, pointerType: 'touch', isPrimary: p.id === -1,
                    clientX: p.x, clientY: p.y, buttons: 1, button: i ? -1 : 0,
                });
            }
        }
        if (session) {
            await session.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
        } else {
            for (const id of [1, -1]) await mesh.dispatchEvent(cancel ? 'pointercancel' : 'pointerup', {
                pointerId: 3 + id, pointerType: 'touch', isPrimary: id === -1, clientX: point(id, 1).x, clientY: point(id, 1).y,
            });
        }
        // A pinch and the compatibility click it may produce must do nothing.
        await mesh.dispatchEvent('click');
        assert.deepEqual(await camera(mesh), initial, 'the book stays fitted during multitouch');
        assert.equal(await page.evaluate(() => visualViewport.scale), 1, 'pinch leaves browser scale unchanged');
    } finally {
        await session?.detach();
    }
}

async function check(browser, base, device, width, height) {
    const desktop = device === 'desktop';
    const tablet = device === 'ipad';
    const portrait = { width, height };
    const landscape = { width: height, height: width };
    const page = await browser.newPage({
        viewport: portrait, isMobile: !desktop, hasTouch: !desktop, userAgent: device === 'iphone' ? phone : mac,
        reducedMotion: tablet ? 'reduce' : 'no-preference', serviceWorkers: 'block',
    });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    await page.addInitScript(({ touches, native }) => {
        Object.defineProperty(navigator, 'maxTouchPoints', { value: touches });
        if (native) return;
        // Keep Chromium's viewport changes separate from actual device rotation.
        Object.defineProperty(window, 'orientation', { value: 0, writable: true });
        Object.defineProperties(screen.orientation, {
            type: { get: () => window.orientation ? 'landscape-primary' : 'portrait-primary' },
            angle: { get: () => (window.orientation + 360) % 360 },
        });
    }, { touches: desktop ? 0 : 5, native: useWebKit });
    await page.goto(new URL('/garden/local', base).href);
    await seed(page);
    const shell = await page.evaluate(() => {
        const root = document.querySelector('#app').getBoundingClientRect();
        const gesture = new Event('gesturestart', { cancelable: true, bubbles: true });
        document.body.dispatchEvent(gesture);
        return {
            locked: gesture.defaultPrevented,
            fitted: Math.abs(root.width - innerWidth) < 1 && Math.abs(root.height - innerHeight) < 1,
            viewport: document.querySelector('meta[name=viewport]').content,
        };
    });
    assert.equal(shell.locked, !desktop, 'suppress page gestures on iOS only');
    if (!desktop) {
        assert.equal(shell.fitted, true);
        assert.match(shell.viewport, /maximum-scale=1/);
    }

    const reader = page.locator('.garden-logbook.is-reading');
    const mesh = reader.locator('canvas.logbook-mesh');
    const turn = reader.locator('.logbook-stage.is-turning');
    const zoom = reader.locator('.logbook-stage.is-zoomed');
    const click = name => reader.getByRole('button', { name, exact: true }).click();
    const rotate = async angle => {
        await page.setViewportSize(angle ? landscape : portrait);
        await page.evaluate(({ angle, tablet, native }) => {
            if (!native) {
                window.orientation = angle;
                if (tablet) screen.orientation.dispatchEvent(new Event('change'));
            }
            window.dispatchEvent(new Event('orientationchange'));
        }, { angle, tablet, native: useWebKit });
    };
    const closed = async reason => {
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        assert.equal(await reader.count(), 0, reason);
    };
    const note = async text => {
        await reader.locator('.logbook-note').filter({ hasText: text }).waitFor({ state: 'attached' });
        await mesh.waitFor();
        await turn.waitFor({ state: 'detached' });
    };
    const [first, second] = pages.map(p => p.note);

    await closed('starting in portrait');
    // WebKit changes the emulated physical screen when the aspect ratio flips.
    // Exercise its native rotation signals and use a shorter portrait viewport for the keyboard.
    await page.setViewportSize({ width, height: useWebKit ? width + 20 : Math.floor(width * 0.73) });
    await page.evaluate(() => visualViewport.dispatchEvent(new Event('resize')));
    await closed('keyboard resize');
    if (!useWebKit) {
        await page.setViewportSize(landscape);
        await closed('resize without a rotation');
    }
    await rotate(tablet ? -90 : 90);
    if (desktop) {
        await closed('a Mac without touch must not open the collection');
    } else {
        await note(first);
        assert.equal(await reader.count(), 1);
        assert.equal(await mesh.evaluate(canvas => !!(canvas.getContext('webgl2') || canvas.getContext('webgl'))), true);
        await sample(page, mesh, device + '-collection');
        await pinch(page, mesh, tablet);
        await note(first);
        await page.keyboard.press('Shift++');
        await zoom.waitFor();
        await page.keyboard.press('-');
        await zoom.waitFor({ state: 'detached' });
        await page.keyboard.press('m');
        const open = reader.locator('.logbook-menu[open]');
        await open.waitFor();
        await page.keyboard.press('PageDown');
        await page.keyboard.press('e');
        await note(first);
        await page.keyboard.press('Escape');
        await open.waitFor({ state: 'detached' });
        await page.keyboard.press('Shift+ArrowRight');
        await reader.dispatchEvent('keydown', { key: 'End', isComposing: true });
        await note(first);
        if (tablet) {
            for (const [key, expected] of [['PageDown', second], ['PageUp', first], ['End', second], ['Home', first],
                ['ArrowDown', second], ['ArrowUp', first]]) {
                await page.keyboard.press(key);
                await note(expected);
            }
        }
        await page.keyboard.press('e');
        const memory = page.locator('.garden-logbook textarea[aria-label="Memory"]');
        await memory.fill('Time to draw.');
        await memory.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true });
        await memory.press('Home');
        await memory.press('ArrowRight');
        await memory.press('ArrowRight');
        await memory.press('m');
        await memory.press('e');
        await memory.press('Backspace');
        await memory.press('Backspace');
        assert.equal(await memory.inputValue(), 'Time to draw.');
        await memory.press(tablet ? 'Meta+Enter' : 'Control+Enter');
        await note('Time to draw.');
        await page.keyboard.press('e');
        await memory.fill(first);
        await memory.press('Control+Enter');
        await note(first);
        await click('Next');
        if (tablet) {
            assert.equal(await turn.count(), 0, 'reduced motion skips the animated turn');
        } else {
            await turn.waitFor();
            await page.waitForTimeout(140);
            await sample(page, mesh, device + '-midturn');
        }
        await note(second);
        await click('Previous');
        await note(first);
        const tap = async () => {
            const box = await mesh.boundingBox();
            await page.touchscreen.tap(box.x + box.width * 0.65, box.y + box.height * 0.5);
        };
        const fitted = await camera(mesh);
        await tap();
        await tap();
        assert.equal(await zoom.count(), 0, 'touching a landscape spread must not zoom it');
        assert.deepEqual(await camera(mesh), fitted, 'book stays at full spread');
        assert.equal(await page.evaluate(() => visualViewport.scale), 1);
        if (useWebKit) await page.keyboard.press('ArrowRight');
        else await swipe(page, mesh);
        await note(second);
        await rotate(0);
        await reader.waitFor({ state: 'detached' });
        await rotate(-90);
        await note(first);
        await click('Close');
        await rotate(90);
        await closed('duplicate landscape signal after dismissal');
        await rotate(0);

        // A rotation must neither replace an editor nor discard its unsaved text.
        await rotate(90);
        await note(first);
        await reader.locator('.logbook-menu > summary').click();
        await reader.getByRole('button', { name: /^Edit\b/ }).click();
        const draft = page.locator('.garden-logbook textarea[aria-label="Memory"]');
        await draft.fill('An unfinished entry.');
        await rotate(0);
        assert.equal(await draft.inputValue(), 'An unfinished entry.');
        await rotate(-90);
        await closed('rotation with the editor open');
        assert.equal(await draft.inputValue(), 'An unfinished entry.');
        await page.keyboard.press('Escape');
        // Cancel returns to the saved page. An earlier rotation already released
        // this reader when the editor was open, so close the book explicitly.
        await note(first);
        await click('Close');
        await rotate(0);

        // Opening the book by hand leaves the decision to close it with the reader.
        await page.locator('.auth-pill, .garden-files-button').first().click();
        await page.locator('.garden-context-menu .garden-menu-label').getByText('Logbook', { exact: true }).click();
        await reader.waitFor();
        await rotate(90);
        await note(first);
        await rotate(0);
        assert.equal(await reader.count(), 1);
        await click('Close');
    }
    assert.deepEqual(await page.evaluate(() => window.garden.logbookEntries().map(entry => entry.note)), [first, second]);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(device + ' collection checks passed.');
}

// Compare the rendered pages too. An old texture can linger even if the
// accessible note and counter have already reached the right entry.
function distance(a, b) {
    return a.reduce((n, pixel, i) => n + Number([0, 8, 16].some(shift =>
        Math.abs((pixel >> shift & 255) - (b[i] >> shift & 255)) > 20)), 0);
}

async function checkPages(browser, base, flat) {
    const page = await browser.newPage({
        viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true, userAgent: mac,
        reducedMotion: 'no-preference', serviceWorkers: 'block',
    });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    if (flat) await page.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function(type, ...args) {
            if (this.classList.contains('logbook-mesh') && type.includes('webgl')) return null;
            return getContext.call(this, type, ...args);
        };
    });
    await page.goto(new URL('/garden/local', base).href);
    await seed(page, pages.length);
    const reader = page.locator('.garden-logbook.is-reading');
    const mesh = reader.locator('canvas.logbook-mesh');
    const motion = reader.locator('.logbook-stage:is(.is-turning, .is-fluttering)');
    const flutter = reader.locator('.logbook-stage.is-turning.is-fluttering');
    const show = async index => {
        await reader.locator('.logbook-note').filter({ hasText: pages[index].note }).waitFor({ state: 'attached' });
        await motion.waitFor({ state: 'detached' });
        assert.equal(await reader.locator('.logbook-turns [aria-live]').textContent(), (index + 1) + ' / ' + pages.length);
        assert.equal(await reader.locator('.logbook-left h3').textContent(), pages[index].name);
        assert.equal(await reader.locator('time').getAttribute('datetime'), pages[index].date);
    };
    const fast = async (key, immediate = false, capture) => {
        for (let i = 0; i < pages.length - 1; i++) {
            await page.keyboard.press(key);
            if (immediate) assert.equal(await motion.count(), 0, 'flat and reduced-motion readers turn immediately');
            else if (!i) await reader.locator('.logbook-stage.is-turning').waitFor();
        }
        if (immediate) return;
        await flutter.waitFor();
        // Catch both moving leaves in the same frame even with software WebGL.
        await page.waitForFunction(hold => {
            const canvas = document.querySelector('.logbook-stage.is-turning.is-fluttering .logbook-mesh');
            if (!canvas) return false;
            const gl = canvas.getContext('webgl');
            const program = gl.getParameter(gl.CURRENT_PROGRAM);
            const [leading, trailing] = gl.getUniform(program, gl.getUniformLocation(program, 'turns'));
            if (!(trailing > .09 && leading < .91 && leading > trailing)) return false;
            if (hold) {
                // Pause after the next painted frame. Screenshot readback can
                // otherwise outlast the entire animation in software rendering.
                const request = window.requestAnimationFrame;
                const queued = [];
                window.requestAnimationFrame = callback => queued.push(callback);
                window.resumeFlutter = () => {
                    window.requestAnimationFrame = request;
                    delete window.resumeFlutter;
                    for (const callback of queued) window.requestAnimationFrame(callback);
                };
            }
            return true;
        }, !!capture);
        if (capture) {
            try { return await sample(page, mesh, capture); }
            finally { await page.evaluate(() => window.resumeFlutter()); }
        }
    };
    await page.locator('.auth-pill, .garden-files-button').first().click();
    await page.locator('.garden-context-menu .garden-menu-label').getByText('Logbook', { exact: true }).click();
    await show(0);
    if (!flat) {
        await mesh.waitFor();
        const first = await sample(page, mesh, 'flutter-start');
        const middle = await fast('ArrowRight', false, 'flutter-forward');
        await show(3);
        const last = await sample(page, mesh, 'flutter-last');
        const apart = distance(first, last);
        assert.ok(apart > 25, 'the first and fourth spreads render distinct notes and flowers');
        assert.ok(distance(first, middle) > 25 && distance(last, middle) > 25, 'turn shows moving pages');
        await fast('ArrowLeft', false, shots && 'flutter-back');
        await show(0);
        const returned = await sample(page, mesh, 'flutter-return');
        assert.ok(distance(returned, first) < apart / 3, 'rapid reverse returns to the first texture');

        // Reverse before the last leaf settles. Late texture loads cannot take over.
        await fast('ArrowRight');
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('ArrowLeft');
        await show(1);
        await page.keyboard.press('End');
        await show(3);
        const direct = await sample(page, mesh, 'flutter-end');
        assert.ok(distance(direct, last) < apart / 3, 'End and rapid forward land on the same spread');
        await page.keyboard.press('Home');
        await show(0);

        // Only a deliberate mouse click opens the desktop close-up.
        const initial = await camera(mesh);
        const box = await mesh.boundingBox();
        await page.mouse.click(box.x + box.width / 2 + initial.width * .24, box.y + box.height / 2 - initial.width * .16);
        await reader.locator('.logbook-stage.is-zoomed').waitFor();
        await page.waitForFunction(width => {
            const canvas = document.querySelector('canvas.logbook-mesh');
            const gl = canvas.getContext('webgl');
            const program = gl.getParameter(gl.CURRENT_PROGRAM);
            return canvas.clientWidth * gl.getUniform(program, gl.getUniformLocation(program, 'scale'))[0] >= width * 2.8;
        }, initial.width);
        const focused = await camera(mesh);
        assert.ok(focused.pan[0] > .1 && focused.pan[1] < 0, 'zoom centers the upper right blossom');
        await sample(page, mesh, 'flower-zoom');
        await page.keyboard.press('0');
        await reader.locator('.logbook-stage.is-zoomed').waitFor({ state: 'detached' });
        await page.emulateMedia({ reducedMotion: 'reduce' });
    } else {
        assert.equal(await mesh.isVisible(), false);
        await sample(page, reader.locator('.logbook-viewport'), 'flutter-flat');
    }
    await fast('ArrowRight', true);
    await show(3);
    await fast('ArrowLeft', true);
    await show(0);
    assert.equal(await mesh.isVisible(), !flat);
    assert.equal(await reader.locator('.is-turning, .is-fluttering, .is-zoomed').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.garden.logbookEntries().map(entry => entry.note)), pages.map(p => p.note));
    assert.deepEqual(errors, []);
    await page.close();
    console.log(flat ? 'Flat collection passed.' : 'Rapid page turns, blossom zoom and reduced motion passed.');
}

const server = await createServer({ server: { host: '127.0.0.1', port: 5197, strictPort: true, hmr: false } });
let browser;
try {
    await server.listen();
    browser = useWebKit ? await webkit.launch() : await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
    const base = new URL(server.resolvedUrls.local[0]);
    await check(browser, base, 'iphone', 390, 844);
    await check(browser, base, 'ipad', 820, 1180);
    await check(browser, base, 'desktop', 820, 1180);
    await checkPages(browser, base, false);
    await checkPages(browser, base, true);
} finally {
    await browser?.close();
    await server.close();
}
