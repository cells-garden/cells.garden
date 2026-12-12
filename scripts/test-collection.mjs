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

async function seed(page) {
    await page.waitForFunction(() => window.garden?.view);
    await page.evaluate(async core => {
        const app = window.garden;
        if (app.account) throw new Error('Tests require an anonymous garden');
        const { pressing } = await import(core + 'logbook-data.ts');
        const { writePrivate } = await import(core + 'private-garden.ts');
        const projects = ['Picture book', 'Winter garden'].map((seed, order) => ({
            id: 'plant-' + order, name: seed, seed, order, plantType: 'plant_' + (order + 1), standby: false, hue: 0,
            roots: [], stem: [], minerals: [{ id: 'task-' + order, content: 'Draw a bird', isComplete: false }],
            flowers: [{ id: 'flower-' + order, content: order ? 'First snowdrop' : 'Our picture book', isComplete: true }],
        }));
        await app.replaceGarden({ ...app.toGarden(), projects });
        const entries = app.gardenData.map((project, index) => ({
            id: 'entry-' + index, date: index ? '2026-03-10' : '2026-10-25',
            note: index ? 'The first flower opened.' : 'Pip the crow has red boots.',
            cutting: pressing(app.assetManager, project, project.flowers[0]),
        }));
        if (!writePrivate(app, 'logbook', entries)) throw new Error('Could not seed the private logbook');
        app.refreshLogbook();
    }, core);
}

// Inspect composited pixels since WebGL can discard its drawing buffer after presentation.
async function sample(page, mesh, name) {
    const box = await mesh.boundingBox();
    assert.ok(box?.width > 100 && box.height > 100, 'The collection needs a visible canvas');
    const png = await page.screenshot({ scale: 'css', ...(shots ? { path: join(shots, name + '.png') } : {}) });
    const colors = await page.evaluate(async ({ box, png }) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = 80;
        canvas.height = 48;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, box.x, box.y, box.width, box.height, 0, 0, 80, 48);
        const pixels = ctx.getImageData(0, 0, 80, 48).data;
        return new Set(new Uint32Array(pixels.buffer)).size;
    }, { box, png: png.toString('base64') });
    assert.ok(colors > 12, name + ' rendered a blank book');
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

// Chromium can deliver real multi-touch. WebKit's driver only supports a
// single tap, so replay the matching pointer stream, including cancellation.
async function pinch(page, mesh, cancel) {
    const box = await mesh.boundingBox();
    const session = useWebKit ? null : await page.context().newCDPSession(page);
    const camera = async () => mesh.evaluate(async canvas => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const gl = canvas.getContext('webgl');
        const program = gl.getParameter(gl.CURRENT_PROGRAM);
        const read = name => gl.getUniform(program, gl.getUniformLocation(program, name));
        return { width: canvas.clientWidth * read('scale')[0], pan: [...read('pan')] };
    });
    const initial = await camera();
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
        // A compatibility click following multi-touch must not reset the view.
        await mesh.dispatchEvent('click');
        const end = await camera();
        assert.ok(Math.abs(end.width / initial.width - 2) < .05, 'pinch doubles book size');
        assert.ok(Math.abs(end.pan[0] + .165 / 2 - .12) < .01, 'horizontal pinch anchor');
        assert.ok(Math.abs(end.pan[1] - .03 / 2 - .04) < .01, 'vertical pinch anchor');
        assert.equal(await page.evaluate(() => visualViewport.scale), 1, 'pinch leaves browser scale unchanged');
        await page.keyboard.press('0');
        await page.waitForFunction(width => {
            const canvas = document.querySelector('canvas.logbook-mesh');
            const gl = canvas.getContext('webgl');
            const program = gl.getParameter(gl.CURRENT_PROGRAM);
            return Math.abs(canvas.clientWidth * gl.getUniform(program, gl.getUniformLocation(program, 'scale'))[0] - width) < .1;
        }, initial.width);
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
    const first = 'Pip the crow has red boots.';
    const second = 'The first flower opened.';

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
        await tap();
        await zoom.waitFor();
        await tap();
        await zoom.waitFor({ state: 'detached' });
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

const server = await createServer({ server: { host: '127.0.0.1', port: 5197, strictPort: true, hmr: false } });
let browser;
try {
    await server.listen();
    browser = useWebKit ? await webkit.launch() : await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
    const base = new URL(server.resolvedUrls.local[0]);
    await check(browser, base, 'iphone', 390, 844);
    await check(browser, base, 'ipad', 820, 1180);
    await check(browser, base, 'desktop', 820, 1180);
} finally {
    await browser?.close();
    await server.close();
}
