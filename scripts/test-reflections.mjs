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
        await page.evaluate(async () => {
            const app = window.garden;
            if (app.account) throw new Error('Tests require an anonymous garden');
            const cell = (id, content) => ({ id, content, isComplete: false });
            const projects = ['Picture book', 'Winter garden'].map((seed, order) => ({
                id: 'plant-' + order, name: seed, seed, order, plantType: 'plant_1', standby: false, hue: 0,
                tags: ['family'], roots: [cell('root-' + order, 'Draw together on Sundays')],
                minerals: [cell('task-' + order, 'Paint the owl')], flowers: [],
                stem: Array.from({ length: 5 }, (_, i) => cell('done-' + order + '-' + i, 'Drawing ' + i)),
            }));
            const garden = app.toGarden();
            garden.settings.petCrow = true;
            localStorage.setItem(app.store.key + '/private/shelter', JSON.stringify(new Date(2026, 10, 12, 12)));
            await app.replaceGarden({ ...garden, projects });
        });
        const menu = async name => {
            await page.locator('.auth-pill, .garden-files-button').first().click();
            await page.locator('.garden-context-menu .garden-menu-label').getByText(name, { exact: true }).click();
        };
        const top = page.locator('.modal-container').last();
        const click = async name => top.getByRole('button', { name, exact: true }).click();
        const leave = async () => { await page.keyboard.press('Escape'); };
        const pick = async name => top.locator('.review-choices button').filter({ hasText: name }).click();
        const visible = async count => page.waitForFunction(n => document.querySelectorAll('.project-column').length === n &&
            document.querySelectorAll('.garden-plant-wrapper').length === n && !document.querySelector('.garden-render-stage'), count);
        await visible(2);
        await page.locator('.pip-shelter[data-day="30"]').waitFor();
        await page.getByRole('button', { name: /^Pip the crow\./ }).waitFor();
        await page.locator('.project-link').waitFor();
        await shot('garden');
        const projects = () => page.evaluate(() => JSON.stringify(window.garden.toGarden().projects));
        const original = await projects();
        await menu('Pets');
        await top.getByRole('button', { name: 'Pip the crow, on' }).waitFor();
        await click('Journal');
        await click('Ask Pip');
        await top.getByText('What do you want to remember?').waitFor();
        await click('Just listen');
        await top.getByLabel('Private note').fill('Just for me.\nShe drew red boots on every bird.');
        await click('Preview');
        await top.getByRole('checkbox', { name: 'Keep close', exact: true }).check();
        await top.getByLabel('Line to keep close').selectOption({ index: 1 });
        await click('Save entry');
        await shot('journal');
        await click('Review');
        await top.getByText('She drew red boots on every bird.', { exact: true }).waitFor();
        await shot('review');
        await pick('Keep');
        await click('Paint the owl');
        await visible(1);
        assert.equal(await page.locator('.garden-pet-crow').count(), 0);
        await shot('focus');
        await page.locator('.review-focus').click();
        await visible(2);
        await menu('Review');
        await pick('Rest');
        await top.getByLabel('Return note').fill('Next time, mix the blue.');
        await click('Rest project');
        await pick('Skip');
        await leave();
        await page.locator('.review-state').waitFor();
        await menu('Project archive');
        await top.locator('.review-list button').first().click();
        await top.getByText('Next time, mix the blue.', { exact: true }).waitFor();
        await click('Resume project');
        await leave();
        await menu('Review');
        await pick('Compost');
        await click('Archive project');
        await pick('Skip');
        await leave();
        await visible(1);
        assert.equal(await projects(), original);
        await page.reload();
        await page.waitForFunction(() => window.garden?.view);
        await visible(1);
        await page.getByRole('button', { name: '#family · Picture book (archived)' }).click();
        await top.getByText('She drew red boots on every bird.', { exact: true }).waitFor();
        await click('Press flower');
        await top.getByLabel('Memory').fill('Afternoons together.');
        await click('Press flower');
        await top.getByText('Afternoons together.', { exact: true }).waitFor();
        await shot('spread');
        await leave();
        await click('Restore project');
        await leave();
        await visible(2);
        await menu('Logbook');
        await top.getByText('Afternoons together.', { exact: true }).waitFor();
        await click('Press flower');
        await top.getByLabel('Memory').fill('Our first sketch.');
        await top.getByLabel('Entry date').fill('2025-11-02');
        await click('Press flower');
        await top.getByText('Our first sketch.', { exact: true }).waitFor();
        await click('2026');
        await top.getByText('Afternoons together.', { exact: true }).waitFor();
        await top.locator('.logbook-cover').waitFor({ state: 'hidden' });
        if (width < 500) {
            await click('Flower');
            await top.locator('.show-flower .logbook-specimen img').first().waitFor();
            await click('Note');
        }
        await shot('years');
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await click('2025');
        await top.getByText('Our first sketch.', { exact: true }).waitFor();
        assert.equal(await top.locator('.logbook-cover').count(), 0);
        await leave();
        await visible(2);
        await page.getByRole('button', { name: 'Project menu for Picture book', exact: true }).click();
        await shot('tools-menu');
        await page.locator('.garden-context-menu .garden-menu-label:text-is("Project tools")').click();
        await click('Water');
        await top.getByLabel('What changed?').fill('We are using pencils.');
        await click('Record review');
        await click('Add a ring');
        await click('Add ring for 2026');
        await click('Water');
        await top.getByText('We are using pencils.', { exact: true }).waitFor();
        await leave();
        assert.equal(await projects(), original);
        assert.doesNotMatch(await page.evaluate(() => JSON.stringify(window.garden.toGarden())), /red boots|Next time|Afternoons|first sketch|pencils/);
        await menu('Pip');
        await page.evaluate(() => window.garden.preparePrivateUser('test'));
        await page.locator('.modal-container').waitFor({ state: 'detached' });
        await page.locator('.auth-pill, .garden-files-button').first().click();
        await page.locator('.garden-context-menu').waitFor();
        assert.doesNotMatch(await page.locator('.garden-context-menu').innerText(), /Private journal|Logbook/);
        await leave();
        await page.evaluate(async () => {
            const app = window.garden;
            const key = app.store.key + '/user/test/garden/test';
            await app.useStore({ key, load: async () => app.toGarden(), save: async () => {} }, { reconcile: false });
        });
        await page.locator('.modal-container').waitFor({ state: 'detached' });
        await menu('Pip');
        assert.doesNotMatch(await top.innerText(), /red boots/);
        await leave();
        assert.deepEqual(errors, []);
        await page.close();
        console.log(width + 'px passed Pip, Focus, rest, archive, reload, yearly books, restore, watering and garden isolation.');
    }
} finally {
    await browser?.close();
    await server?.close();
}
