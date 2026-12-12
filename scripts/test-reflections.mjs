import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { join } from 'node:path';

const server = process.env.TEST_REFLECTIONS_URL ? null : await createServer({ server: { host: '127.0.0.1', port: 5194 } });
let browser;
try {
    await server?.listen();
    const base = process.env.TEST_REFLECTIONS_URL || server.resolvedUrls.local[0];
    browser = await chromium.launch();
    for (const width of [1240, 390]) {
        const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 500, serviceWorkers: 'block' });
        page.setDefaultTimeout(15000);
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        const shot = async name => {
            if (process.env.SCREENSHOTS) await page.screenshot({ path: join(process.env.SCREENSHOTS, width + '-' + name + '.png') });
        };
        await page.clock.setFixedTime(new Date(2026, 11, 12, 12));
        const id = '10000000-0000-4000-8000-000000000007';
        const email = 'gardener@example.com';
        const session = {
            access_token: 'mock.token.stub', token_type: 'bearer', expires_in: 864000, refresh_token: 'test',
            user: { id, email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} },
        };
        const origin = new URL(base).origin;
        await page.routeWebSocket(url => url.host !== new URL(base).host, () => {});
        await page.route(url => url.origin !== origin, route => {
            const req = route.request();
            const url = new URL(req.url());
            if (url.pathname === '/auth/v1/token') {
                if (req.postDataJSON().password === 'wrong') return route.fulfill({ status: 400, json: { message: 'Invalid login credentials' } });
                return route.fulfill({ json: session });
            }
            if (url.pathname === '/rest/v1/gardens') return route.fulfill({ json: [{
                id: '10000000-0000-4000-8000-000000000008', user_id: id, name: 'Test garden', rev: 1,
                data: { version: 1, settings: {}, projects: [], updatedAt: new Date().toISOString() },
            }] });
            return route.fulfill({ json: [] });
        });
        await page.goto(new URL('/?snow', base).href);
        const tour = page.getByRole('dialog', { name: 'Garden tour' });
        const tourAction = name => tour.getByRole('button', { name, exact: true }).click();
        const title = () => tour.locator('h1').textContent();
        await tour.getByRole('button', { name: 'Continue with Google' }).waitFor();
        await page.waitForFunction(() => {
            const pip = document.querySelector('.tour-pip');
            const crow = document.querySelector('.garden-pet-crow');
            return pip && crow && Math.abs(pip.getBoundingClientRect().width - crow.getBoundingClientRect().width) < 1;
        });
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Escape');
        assert.equal(await tour.locator('.tour-next, .tour-plant').count(), 0);
        await shot('sign-in');
        await page.reload();
        await tour.getByRole('button', { name: 'Continue with Google' }).waitFor();
        await page.goto(new URL('/tutorial', base).href);
        await tour.getByLabel('Email', { exact: true }).fill(email);
        await tour.getByLabel('Password').fill('wrong');
        await tourAction('Sign in');
        await tour.getByText(/Wrong password/).waitFor();
        assert.equal(await tour.locator('.tour-next').count(), 0);
        await tour.getByLabel('Password').fill('test');
        await tourAction('Sign in');
        await tourAction('Try example');
        await page.waitForFunction(() => window.garden.store.key.includes('/user/'));
        assert.equal(await title(), 'Seed');
        await tour.locator('.tour-next').dispatchEvent('keydown', { key: 'ArrowRight', isComposing: true });
        await tour.locator('.tour-next').dispatchEvent('keydown', { key: 'ArrowRight', repeat: true });
        assert.equal(await title(), 'Seed');
        await shot('seed');
        if (width < 500) {
            const client = await page.context().newCDPSession(page);
            const swipe = async (dx, dy = 0) => {
                const box = await tour.locator('.tour-copy').boundingBox();
                const x = box.x + box.width / 2, y = box.y + box.height / 2;
                const touch = (type, touchPoints) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
                await touch('touchStart', [{ x, y }]);
                await touch('touchMove', [{ x: x + dx, y: y + dy }]);
                await touch('touchEnd', []);
            };
            await swipe(-55, 96);
            assert.equal(await title(), 'Seed');
            await swipe(-94);
            assert.equal(await title(), 'Roots');
            await swipe(94);
            assert.equal(await title(), 'Seed');
            await client.detach();
        }
        for (const [i, name] of ['Seed', 'Roots', 'Minerals', 'Stem', 'Flowers'].entries()) {
            if (i) await tourAction('Next');
            assert.equal(await title(), name);
            assert.equal(await tour.locator('.is-grown').count(), i + 1);
            assert.equal(await tour.locator('[aria-current=true]').getAttribute('aria-label'), name);
            assert(await tour.locator('.tour-sample').textContent());
        }
        await shot('flowers');
        await tourAction('Back');
        assert.equal(await title(), 'Stem');
        await page.keyboard.press('ArrowRight');
        await tourAction('Open garden');
        await tour.waitFor({ state: 'detached' });
        assert.equal(await page.evaluate(() => window.garden.gardenData.length), 0);
        await page.goto(new URL('/?tour&snow', base).href);
        await tourAction('Try example');
        await tourAction('Skip tour');
        await tour.waitFor({ state: 'detached' });
        await page.evaluate(() => {
            for (const key of Object.keys(localStorage)) if (key.startsWith('cells.garden/auth/')) localStorage.removeItem(key);
        });
        await page.goto(new URL('/garden/local?snow', base).href);
        await page.waitForFunction(() => window.garden?.view && !window.garden.account);
        const snapshot = () => page.evaluate(() => JSON.stringify(window.garden.toGarden().projects));
        const sample = await snapshot();
        assert.equal(await page.locator('.garden-item').count(), 4);
        for (const side of [0, 1]) {
            await page.locator('.add-column-btn-inner').nth(side).click();
            await page.getByText('Sign in to plant a seed.', { exact: true }).waitFor();
            assert.equal(await page.locator('.garden-seed-modal').count(), 0);
            await page.keyboard.press('Escape');
            assert.equal(await snapshot(), sample);
        }
        await page.goto(new URL('/?tour&snow', base).href);
        await tour.waitFor();
        assert.equal(new URL(page.url()).searchParams.has('tour'), false);
        await page.keyboard.press('Escape');
        await tour.waitFor({ state: 'detached' });
        await page.reload();
        await page.waitForFunction(() => window.garden?.view);
        assert.equal(await tour.count(), 0);
        await page.evaluate(async () => {
            const app = window.garden;
            if (app.account) throw new Error('Tests require an anonymous garden');
            const cell = (id, content) => ({ id, content, isComplete: false });
            const projects = ['Picture book', 'Winter garden'].map((seed, order) => ({
                id: 'plant-' + order, name: seed, seed, order, plantType: 'plant_1', standby: false, hue: 0,
                tags: ['family'], roots: [cell('root-' + order, 'Draw together on Sundays')],
                minerals: [cell('task-' + order, 'Paint Pip the crow')],
                flowers: order ? [cell('snowdrop', 'First snowdrop'), cell('bell', 'Winter bell')] : [],
                stem: Array.from({ length: 5 }, (_, i) => cell('done-' + order + '-' + i, 'Drawing ' + i)),
            }));
            const garden = app.toGarden();
            garden.settings.petCrow = false; // Even an older garden with Pip disabled has a crow.
            localStorage.setItem(app.store.key + '/private/shelter', JSON.stringify(new Date(2026, 10, 12, 12)));
            await app.replaceGarden({ ...garden, projects });
        });
        const menu = async name => {
            await page.locator('.auth-pill, .garden-files-button').first().click();
            if (name === 'Garden tour') {
                assert.equal(await page.locator('.garden-context-menu .garden-menu-label:text-is("Garden tour"):visible').count(), 0);
                await page.locator('.garden-context-menu .garden-menu-label:text-is("Help")').click();
            }
            if (['Project archive', 'Seeds and drafts'].includes(name)) {
                await page.getByRole('button', { name: 'More logbook options', exact: true }).click();
            }
            await page.locator('.garden-context-menu .garden-menu-label').getByText(name, { exact: true }).click();
        };
        const top = page.locator('.modal-container').last();
        const click = async name => top.getByRole('button', { name, exact: true }).click();
        const leave = async () => { await page.keyboard.press('Escape'); };
        const visible = async count => page.waitForFunction(n => document.querySelectorAll('.project-column').length === n &&
            document.querySelectorAll('.garden-plant-wrapper').length === n && !document.querySelector('.garden-render-stage'), count);
        await visible(2);
        await menu('Garden tour');
        await tour.waitFor();
        await tourAction('Close');
        await tour.waitFor({ state: 'detached' });
        await page.locator('.pip-shelter[data-day="30"]').waitFor();
        await page.getByRole('button', { name: /^Pip the crow\./ }).waitFor();
        await page.locator('.project-link').waitFor();
        const placement = await page.locator('.garden-pet-crow').evaluate(crow => {
            const world = crow.closest('.garden-world');
            const feet = new DOMMatrix(getComputedStyle(crow).transform);
            const stems = [...world.querySelectorAll('.garden-plant-wrapper')].map(el => el.offsetLeft);
            return { depth: world.querySelector('.garden-ground-layer').offsetTop - feet.m42 - 72,
                clearance: Math.min(...stems.map(x => Math.abs(x - feet.m41 - 40))) };
        });
        assert.equal(placement.depth, 16, 'Pip stands on the snow');
        assert.ok(placement.clearance >= 110, 'Pip starts clear of the stems');
        await shot('garden');
        const projects = () => page.evaluate(() => JSON.stringify(window.garden.toGarden().projects));
        const original = await projects();
        await menu('Logbook');
        const cover = top.locator('.garden-logbook.is-empty');
        await cover.waitFor();
        assert.equal((await cover.locator('.modal-content').innerText()).trim(), '');
        assert.equal(await cover.locator('button:visible').count(), 1, 'cover is the single primary action');
        assert.ok(await cover.evaluate(el => Math.abs(el.clientWidth - innerWidth) < 1 && Math.abs(el.clientHeight - innerHeight) < 1));
        await shot('cover');
        await click('Press flower');
        assert.equal(await top.locator('select').count(), 0);
        await shot('project-books');
        await top.getByRole('button', { name: 'Picture book', exact: true }).click();
        await top.getByLabel('Memory').waitFor();
        await shot('new-entry');
        await leave();
        await menu('Settings');
        const appearance = page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Appearance', exact: true });
        await appearance.press('Enter');
        await page.locator('.garden-appearance').waitFor();
        await leave();
        await page.locator('.garden-appearance').waitFor({ state: 'hidden' });
        assert.ok(await appearance.evaluate(el => document.activeElement === el));
        await leave();
        await page.locator('.auth-pill, .garden-files-button').first().click();
        const gardenMenu = page.locator('.garden-context-menu');
        await gardenMenu.waitFor();
        assert.doesNotMatch(await gardenMenu.innerText(), /Pets|Pip|Private notes|Appearance/);
        await shot('garden-menu');
        await gardenMenu.getByRole('button', { name: 'More logbook options' }).click();
        assert.doesNotMatch(await gardenMenu.innerText(), /Private notes/);
        await leave();
        await page.keyboard.press('p');
        const prompt = page.locator('.pip-composer');
        await prompt.waitFor();
        const message = prompt.getByLabel('Message Pip');
        assert.equal(await page.locator('.modal-container, .pip-journal').count(), 0);
        assert.equal(await prompt.getByRole('button').count(), 1);
        assert.doesNotMatch(await prompt.innerText(), /red boots|Note|More|Private notes|Picture book/);
        assert.ok((await prompt.boundingBox()).height <= 48);
        await shot('pip-note');
        await message.fill('list tasks');
        await message.press('Enter');
        await prompt.locator('.pip-chat-log').getByText(/#1 Paint Pip the crow/).waitFor();
        await shot('pip-local');
        await leave();
        await prompt.waitFor({ state: 'detached' });
        await page.keyboard.press('Shift+r');
        assert.equal(await page.locator('.modal-container').count(), 0);
        await page.keyboard.press('p');
        await message.fill('Focus on task one.');
        await message.press('Enter');
        await prompt.getByRole('button', { name: /^Focus on/ }).click();
        await visible(1);
        await page.locator('.garden-pet-crow').waitFor();
        assert.equal(await page.locator('.pip-pebble').count(), 0);
        await page.locator('.garden-pet-crow').press('Enter');
        await prompt.waitFor();
        await leave();
        await shot('focus');
        await page.locator('.review-focus').click();
        await visible(2);
        const history = async () => {
            await page.getByRole('button', { name: 'Project menu for Picture book', exact: true }).click();
            await page.locator('.garden-context-menu .garden-menu-label:text-is("Project history")').click();
            await top.getByText('More options', { exact: true }).click();
        };
        await history();
        await click('Rest project');
        await leave();
        await page.locator('.review-state').waitFor();
        await menu('Project archive');
        await top.locator('.review-list button').first().click();
        await click('Resume project');
        await leave();
        await history();
        await click('Archive project');
        await top.getByRole('button', { name: 'Restore project' }).waitFor();
        await leave();
        await visible(1);
        assert.equal(await projects(), original);
        await page.reload();
        await page.waitForFunction(() => window.garden?.view);
        await visible(1);
        await page.getByRole('button', { name: '#family · Picture book (archived)' }).click();
        await click('Press flower');
        await top.getByLabel('Memory').fill('Afternoons together.');
        await click('Press flower');
        await click('Keep flower');
        await leave();
        await click('Restore project');
        await leave();
        await visible(2);
        await page.evaluate(() => {
            const app = window.garden;
            const cutting = {
                title: 'Picture book', projectId: 'plant-0', result: '', type: 'plant_1',
                sprites: ['plant_1/stem/stem1.png', 'plant_1/flowers/flower1.png'],
            };
            const book = [
                { id: 'one', date: '2026-11-01', note: 'Afternoons together.', cutting },
                { id: 'two', date: '2025-11-02', note: 'Our first sketch.', cutting },
            ];
            localStorage.setItem(app.store.key + '/private/logbook', JSON.stringify(book));
        });
        await menu('Logbook');
        await top.getByText('Afternoons together.', { exact: true }).waitFor();
        const reader = top.locator('.garden-logbook');
        const bookMenu = reader.locator('.logbook-menu-items');
        const readerOnly = async () => {
            await reader.locator('.logbook-note').waitFor();
            assert.equal(await reader.locator('header, .logbook-tabs, .logbook-result, .logbook-shelf:not(.logbook-menu *)').count(), 0);
            assert.equal(await reader.getByRole('button', { name: 'Press flower', exact: true }).count(), 0);
            assert.equal(await reader.getByRole('combobox', { name: 'Project' }).count(), 0);
        };
        const openBookMenu = async () => {
            await reader.locator('.logbook-menu > summary').click();
            await bookMenu.waitFor();
            // Check clipping by the modal and its scrolling ancestors, as well as by the screen.
            const fit = await bookMenu.evaluate(el => new Promise(resolve => {
                const observer = new IntersectionObserver(([entry]) => {
                    observer.disconnect();
                    resolve({ visible: entry.intersectionRatio, overflow: el.scrollWidth - el.clientWidth });
                });
                observer.observe(el);
            }));
            assert.ok(fit.visible >= 0.995 && fit.overflow <= 1, JSON.stringify(fit));
        };
        await readerOnly();
        await shot('spread');
        await openBookMenu();
        const bookProject = bookMenu.getByRole('button', { name: 'Picture book', exact: true });
        await bookProject.click();
        if (!await bookMenu.isVisible()) await openBookMenu();
        assert.equal(await bookProject.getAttribute('aria-pressed'), 'true');
        assert.equal(await bookMenu.getByRole('button', { name: /^202[56]$/ }).count(), 2);
        await shot('book-menu');
        await click('2026');
        await top.getByText('Afternoons together.', { exact: true }).waitFor();
        await top.locator('.logbook-cover').waitFor({ state: 'hidden' });
        if (width < 500) {
            const note = reader.locator('.logbook-viewport:not(.show-flower) .logbook-note');
            const specimen = reader.locator('.logbook-viewport.show-flower .logbook-specimen');
            const onPage = async part => {
                assert.ok(await part.evaluate(async el => {
                    const spread = el.closest('.logbook-spread');
                    await Promise.allSettled(spread.getAnimations().map(a => a.finished));
                    const side = el.getBoundingClientRect();
                    const viewport = el.closest('.logbook-viewport').getBoundingClientRect();
                    return side.left >= viewport.left - 1 && side.right <= viewport.right + 1;
                }));
            };
            await note.tap();
            await specimen.locator('img').first().waitFor();
            await onPage(specimen);
            await shot('flower-side');
            await specimen.tap();
            await onPage(note);
            await click('Next');
            await onPage(specimen);
            await click('Previous');
            await onPage(note);
        }
        if (width > 500) {
            const stage = reader.locator('.logbook-stage');
            await stage.dispatchEvent('wheel', { deltaY: 100 });
            await top.getByText('Our first sketch.', { exact: true }).waitFor();
            const bounds = await stage.boundingBox();
            await page.mouse.click(bounds.x + bounds.width * .25, bounds.y + bounds.height * .5);
            await top.getByText('Afternoons together.', { exact: true }).waitFor();
        }
        await shot('years');
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await openBookMenu();
        await click('2025');
        await top.getByText('Our first sketch.', { exact: true }).waitFor();
        assert.equal(await top.locator('.logbook-cover').count(), 0);
        await leave();
        await menu('Garden tour');
        await tour.locator('.tour-auth').waitFor();
        assert.equal(await tour.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
        await leave();
        await tour.waitFor({ state: 'detached' });
        assert.equal(await projects(), original);
        await page.locator('.garden-pet-crow').waitFor();
        await visible(2);
        await page.getByRole('button', { name: 'Project menu for Picture book', exact: true }).click();
        await page.locator('.garden-context-menu').waitFor();
        assert.doesNotMatch(await page.locator('.garden-context-menu').innerText(), /Project tools|Private notes/);
        await leave();
        assert.equal(await projects(), original);
        assert.doesNotMatch(await page.evaluate(() => JSON.stringify(window.garden.toGarden())), /red boots|Next time|Afternoons|first sketch|pencils/);
        const flower = id => page.locator('.garden-flower-part[data-item-id="' + id + '"]');
        const result = id => page.locator('.flowers-zone .garden-item[data-id="' + id + '"]');
        const resultMenu = async (id, label) => {
            await result(id).click({ button: 'right' });
            await page.locator('.garden-context-menu .garden-menu-label').getByText(label, { exact: true }).click();
        };
        const projectDate = async () => {
            await page.getByRole('button', { name: 'Project menu for Picture book', exact: true }).click();
            await page.locator('.garden-context-menu .garden-menu-label').getByText('Date and time', { exact: true }).click();
        };
        await projectDate();
        await top.getByLabel('Due date').fill('2026-12-10');
        await click('Save');
        await page.locator('.seed-content[data-due="2026-12-10"].is-overdue').waitFor();
        const task = page.locator('.garden-item[data-id="task-0"]');
        await task.click({ button: 'right' });
        await page.locator('.garden-context-menu .garden-menu-label').getByText('Date and time', { exact: true }).click();
        await top.getByLabel('Due date').fill('2026-12-20');
        await top.getByLabel('Time (optional)').fill('15:30');
        await click('Save');
        await page.locator('.garden-item[data-id="task-0"][data-due]').waitFor();
        assert.equal(await task.textContent(), 'Paint Pip the crow');
        assert.match(await task.getAttribute('title'), /Updated 12 Dec 2026/);
        assert.match(await task.getAttribute('data-date-label'), /15:30/);
        await flower('bell').waitFor();
        await resultMenu('bell', 'Press flower');
        assert.equal(await top.locator('select').count(), 0);
        const specimenButton = top.locator('.logbook-right[role="button"]');
        assert.equal(await specimenButton.getAttribute('aria-label'), 'Winter bell');
        await specimenButton.press('Enter');
        assert.equal(await specimenButton.getAttribute('aria-label'), 'First snowdrop');
        await click('Cancel');
        await leave();
        await flower('bell').waitFor();
        await resultMenu('bell', 'Harvest basket');
        await click('Add to basket');
        await flower('bell').waitFor();
        await click('Press flower');
        await top.getByLabel('Memory').fill('    ');
        assert.equal(await top.getByRole('button', { name: 'Press flower' }).isEnabled(), false);
        await page.keyboard.press('Control+Enter');
        await flower('bell').waitFor();
        await top.getByLabel('Memory').fill('The last bell in the snow.');
        await page.evaluate(() => {
            const write = Storage.prototype.setItem;
            Storage.prototype.setItem = function(key, value) {
                if (key.endsWith('/private/logbook')) {
                    Storage.prototype.setItem = write;
                    throw new DOMException('Storage full', 'QuotaExceededError');
                }
                return write.call(this, key, value);
            };
        });
        await click('Press flower');
        await click('Keep flower');
        await flower('bell').waitFor();
        await click('Press flower');
        await click('Press permanently');
        await top.getByRole('alert').waitFor();
        await flower('bell').waitFor();
        await click('Press flower');
        assert.equal(await top.getByRole('button', { name: 'Press permanently' }).evaluate(button => {
            button.click();
            return document.querySelector('.garden-plant-wrapper[data-project-id="plant-1"], .project-column[data-project-id="plant-1"]') === null;
        }), true);
        await top.getByText('The last bell in the snow.', { exact: true }).waitFor();
        await flower('bell').waitFor({ state: 'detached' });
        assert.equal(await flower('snowdrop').count(), 0);
        await leave();
        await shot('pressed');
        await result('bell').waitFor({ state: 'detached' });
        await page.reload();
        await visible(1);
        assert.match(await task.getAttribute('data-date-label'), /15:30/);
        await projectDate();
        assert.equal(await top.getByLabel('Due date').inputValue(), '2026-12-10');
        await click('Clear due date');
        await page.locator('.seed-content[data-due]').waitFor({ state: 'detached' });
        assert.equal(await flower('snowdrop').count(), 0);
        assert.equal(await flower('bell').count(), 0);
        assert.equal(await result('bell').count(), 0);
        await menu('Logbook');
        await top.getByText('The last bell in the snow.', { exact: true }).waitFor();
        await readerOnly();
        await openBookMenu();
        await bookMenu.getByRole('button', { name: /^Edit\b/ }).click();
        assert.equal(await top.getByLabel('Memory').inputValue(), 'The last bell in the snow.');
        assert.deepEqual(await top.getByRole('button').allTextContents(), ['×', '✓']);
        await shot('edit-entry');
        const memory = top.getByLabel('Memory');
        await memory.fill('An unsaved note.');
        if (width < 500) {
            const stage = top.locator('.logbook-stage');
            const swipe = { pointerType: 'touch', isPrimary: true, pointerId: 2, clientY: 320 };
            await stage.dispatchEvent('pointerdown', { ...swipe, clientX: 310 });
            await stage.dispatchEvent('pointerup', { ...swipe, clientX: 62 });
            await stage.locator('.show-flower').waitFor();
            await stage.locator('.logbook-right').tap();
            await stage.locator('.show-flower').waitFor({ state: 'detached' });
            assert.equal(await memory.inputValue(), 'An unsaved note.');
        }
        await click('Cancel');
        await top.getByText('The last bell in the snow.', { exact: true }).waitFor();
        await openBookMenu();
        await bookMenu.getByRole('button', { name: /^Edit\b/ }).click();
        await memory.fill('One bell left in the snow.');
        if (width < 500) await click('Done');
        else await page.keyboard.press('Control+Enter');
        await top.getByText('One bell left in the snow.', { exact: true }).waitFor();
        await openBookMenu();
        await click('Delete entry');
        await click('Confirm deletion');
        assert.equal(await flower('bell').count(), 0);
        await leave();
        await page.reload();
        await visible(1);
        assert.equal(JSON.parse(await projects()).length, 1);
        await menu('Logbook');
        await page.evaluate(() => window.garden.preparePrivateUser('test'));
        await page.locator('.modal-container').waitFor({ state: 'detached' });
        await page.locator('.auth-pill, .garden-files-button').first().click();
        await page.locator('.garden-context-menu').waitFor();
        assert.doesNotMatch(await page.locator('.garden-context-menu').innerText(), /Private notes|Logbook/);
        await leave();
        await page.evaluate(async () => {
            const app = window.garden;
            const key = app.store.key + '/user/test/garden/test';
            await app.useStore({ key, load: async () => app.toGarden(), save: async () => {} }, { reconcile: false });
        });
        await page.locator('.modal-container').waitFor({ state: 'detached' });
        await visible(1);
        await menu('Logbook');
        assert.equal(await top.locator('.logbook-notes, .logbook-menu').count(), 0);
        await leave();
        assert.deepEqual(errors, []);
        await page.close();
        console.log(width + 'px passed the tour, replay, reduced motion, sign-in before planting, Focus, rest, archive, yearly books, pressing, failed saves, reload, restore and garden isolation.');
    }
} finally {
    await browser?.close();
    await server?.close();
}
