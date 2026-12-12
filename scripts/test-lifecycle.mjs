#!/usr/bin/env node
// Exercise the shared garden directly, without an account, a hosted backend or a built app.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    // The test entry points omit authentication. Keep the running app's optimized dependencies intact.
    cacheDir: 'node_modules/.vite-lifecycle',
    configFile: false,
    envFile: false,
    server: { host: '127.0.0.1', port: 0, hmr: false },
    optimizeDeps: { entries: ['src/core/app.ts', 'src/core/transfer.ts'] },
});
let browser;
try {
    await server.listen();
    const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
    browser = await chromium.launch();
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', msg => {
        if (msg.type() === 'error' && !msg.text().includes('simulated offline write')) errors.push(msg.text());
    });
    await page.route(url, route => route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><link rel="stylesheet" href="/src/core/styles.css">
            <style>body { margin: 0 } #host { height: 100vh }</style><div id="host"></div>`,
    }));
    await page.goto(url);
    await page.evaluate(async () => {
        const { GardenApp } = await import('/src/core/app.ts');
        const { emptyGarden } = await import('/src/core/model.ts');
        const { LocalStore, LOCAL_KEY, readJson } = await import('/src/core/store.ts');
        const { tutorialGarden } = await import('/src/core/tutorial.ts');
        function check(condition, message) {
            if (!condition) throw new Error(message);
        }
        async function waitFor(promise, message) {
            let timer;
            const timeout = new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error(message)), 5000);
            });
            try { return await Promise.race([promise, timeout]); }
            finally { clearTimeout(timer); }
        }

        // Hold one write open while more edits arrive. Each batch needs one immutable snapshot.
        const writes = [];
        const started = Promise.withResolvers();
        const release = Promise.withResolvers();
        const app = new GardenApp({
            key: 'slow',
            load: async () => emptyGarden(),
            async save(garden) {
                writes.push(garden);
                if (writes.length === 1) {
                    started.resolve();
                    await release.promise;
                }
            },
        });
        const edit = count => {
            app.settings.fireflies = count;
            return app.saveGardenData();
        };
        const first = [edit(1), edit(2)];
        await waitFor(started.promise, 'First write never started');
        const second = [edit(3), edit(4)];
        await Promise.resolve();
        check(writes.length === 1 && writes[0].settings.fireflies === 2, 'Writes overlapped or the first snapshot changed');
        const pending = [];
        app.onPersisted = () => pending.push(app.hasPendingSave);
        release.resolve();
        check((await Promise.all([...first, ...second])).every(Boolean), 'A queued save reported failure');
        check(writes.length === 2 && writes[1].settings.fireflies === 4, 'Expected one write per batch with its latest edit');
        check(pending.join() === 'true,false', 'Pending flag cleared before the last write');
        await app.unmount();

        // A queued edit belongs to the account that made it, even if it signs out mid-write.
        const previous = new LocalStore('previous');
        const anonymous = new LocalStore();
        const signingOut = new GardenApp(anonymous);
        const sending = Promise.withResolvers();
        const sent = Promise.withResolvers();
        const requests = [];
        await signingOut.useStore({
            key: 'previous-account',
            load: async () => emptyGarden(),
            async save(garden) {
                requests.push(garden.settings.fireflies);
                sending.resolve();
                await sent.promise;
            },
        }, { mirror: previous });
        signingOut.settings.fireflies = 5;
        const inFlight = signingOut.saveGardenData();
        await waitFor(sending.promise, 'Account write never started');
        signingOut.settings.fireflies = 6;
        const queued = signingOut.saveGardenData();
        await signingOut.useStore(anonymous, { reconcile: false });
        sent.resolve();
        await Promise.all([inFlight, queued]);
        const retained = await previous.load();
        check(requests.join() === '5' && await anonymous.load() === null, 'Sign-out wrote to the wrong session');
        check(retained.settings.fireflies === 6 && readJson(previous.key + '/pending') === retained.updatedAt,
            'Sign-out lost a queued edit from the previous account');
        await signingOut.unmount();

        // Produce a real pending mirror, first to retry in place, then to recover after reopening.
        const mirror = new LocalStore('mirror');
        let cloud = emptyGarden();
        let offline = true;
        let merges = 0;
        const remote = {
            key: 'remote',
            load: async () => structuredClone(cloud),
            async save(garden) {
                if (offline) throw new Error('simulated offline write');
                cloud = garden;
            },
            async mergeOffline(local) {
                merges++;
                local.settings.mineralFade = cloud.settings.mineralFade;
                return local;
            },
        };
        const connected = new GardenApp(new LocalStore());
        await connected.useStore(remote, { mirror });
        const failSave = async count => {
            offline = true;
            connected.settings.fireflies = count;
            check(!await connected.saveGardenData() && connected.hasPendingSave, 'Failed write lost pending state');
            check((await mirror.load()).settings.fireflies === count, 'Offline edit missing from mirror');
            offline = false;
        };
        await failSave(7);
        window.dispatchEvent(new Event('online'));
        await connected.finishSaves();
        check(cloud.settings.fireflies === 7 && !connected.hasPendingSave, 'Online event did not retry the edit');
        await failSave(9);
        await connected.unmount();
        cloud.settings.mineralFade = true;
        cloud.updatedAt = new Date(Date.now() + 60_000).toISOString();
        const reopened = new GardenApp(new LocalStore());
        await reopened.useStore(remote, { mirror });
        check(merges === 1 && cloud.settings.fireflies === 9 && cloud.settings.mineralFade,
            'Newer cloud version discarded the pending offline edit');
        await reopened.useStore(remote, { mirror });
        check(merges === 1, 'Already synced mirror was merged again');
        await reopened.unmount();

        // A late load or a merged write during a switch must not reactivate a closed host.
        for (const phase of ['load', 'save']) {
            const waiting = Promise.withResolvers();
            const response = Promise.withResolvers();
            const closing = new GardenApp(new LocalStore());
            let callbacks = 0;
            const switching = closing.useStore({
                ...remote,
                load: async () => null, // an empty remote receives the mirror during the switch
                [phase]() { waiting.resolve(); return response.promise; },
                subscribe() { callbacks++; return () => {}; },
            }, { mirror });
            await waitFor(waiting.promise, `Store switch never reached ${phase}`);
            closing.onGardenApplied = () => callbacks++;
            closing.settingsWatchers.add(() => callbacks++);
            await closing.unmount();
            response.resolve(structuredClone(cloud));
            await switching;
            check(callbacks === 0, `Late ${phase} notified observers or subscribed after unmount`);
        }

        // Observe browser scheduling without counting our own polling frames.
        const frame = window.requestAnimationFrame.bind(window);
        const nextFrame = () => new Promise(resolve => frame(resolve));
        let frames = 0;
        window.requestAnimationFrame = fn => frame(time => { frames++; fn(time); });
        const intervals = new Set();
        const startInterval = window.setInterval.bind(window);
        window.setInterval = (...args) => {
            const id = startInterval(...args);
            intervals.add(id);
            return id;
        };
        for (const name of ['clearTimeout', 'clearInterval']) {
            const clear = window[name].bind(window);
            window[name] = id => { intervals.delete(id); clear(id); };
        }
        async function expectActivity(active, message) {
            // Let IntersectionObserver run and any one-off layout work settle.
            await waitFor((async () => {
                let consecutive = 0;
                while (consecutive < 3) {
                    const before = frames;
                    await nextFrame();
                    const matches = (frames > before) === active && (intervals.size > 0) === active;
                    consecutive = matches ? consecutive + 1 : 0;
                }
            })(), message);
        }
        const host = document.querySelector('#host');
        const mount = async store => {
            host.replaceChildren();
            const garden = new GardenApp(store);
            await garden.mount(host);
            await expectActivity(true, 'Visible scene did not animate');
            return garden;
        };
        const main = await mount(new LocalStore());
        host.style.display = 'none';
        await expectActivity(false, 'Hidden scene kept animation frames or intervals active');
        host.style.display = '';
        await expectActivity(true, 'Scene did not resume when shown');

        const trail = () => [...host.querySelectorAll('.garden-worm-trail-layer canvas')]
            .find(c => c.style.left === '-1px' && c.style.top === '-1px');
        // A tile appears only when a mark lands on that part of the ground.
        main.view.trail.draw({ x: 2, y: 2, width: 1, height: 1 }, ctx => {
            ctx.fillStyle = 'red';
            ctx.fillRect(2, 2, 1, 1);
        });
        const old = trail();
        let encoded = false;
        for (const name of ['toDataURL', 'toBlob']) {
            const encode = old[name].bind(old);
            old[name] = (...args) => { encoded = true; return encode(...args); };
        }
        await main.view.onOpen();
        check(!encoded, 'Redrawing encoded the worm trail');
        // One pixel of padding around the tile overlaps the adjacent tiles.
        check(trail() === old && old.getContext('2d').getImageData(3, 3, 1, 1).data[0] === 255,
            'Redrawing lost or copied the existing trail tile');

        // Use the real zoom gesture and reopen both surfaces with the same browser storage.
        const zoom = () => new DOMMatrix(getComputedStyle(host.querySelector('.garden-world')).transform).a;
        const initial = zoom();
        host.querySelector('.garden-canvas-viewport').dispatchEvent(new WheelEvent('wheel', {
            ctrlKey: true, deltaY: -100, clientX: 640, clientY: 180, cancelable: true,
        }));
        const saved = zoom();
        check(saved > initial, 'Zoom gesture did not move the garden camera');
        await main.unmount();
        const tutorial = await mount(new LocalStore(`${LOCAL_KEY}/tutorial`, tutorialGarden));
        check(zoom() !== saved, 'Tutorial inherited the main camera');
        await tutorial.unmount();
        const restored = await mount(new LocalStore());
        check(zoom() === saved, 'Tutorial overwrote the main camera');
        await restored.unmount();
        await expectActivity(false, 'Unmounted scene kept running');
    });
    // The same picker is used by Obsidian, Chrome and the signed-in web app.
    await page.evaluate(async () => {
        const { GardenApp } = await import('/src/core/app.ts');
        const { LocalStore } = await import('/src/core/store.ts');
        const { openGardenFiles } = await import('/src/core/transfer.ts');
        const app = new GardenApp(new LocalStore('notion-import-test'));
        openGardenFiles(app);
    });
    const fixture = fileURLToPath(new URL('../notion/fixtures/tasks.notion.json', import.meta.url));
    const input = page.locator('.garden-file-input').first();
    await input.setInputFiles(fixture);
    await page.getByText('Herbs · 4 Notion tasks').waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('notion-import-test')), null);
    await page.getByRole('button', { name: 'Import Notion tasks' }).click();
    await page.getByText('Added 4 and updated 0.').waitFor();
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('notion-import-test')));
    assert.equal(stored.projects.length, 1);
    assert.equal(stored.projects[0].minerals[0].content, 'Gather soil, mulch and pots');
    await input.setInputFiles([]);
    await input.setInputFiles(fixture);
    await page.getByText('No changes to import.').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Import Notion tasks' }).count(), 0);
    assert.deepEqual(errors, []);
    console.log('Garden lifecycle passed: save batching, offline recovery, teardown, scene activity, trails and camera.');
} finally {
    await browser?.close();
    await server.close();
}
