// Run the dev-only workflows in a new, unsigned browser context. Never touch an account.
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
        await page.goto(new URL('/?snow', base).href);
        await page.waitForFunction(() => window.garden?.view);
        const tour = page.getByRole('dialog', { name: 'Garden tour' });
        await tour.waitFor();
        const snapshot = () => page.evaluate(() => JSON.stringify(window.garden.toGarden().projects));
        const sample = await snapshot();
        const tourAction = name => tour.getByRole('button', { name, exact: true }).click();
        const tourShot = async name => {
            if (!process.env.SCREENSHOTS) return;
            await tour.evaluate(async el => {
                await Promise.allSettled(el.getAnimations({ subtree: true })
                    .filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished));
            });
            await shot(name);
        };
        await tourShot('welcome');
        await tour.locator('.tour-next').dispatchEvent('keydown', { key: 'ArrowRight', isComposing: true });
        await tour.locator('.tour-next').dispatchEvent('keydown', { key: 'ArrowRight', repeat: true });
        assert.equal(await tour.locator('.tour-panel').getAttribute('data-step'), '0');
        if (width < 500) {
            const seed = await tour.locator('.tour-seed').boundingBox();
            await page.touchscreen.tap(seed.x + seed.width / 2, seed.y + seed.height / 2);
            await tour.getByRole('button', { name: 'Finish task' }).waitFor();
            const client = await page.context().newCDPSession(page);
            const swipe = async (target, dx, dy = 0) => {
                const box = await target.boundingBox();
                const x = box.x + box.width / 2, y = box.y + box.height / 2;
                const touch = (type, touchPoints) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
                await touch('touchStart', [{ x, y }]);
                await touch('touchMove', [{ x: x + dx, y: y + dy }]);
                await touch('touchEnd', []);
            };
            const copy = tour.locator('.tour-copy');
            const step = () => tour.locator('.tour-panel').getAttribute('data-step');
            await swipe(copy, -55, 96);
            assert.equal(await step(), '1', 'a vertical scroll does not advance the tour');
            await swipe(tour.locator('.tour-next'), -94);
            assert.equal(await step(), '1', 'dragging the mineral away from Stem is not a swipe');
            await swipe(copy, -94);
            assert.equal(await step(), '2');
            await swipe(copy, 94);
            assert.equal(await step(), '1');
            await client.detach();
        } else await tourAction('Try example');
        await tourShot('task');
        if (width > 500) {
            const task = await tour.getByRole('button', { name: 'Finish task' }).boundingBox();
            const target = await tour.locator('.tour-target').boundingBox();
            await page.mouse.move(task.x + task.width / 2, task.y + task.height / 2);
            await page.mouse.down();
            await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 14 });
            await page.mouse.up();
        } else await tourAction('Finish task');
        await tourAction('Add flower');
        await tourShot('bloom');
        if (width > 500) await tour.locator('.logbook-specimen').click({ button: 'right' });
        else await tourAction('Press flower');
        await tourShot('tour-book');
        await tourAction('Back');
        await page.keyboard.press('ArrowRight');
        await tourAction('Enter garden');
        await tour.waitFor({ state: 'detached' });
        assert.equal(await snapshot(), sample);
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
            if (['Private notes', 'Project archive', 'Seeds and drafts'].includes(name)) {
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
        await tourAction('Skip');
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
        assert.equal((await cover.locator('.modal-content').innerText()).trim(), '⋯');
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
        await gardenMenu.locator('.garden-menu-label:text-is("Private notes")').click();
        const draft = top.getByLabel('Private note', { exact: true });
        await draft.waitFor();
        const hints = top.getByLabel('Daily pebble hints');
        await hints.uncheck();
        await page.locator('.garden-pet-crow').waitFor();
        await hints.check();
        const privateText = 'Just for me.\nShe drew red boots on every bird.';
        await draft.fill(privateText);
        await draft.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true });
        await draft.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, repeat: true });
        assert.equal(await draft.inputValue(), privateText);
        await top.getByRole('checkbox', { name: 'Keep close', exact: true }).check();
        await top.getByLabel('Line to keep close').selectOption({ index: 1 });
        if (width < 500) await click('Save');
        else await draft.press('Meta+Enter');
        assert.equal(await draft.inputValue(), '');
        await draft.fill('An unpinned note.');
        await draft.press('Control+Enter');
        await top.getByText('An unpinned note.', { exact: true }).waitFor();
        await shot('journal');
        await click('Close');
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
            await page.getByRole('button', { name: 'More project options', exact: true }).click();
            await page.locator('.garden-context-menu .garden-menu-label:text-is("Project history")').click();
            await top.getByText('She drew red boots on every bird.', { exact: true }).waitFor();
            await top.getByText('More options', { exact: true }).click();
        };
        await history();
        await click('Rest project');
        await leave();
        await page.locator('.review-state').waitFor();
        await menu('Project archive');
        await top.locator('.review-list button').first().click();
        await top.getByText('She drew red boots on every bird.', { exact: true }).waitFor();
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
        await menu('Private notes');
        await draft.waitFor();
        assert.equal(await top.getByLabel('Journal project').count(), 0, 'single project uses a plain title');
        await click('Close');
        await page.getByRole('button', { name: '#family · Picture book (archived)' }).click();
        await top.getByText('She drew red boots on every bird.', { exact: true }).waitFor();
        await click('Press flower');
        await top.getByLabel('Memory').fill('Afternoons together.');
        await click('Press flower');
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
        await leave();
        await click('Restore project');
        await leave();
        await visible(2);
        await menu('Logbook');
        await top.getByText('Afternoons together.', { exact: true }).waitFor();
        await readerOnly();
        await openBookMenu();
        assert.equal(await bookMenu.getByRole('button', { name: '2026', exact: true }).count(), 0);
        const bookProject = bookMenu.getByRole('button', { name: 'Picture book', exact: true });
        await bookProject.click();
        if (!await bookMenu.isVisible()) await openBookMenu();
        assert.equal(await bookProject.getAttribute('aria-pressed'), 'true');
        await bookMenu.getByRole('button', { name: 'Press flower', exact: true }).click();
        await top.getByLabel('Memory').fill('Our first sketch.');
        await top.getByLabel('Entry date').fill('2025-11-02');
        await click('Press flower');
        await top.getByText('Our first sketch.', { exact: true }).waitFor();
        await readerOnly();
        await openBookMenu();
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
        await tourAction('Try example');
        assert.equal(await tour.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
        await leave();
        await tour.waitFor({ state: 'detached' });
        assert.equal(await projects(), original);
        await page.locator('.garden-pet-crow').waitFor();
        await visible(2);
        await page.getByRole('button', { name: 'Project menu for Picture book', exact: true }).click();
        await shot('tools-menu');
        await page.locator('.garden-context-menu .garden-menu-label:text-is("Project tools")').click();
        await click('Water');
        await top.getByLabel('What changed?').fill('We are using pencils.');
        await click('Record review');
        await page.locator('.garden-project-tools summary').filter({ hasText: 'More options' }).click();
        await click('Add a ring');
        await click('Add ring for 2026');
        await click('Water');
        await top.getByText('We are using pencils.', { exact: true }).waitFor();
        await leave();
        assert.equal(await projects(), original);
        assert.doesNotMatch(await page.evaluate(() => JSON.stringify(window.garden.toGarden())), /red boots|Next time|Afternoons|first sketch|pencils/);
        const flower = id => page.locator('.garden-flower-part[data-item-id="' + id + '"]');
        const result = id => page.locator('.flowers-zone .garden-item[data-id="' + id + '"]');
        const resultMenu = async (id, label) => {
            await result(id).click({ button: 'right' });
            await page.locator('.garden-context-menu .garden-menu-label').getByText(label, { exact: true }).click();
        };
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
        await top.getByRole('alert').waitFor();
        await flower('bell').waitFor();
        await click('Press flower');
        await top.getByText('The last bell in the snow.', { exact: true }).waitFor();
        await flower('bell').waitFor({ state: 'detached' });
        await flower('snowdrop').waitFor();
        await leave();
        await shot('pressed');
        assert.equal(await projects(), original);
        await page.reload();
        await visible(2);
        await flower('snowdrop').waitFor();
        assert.equal(await flower('bell').count(), 0);
        await resultMenu('bell', 'View pressed flower');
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
        await flower('bell').waitFor();
        await leave();
        await resultMenu('snowdrop', 'Press flower');
        await top.getByLabel('Memory').fill('First flower.');
        await click('Press flower');
        await flower('snowdrop').waitFor({ state: 'detached' });
        await flower('bell').waitFor();
        await leave();
        assert.equal(await projects(), original);
        await menu('Private notes');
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
        await flower('snowdrop').waitFor();
        await menu('Private notes');
        await draft.waitFor();
        assert.doesNotMatch(await top.innerText(), /red boots/);
        await click('Close');
        assert.deepEqual(errors, []);
        await page.close();
        console.log(width + 'px passed the tour, replay, reduced motion, sign-in before planting, Focus, rest, archive, yearly books, pressing, failed saves, reload, restore and garden isolation.');
    }
} finally {
    await browser?.close();
    await server?.close();
}
