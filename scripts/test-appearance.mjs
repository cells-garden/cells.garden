import assert from 'node:assert/strict';

// Exercise the real picker on a small touch screen. Only our own fixture
// travels with the tests, with unsupported layout rules and external assets.
const sample = `
/* @settings
name: Ink
id: ink-palette
settings:
  - id: ink
    title: Lettering
    type: variable-themed-color
    format: hex
  - id: unrelated
    title: Other decorations
    type: variable-color
*/
@font-face { font-family: Example; src: url(https://theme.example.invalid/font); }
body { --font-interface-theme: Georgia, serif; --unrelated: red; }
.theme-dark {
    --paper: #112233;
    --ink: #eeddcc;
    --background-primary: var(--paper);
    --text-normal: var(--ink);
    --text-muted: var(--missing, #ccddcc);
    --background-secondary: url(https://theme.example.invalid/tracker);
}
.theme-light { --background-primary: #ffeedc; --ink: #123456; --text-normal: var(--ink); }
.auth-pill, .garden-canvas-viewport { display: none !important; }
`;

export async function checkAppearance(page, shot) {
    const modal = page.locator('.garden-appearance');
    const field = name => modal.getByLabel(name, { exact: true });
    const button = name => modal.getByRole('button', { name, exact: true });
    const board = page.locator('.garden-bottom-half');
    const background = () => board.evaluate(el => getComputedStyle(el).backgroundColor);
    const color = () => board.evaluate(el => getComputedStyle(el).color);
    const stored = () => page.evaluate(() => localStorage.getItem('cells.garden/appearance'));
    const open = async () => {
        if (await page.locator('.auth-pill').isVisible()) {
            await page.locator('.auth-pill').click();
            await page.locator('.garden-menu-label:text-is("Appearance")').click();
        } else await page.locator('.local-navigation button:text-is("Appearance")').click();
        await modal.waitFor();
    };
    const fits = async () => assert(await modal.evaluate(el =>
        el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), 'controls fit on a phone');
    const choose = async (label, name, css, message) => {
        await field(label).setInputFiles({ name, mimeType: 'text/css', buffer: Buffer.from(css) });
        await modal.getByRole('status').filter({ hasText: message }).waitFor();
        await fits();
    };
    const requests = [];
    page.on('request', req => { if (req.url().includes('theme.example.invalid')) requests.push(req.url()); });

    await board.waitFor();
    const original = await background();
    assert.equal(original, 'rgb(30, 30, 30)');
    await open();
    await field('Theme').selectOption('christmas');
    assert.equal(await background(), 'rgb(20, 33, 27)');
    assert.equal(await color(), 'rgb(239, 230, 211)');
    await fits();
    await shot(page, '23-appearance.png');
    await page.keyboard.press('Escape');
    assert.equal(await background(), original, 'Escape discards the preview');
    assert.equal(await stored(), null);
    await open();
    await field('Theme').selectOption('christmas');
    await button('Save').click();
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await background(), 'rgb(20, 33, 27)');
    await shot(page, '23a-themed-board.png');

    await open();
    await choose('Import theme', 'theme.css', sample, 'Previewing Ink');
    assert.equal(await background(), 'rgb(17, 34, 51)');
    assert.equal(await color(), 'rgb(238, 221, 204)');
    assert.match(await board.evaluate(el => getComputedStyle(el).fontFamily), /Georgia/);
    assert(await page.locator('.garden-canvas-viewport').isVisible(), 'selectors cannot hide the garden');
    assert.equal(await field('Other decorations').count(), 0, 'only UI color settings are offered');
    await field('Lettering').fill('#ccffff');
    await field('Lettering').dispatchEvent('change');
    assert.equal(await color(), 'rgb(204, 255, 255)');
    await field('Base color scheme').selectOption('light');
    assert.equal(await background(), 'rgb(255, 238, 220)');
    assert.equal(await color(), 'rgb(18, 52, 86)', 'color overrides are per scheme');
    await page.emulateMedia({ colorScheme: 'dark' });
    await field('Base color scheme').selectOption('system');
    assert.equal(await color(), 'rgb(204, 255, 255)');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(() => getComputedStyle(document.documentElement).colorScheme === 'light');
    assert.equal(await background(), 'rgb(255, 238, 220)');
    await field('Base color scheme').selectOption('dark');
    await button('Reset Lettering').click();
    assert.equal(await color(), 'rgb(238, 221, 204)');
    await field('Accent color').fill('#eeffcc');
    await field('Accent color').dispatchEvent('change');
    assert.equal(await button('Save').evaluate(el => getComputedStyle(el).color), 'rgb(0, 0, 0)');
    await button('Reset Accent color').click();
    await choose('Add CSS snippet', 'Sea.css', ':root { --ink: #abcdee; --text-normal: var(--ink); }', 'Previewing Sea');
    assert.equal(await color(), 'rgb(171, 205, 238)');
    await field('Use Sea').click();
    assert.equal(await color(), 'rgb(238, 221, 204)');
    await field('Use Sea').click();
    await button('Save').click();
    assert(!/example\.invalid|@font-face|\.auth-pill|unrelated/.test(await stored()), 'only safe theme variables persist');
    assert(!await page.evaluate(() => localStorage.getItem('cells.garden/v1')?.includes('ink-palette')));
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await color(), 'rgb(171, 205, 238)');
    await open();
    await button('Remove').click();
    assert.equal(await color(), 'rgb(238, 221, 204)');
    await choose('Import theme', 'empty.css', 'div { display: none; }', 'No supported colors');
    assert.equal(await background(), 'rgb(17, 34, 51)', 'failed import leaves the current theme alone');
    await button('Remove theme').click();
    assert.equal(await background(), original);
    await button('Cancel').click();
    assert.equal(await color(), 'rgb(171, 205, 238)', 'Cancel restores the installed library');
    await open();
    await button('Restore defaults').click();
    await button('Save').click();
    assert.equal(await background(), original);
    assert.deepEqual(requests, [], 'importing a theme never loads remote files');
    console.log('appearance: local preview, save, palettes, style settings, snippets and reset passed');
}
