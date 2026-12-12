import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 5197 } });
let browser;
try {
    await server.listen();
    browser = await chromium.launch();
    const shots = process.env.SCREENSHOTS;
    if (shots) mkdirSync(shots, { recursive: true });
    for (const width of [1240, 390, 320]) {
        const page = await browser.newPage({ viewport: { width, height: width === 320 ? 568 : 844 }, hasTouch: width < 500, serviceWorkers: 'block' });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => {
            localStorage.setItem('cells.garden/v1', 'personal garden');
            localStorage.setItem('cells.garden/view/web', 'personal camera');
            localStorage.setItem('cells.garden/board', 'shown');
        });
        for (const [id, plants, entries] of [['timeline', 4, 324], ['five-years', 4, 678], ['ten-years', 1, 1265]]) {
            await page.goto(new URL(`/examples?example=${id}`, server.resolvedUrls.local[0]).href);
            await page.waitForFunction(() => window.garden?.view && document.querySelector('.auth-pill'));
            const data = await page.evaluate(() => {
                const app = window.garden;
                const plants = app.gardenData;
                const cells = plants.flatMap(plant => [...plant.stem, ...plant.flowers, ...plant.roots, ...plant.minerals]);
                return {
                    plants: plants.length, entries: cells.length,
                    sprites: cells.every(cell => !!app.assetManager.getImageUrlSync(cell.imagePath)),
                    parts: cells.length + plants.length - plants.filter(plant => plant.standby).reduce((n, plant) => n + plant.minerals.length, 0),
                    personal: localStorage.getItem('cells.garden/v1'), camera: localStorage.getItem('cells.garden/view/web'),
                };
            });
            assert.equal(data.plants, plants);
            assert.equal(data.entries, entries);
            assert(data.sprites);
            assert.equal(data.personal, 'personal garden');
            assert.equal(data.camera, 'personal camera');
            await page.waitForFunction(count => document.querySelectorAll('.garden-part').length === count, data.parts);
            const checkFrame = () => page.evaluate(() => {
                const frame = document.querySelector('.garden-canvas-viewport').getBoundingClientRect();
                const parts = [...document.querySelectorAll('.garden-part')].map(el => el.getBoundingClientRect());
                const seeds = [...document.querySelectorAll('.garden-seed-part')].map(el => el.getBoundingClientRect());
                const middle = (seeds[0].left + seeds.at(-1).right) / 2;
                return {
                    centered: Math.abs(middle - frame.left - frame.width / 2) < 2,
                    clipped: parts.filter(r => r.top < frame.top || r.bottom > frame.bottom || r.left < frame.left - 1 || r.right > frame.right + 1).length,
                    height: Math.round(seeds[0].top - Math.min(...parts.map(r => r.top))),
                };
            });
            const initial = await checkFrame();
            assert.ok(initial.centered && !initial.clipped && initial.height >= Math.min(250, width * 0.7), JSON.stringify({ width, id, initial }));
            await page.locator('.auth-pill').click();
            await page.getByRole('button', { name: 'Fit garden', exact: true }).click();
            assert.deepEqual(await checkFrame(), initial);
            if (shots) await page.screenshot({ path: `${shots}/${id}-${width}.png` });
            await page.getByRole('button', { name: 'Show the board', exact: true }).click();
            assert.equal(await page.locator('.garden-item').count(), entries);
            await page.getByRole('button', { name: 'Hide the board', exact: true }).click();
            assert.equal(await page.evaluate(() => localStorage.getItem('cells.garden/board')), 'shown');
            await page.evaluate(async () => {
                window.garden.gardenData[0].minerals[0].content = 'An example edit';
                await window.garden.saveGardenData();
            });
            await page.reload();
            await page.waitForFunction(() => window.garden?.gardenData[0]?.minerals[0]?.content === 'An example edit');
            console.log(`${width}px ${id}: ${plants} plants, ${entries} entries, sprites, local isolation and reload passed`);
        }
        assert.deepEqual(errors, []);
        await page.close();
    }
} finally {
    await browser?.close();
    await server.close();
}
