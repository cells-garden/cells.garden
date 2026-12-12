import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const assets = fileURLToPath(new URL('../src/assets/', import.meta.url));
const patterns = join(assets, 'wallpaper');
const image = file => `url("data:image/png;base64,${readFileSync(file).toString('base64')}")`;

/** Drive the same local display controls in web, extension and plugin builds. */
export async function checkDisplaySettings(page, { plugin = false } = {}) {
    const garden = await page.locator('.auth-pill-label').innerText();
    const open = async () => {
        await page.locator('.auth-pill').click();
        await page.locator('.garden-menu-label:text-is("Settings")').click();
    };
    // Account startup can replace the whole board between locating and reading a
    // node. Resolve the selector and sample the live style in one browser turn.
    const css = async (selector, property) => {
        const value = await page.waitForFunction(([selector, property]) => {
            const el = document.querySelector(selector);
            return el && getComputedStyle(el)[property];
        }, [selector, property]);
        try { return await value.jsonValue(); }
        finally { await value.dispose(); }
    };
    const wallpaper = page.getByRole('combobox', { name: 'Wallpaper' });
    const background = () => css('.garden-canvas-viewport', 'backgroundImage');
    const contrast = page.getByRole('switch', { name: 'High contrast' });
    const ground = page.getByRole('slider', { name: 'Ground brightness' });
    const plant = page.getByRole('slider', { name: 'Plant brightness' });
    const checkValues = async () => {
        assert.equal(await background(), 'none');
        assert.equal(await css('.garden-ground-layer', 'filter'), 'brightness(0.85)');
        assert.equal(await css('.garden-plant-wrapper', 'filter'), 'brightness(1.15)');
        assert.equal(await css('.garden-bottom-half', 'color'), 'rgb(255, 255, 255)');
        assert.equal(await css('.garden-bottom-half', 'backgroundColor'), 'rgb(0, 0, 0)');
    };
    await open();
    assert.equal(await wallpaper.inputValue(), 'void_tile.png');
    assert.equal(await background(), image(join(assets, 'void_tile.png')));
    assert.equal(await contrast.getAttribute('aria-checked'), 'false');
    assert.equal(await ground.inputValue(), '100');
    assert.equal(await plant.inputValue(), '100');
    for (const file of existsSync(patterns) ? readdirSync(patterns) : []) {
        if (!/\.png$/i.test(file) || file === 'void_tile.png') continue;
        const label = file.slice(0, -4).replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
        await wallpaper.selectOption({ label });
        assert.equal(await background(), image(join(patterns, file)), file + ' renders at original quality');
    }
    await wallpaper.selectOption('none');
    await contrast.press('Space');
    assert.equal(await contrast.getAttribute('aria-checked'), 'true');
    assert.equal(await contrast.evaluate(el => getComputedStyle(el).outlineWidth), '3px');
    await ground.press('Home');
    await plant.press('End');
    await checkValues();
    if (plugin) {
        await page.waitForFunction(() => window.__pluginData.local['cells.garden/plant-brightness'] === '115');
        assert.equal(await page.evaluate(() => window.__pluginData.local['cells.garden/wallpaper']), 'none');
    } else {
        await page.reload({ waitUntil: 'load' });
        // The signed-in garden replaces the local one on startup.
        await page.waitForFunction(label => document.querySelector('.auth-pill-label')?.innerText === label, garden);
        await page.waitForSelector('.garden-plant-wrapper', { state: 'attached' });
        await checkValues();
        await open();
    }
    assert.equal(await wallpaper.inputValue(), 'none');
    await wallpaper.selectOption('void_tile.png');
    await contrast.click();
    await page.getByRole('button', { name: 'Reset ground brightness' }).click();
    await page.getByRole('button', { name: 'Reset plant brightness' }).click();
    assert.equal(await background(), image(join(assets, 'void_tile.png')));
    assert.equal(await css('.garden-ground-layer', 'filter'), 'none');
    assert.equal(await css('.garden-plant-wrapper', 'filter'), 'none');
    assert.equal(await page.locator('html[data-garden-high-contrast]').count(), 0);
    await page.keyboard.press('Escape');
    console.log('Display settings: wallpaper, contrast, keyboard focus, brightness limits and reset passed');
}
