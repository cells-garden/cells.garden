// Browser-only checks with a fresh local garden, even when run against dev.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const shots = '.design-staging/keys-shots';
const url = process.argv[2] || process.env.BASE_URL;
const server = url ? null : await createServer({ server: { host: '127.0.0.1', port: 5199, strictPort: true, hmr: false } });
let browser;

async function check(base, phone) {
    const device = phone ? 'phone' : 'desktop';
    const viewport = phone ? { width: 390, height: 844 } : { width: 1280, height: 850 };
    const page = await browser.newPage({ viewport, hasTouch: phone, isMobile: phone, serviceWorkers: 'block' });
    page.setDefaultTimeout(10000);
    await page.clock.setFixedTime(new Date(2026, 11, 12, 12));
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
        const request = new URL(route.request().url());
        return request.origin === base.origin && !request.pathname.startsWith('/api/') ? route.continue() : route.abort();
    });
    await page.goto(new URL('/garden/local', base).href);
    await page.waitForFunction(() => window.garden?.view);
    await page.evaluate(async () => {
        const app = window.garden;
        if (app.account) throw new Error('Tests require an anonymous garden');
        const cell = (id, content) => ({ id, content, isComplete: false });
        const projects = ['Picture book', 'Winter garden'].map((seed, order) => ({
            id: 'plant-' + order, name: seed, seed, order, plantType: 'plant_1', standby: false, hue: 0,
            tags: [order ? 'outdoors' : 'family'], description: order ? 'A trail of bulbs' : 'A walk in the moonlight',
            roots: [cell('root-' + order, order ? 'Bring winter indoors' : 'Draw together on Sundays')],
            minerals: order ? [cell('bulbs', 'Plant the snowdrops')] : [
                { ...cell('fox', 'Sketch the fox'), note: 'Try charcoal first' },
                cell('crow', 'Sketch Pip the crow'), cell('cover', 'Choose cover colours'),
            ],
            stem: Array.from({ length: 5 }, (_, i) => cell('done-' + order + '-' + i, (order ? 'Plan ' : 'Page ') + (i + 1))),
            flowers: [cell('flower-' + order, order ? 'First crocus' : 'A finished spread')],
        }));
        await app.replaceGarden({ ...app.toGarden(), projects });
        await document.fonts.ready;
    });

    const press = key => page.keyboard.press(key);
    const act = locator => phone ? locator.tap() : locator.click();
    const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const settled = async count => {
        await page.waitForFunction(n => document.querySelectorAll('.project-column').length === n
            && document.querySelectorAll('.garden-plant-wrapper').length === n
            && document.querySelector('.garden-item[data-id="crow"]') && !document.querySelector('.garden-render-stage'), count);
        await frame();
    };
    const shot = async (label, modal) => {
        await frame();
        const box = await modal.boundingBox();
        assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 1
            && box.y + box.height <= viewport.height + 1, JSON.stringify(box));
        assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'no horizontal overflow in ' + label);
        await page.screenshot({ path: join(shots, device + '-' + label + '.png'), animations: 'disabled' });
    };
    const close = async modal => {
        await press('Escape');
        await modal.waitFor({ state: 'detached' });
    };
    const board = () => page.evaluate(() => window.garden.toGarden().projects);
    const cell = id => page.locator('.garden-item[data-id="' + id + '"]');
    const selected = () => page.locator('.garden-item.is-selected').evaluateAll(nodes => nodes.map(n => n.dataset.id));
    const focused = el => el.evaluate(node => document.activeElement === node);
    await settled(2);
    const original = await board();

    const quick = page.locator('.garden-quick');
    const search = quick.getByRole('combobox', { name: 'Quick actions' });
    const options = quick.getByRole('option');
    const open = async key => {
        await press(key);
        await search.waitFor();
        assert.ok(await focused(search), 'search receives focus');
    };
    if (phone) {
        await page.locator('.auth-pill:visible, .garden-files-button:visible').first().tap();
        await page.locator('.garden-context-menu').waitFor();
        assert.equal(await page.locator('.garden-context-menu .garden-menu-label:text-is("Quick actions")').count(), 0);
        await press('Escape');
    }
    await open('Control+k');
    await shot('quick', quick);
    for (const otherText of ['moonlight', 'charcoal']) {
        await search.fill(otherText);
        assert.equal(await options.count(), 0, 'descriptions and notes stay out of search');
    }
    await search.fill('sketch');
    assert.equal(await options.count(), 2);
    await press('ArrowDown');
    const chosen = quick.locator('[aria-selected="true"]');
    assert.match(await chosen.textContent(), /Sketch Pip the crow/);
    assert.equal(await search.getAttribute('aria-activedescendant'), await chosen.getAttribute('id'));
    await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    await search.dispatchEvent('keydown', { key: 'Enter', repeat: true });
    await shot('results', quick);
    if (phone) await chosen.tap();
    else await press('Enter');
    await quick.waitFor({ state: 'detached' });
    await page.locator('.garden-item.is-selected[data-id="crow"]').waitFor();
    assert.deepEqual(await selected(), ['crow']);

    await cell('crow').focus();
    await open('/');
    await press('Tab');
    assert.ok(await focused(quick.locator('.modal-close-button')), 'Tab wraps inside the dialog');
    await press('Shift+Tab');
    assert.ok(await focused(search));
    await close(quick);
    assert.ok(await focused(cell('crow')), 'Esc restores the opener');

    await page.evaluate(() => window.garden.setTagHidden('outdoors', true));
    await settled(1);
    await open('Meta+k');
    for (const hidden of ['Winter garden', 'snowdrops', 'Pan view']) {
        await search.fill(hidden);
        assert.equal(await options.count(), 0, 'hidden titles cannot be searched');
    }
    await search.fill('picture book');
    assert.equal(await options.first().locator('span').textContent(), 'Picture book');
    await close(quick);
    await page.evaluate(() => window.garden.setTagHidden('outdoors', false));
    await settled(2);

    const guide = page.locator('.garden-controls');
    const tab = name => guide.getByRole('button', { name, exact: true });
    const preference = guide.getByRole('checkbox', { name: 'Single-key garden shortcuts' });
    await press('Shift+Slash');
    await guide.waitFor();
    assert.equal(await tab(phone ? 'Touch' : 'Keyboard').getAttribute('aria-pressed'), 'true');
    await shot('guide', guide);
    await act(tab('Touch'));
    await guide.getByText('Pinch', { exact: true }).first().waitFor();
    if (!phone) await shot('touch', guide);
    await act(tab('Keyboard'));
    await guide.getByText('Cell menu', { exact: true }).waitFor();
    if (phone) await shot('keyboard', guide);
    await preference.uncheck();
    await close(guide);
    await press('p');
    await press('g');
    assert.equal(await page.locator('.modal-container, .garden-pan-layer').count(), 0);
    await open('Control+k');
    assert.equal(await quick.locator('kbd').count(), 0);
    await search.fill('shortcuts');
    await press('Enter');
    await act(tab('Keyboard'));
    assert.equal(await preference.isChecked(), false);
    await preference.check();
    await close(guide);

    await cell('crow').click();
    await press('Shift+ArrowUp');
    assert.deepEqual(await selected(), ['fox', 'crow']);
    await press('Shift+ArrowDown');
    assert.deepEqual(await selected(), ['crow'], 'reverse direction shrinks the range');
    await press('Home');
    const column = page.locator('.project-column[data-project-id="plant-0"] .garden-item[data-id]');
    assert.deepEqual(await selected(), [await column.first().getAttribute('data-id')]);
    await press('End');
    assert.deepEqual(await selected(), [await column.last().getAttribute('data-id')]);
    await press('Shift+F10');
    const menu = page.locator('.garden-context-menu');
    await menu.waitFor();
    const first = await menu.locator('button:focus').textContent();
    await press('ArrowDown');
    assert.ok(await menu.evaluate(el => el.contains(document.activeElement)));
    assert.notEqual(await menu.locator('button:focus').textContent(), first);
    await press('Home');
    assert.equal(await menu.locator('button:focus').textContent(), first);
    await close(menu);
    assert.ok(await focused(column.last()), 'menu restores cell focus');

    await cell('bulbs').click();
    await press('j');
    await page.locator('.seed-content[data-id="plant-1"]:focus').waitFor();
    const tools = page.locator('.garden-project-tools');
    await cell('bulbs').click();
    await press('t');
    await tools.getByText('Winter garden', { exact: true }).waitFor();
    await press('ArrowRight');
    assert.ok(await focused(tools.getByRole('button', { name: 'Water' })));
    await press('Enter');
    const water = tools.locator('textarea');
    await water.fill('One new shoot');
    await water.press('Control+Enter');
    await tools.getByText('Winter garden', { exact: true }).waitFor();
    await tools.getByRole('button', { name: 'Water' }).click();
    await tools.getByText('One new shoot', { exact: true }).waitFor();
    await close(tools);
    await press('p');
    const pip = page.locator('.pip-composer');
    await pip.getByLabel('Message Pip').waitFor();
    await close(pip);
    await press('l');
    const book = page.locator('.garden-logbook');
    await book.waitFor();
    await close(book);
    await press('Shift+r');
    assert.equal(await page.locator('.modal-container').count(), 0);
    await cell('crow').click();
    await press('Shift+f');
    await settled(1);
    assert.equal(await page.evaluate(() => window.garden.focusId), 'plant-0');
    await open('Control+k');
    await search.fill('snowdrops');
    assert.equal(await options.count(), 0, 'Focus scopes the search');
    await close(quick);
    await press('Shift+f');
    await settled(2);

    await press('g');
    assert.equal(await page.locator('.garden-pan-toggle, .garden-pan-layer').count(), 0);
    await press('b');
    await page.locator('.garden-bottom-half').waitFor({ state: 'hidden' });
    await frame();
    const world = page.locator('.garden-world');
    const size = async () => (await world.boundingBox()).width;
    await press('0');
    const pane = await page.locator('.garden-canvas-viewport').boundingBox();
    const fit = await world.boundingBox();
    const fitted = fit.width;
    assert.ok(Math.abs(Math.max(fitted / pane.width, fit.height / pane.height) - 0.9) < 0.02);
    assert.ok(Math.abs(fit.x + fit.width / 2 - pane.x - pane.width / 2) < 2);
    assert.ok(Math.abs(fit.y + fit.height / 2 - pane.y - pane.height / 2) < 2);
    await press('Shift+Equal');
    const enlarged = await world.boundingBox();
    assert.ok(enlarged.width > fitted);
    const horizontal = enlarged.width > pane.width;
    await press(horizontal ? 'ArrowRight' : 'ArrowDown');
    const moved = await world.boundingBox();
    assert.ok(horizontal ? moved.x < enlarged.x : moved.y < enlarged.y);
    await press('-');
    assert.ok(await size() < enlarged.width);
    await press('0');
    assert.ok(Math.abs(await size() - fitted) < 1);
    await press('b');
    await page.locator('.garden-bottom-half').waitFor();
    await press('d');
    const toolbar = page.locator('.drawing-toolbar');
    await toolbar.locator('.is-active[aria-label="Drawing mode"]').waitFor();
    await press('e');
    await toolbar.locator('.is-active[aria-label="Eraser"]').waitFor();
    await close(toolbar);

    await cell('crow').click();
    await press('Enter');
    const editor = page.locator('.garden-item.is-editing');
    await editor.waitFor();
    await editor.dispatchEvent('keydown', { key: 'k', ctrlKey: true });
    await press('End');
    const keys = 'ptlgd/?';
    await page.keyboard.type(keys);
    assert.equal(await editor.textContent(), 'Sketch Pip the crow' + keys);
    assert.equal(await page.locator('.modal-container, .garden-pan-layer, .drawing-toolbar').count(), 0);
    for (const _ of keys) await press('Backspace');
    await press('Enter');
    await editor.waitFor({ state: 'hidden' });
    await press('Enter');
    await editor.waitFor();
    await page.keyboard.type('Unsaved words');
    await editor.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
    assert.ok(await editor.isVisible());
    await press('Escape');
    await editor.waitFor({ state: 'hidden' });
    assert.equal(await cell('crow').textContent(), 'Sketch Pip the crow');
    assert.deepEqual(await selected(), ['crow']);
    assert.deepEqual(await board(), original, 'navigation did not change the projects');
    assert.deepEqual(errors, []);
    await page.close();
    console.log(device + ' shortcuts, search, guide and editing passed.');
}

try {
    await mkdir(shots, { recursive: true });
    await server?.listen();
    const base = new URL(url || server.resolvedUrls.local[0]);
    browser = await chromium.launch();
    await check(base, false);
    await check(base, true);
} finally {
    await browser?.close();
    await server?.close();
}
