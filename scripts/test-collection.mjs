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
            note: index ? 'The first flower opened.' : 'The owl has red boots.',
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
    const first = 'The owl has red boots.';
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

const server = await createServer({ server: { host: '127.0.0.1', port: 5197, strictPort: true } });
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
