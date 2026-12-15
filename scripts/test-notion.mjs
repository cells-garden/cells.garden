// Load the production block and its real SDK in an iframe. Only the parent
// is simulated. No Notion account, network access or workspace is involved.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import worker from '../notion/block/src/index.ts';

const dist = new URL('../notion/block/blocks/garden/dist/', import.meta.url);
const fixture = JSON.parse(readFileSync(new URL('../notion/fixtures/tasks.notion.json', import.meta.url)));
const origin = 'http://127.0.0.1:4176';
const files = new Map([['/block', new URL('index.html', dist)]]);
for (const name of readdirSync(new URL('assets/', dist))) files.set('/assets/' + name, new URL('assets/' + name, dist));
const shots = process.env.SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

function host({ manifest, fixture }) {
    const frame = document.querySelector('iframe');
    const messages = window.messages = [];
    const send = message => frame.contentWindow.postMessage(message, location.origin);
    const dataSource = {
        title: fixture.source.title,
        properties: [
            { id: 'title', key: 'title', type: 'title', name: 'Name' },
            { id: 'check', key: 'done', type: 'checkbox', name: 'Completed' },
        ],
    };
    const rows = fixture.tasks.map(task => ({
        object: 'page', id: task.id, is_archived: false, in_trash: false,
        parent: { type: 'data_source_key', key: 'tasks' },
        properties: [
            { id: 'title', key: 'title', type: 'title', title: [{ type: 'text', plain_text: task.title, text: { content: task.title } }] },
            { id: 'check', key: 'done', type: 'checkbox', checkbox: task.isComplete },
        ],
    }));
    let sourceId, subscriptionId;
    window.bind = status => send({
        type: 'dataSourceSnapshotChanged', requestId: sourceId, status,
        ...(status === 'available' ? { dataSource } : {}),
    });
    const refresh = () => send({ type: 'queryDataSourceResult', status: 'success', subscriptionId, items: rows, hasMore: false });
    window.completeInNotion = id => {
        rows.find(row => row.id === id).properties[1].checkbox = true;
        refresh();
    };
    window.addEventListener('message', event => {
        if (event.source !== frame.contentWindow) return;
        const m = event.data;
        messages.push(m);
        const reply = result => send({ type: m.type + 'Result', requestId: m.requestId, status: 'success', ...result });
        switch (m.type) {
            case 'connect':
                reply({ protocolVersion: m.supportedProtocolVersions[0] });
                send({
                    type: 'init', requestId: 'offline-preview', manifest,
                    instance: { type: 'block', blockId: fixture.source.id },
                    preferences: { theme: 'light', contrastMode: 'standard' },
                });
                break;
            case 'subscribeToDataSource':
                sourceId = m.requestId;
                reply();
                window.bind('not_bound');
                break;
            case 'queryDataSource':
                subscriptionId = m.subscriptionId;
                refresh();
                break;
            case 'openPage':
                reply();
                break;
            case 'updatePage':
                throw new Error('The garden cannot edit a Notion page');
        }
    });
    frame.src = '/block';
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 720, height: 640 } });
page.setDefaultTimeout(6000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
});
await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) {
        if (url.pathname === '/') return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><body style="margin:0"><iframe style="border:0;width:100%;height:100vh"></iframe></body>',
        });
        if (files.has(url.pathname)) return route.fulfill({ path: fileURLToPath(files.get(url.pathname)) });
    }
    errors.push('Unexpected request to ' + url.origin);
    return route.abort();
});

const block = page.frameLocator('iframe');
// The shared scene restores the camera two frames after a mount or resize.
const settle = () => block.locator('.garden-world').evaluate(() =>
    new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
try {
    await page.goto(origin);
    await page.evaluate(host, { manifest: worker.capabilities[0].config.manifest, fixture });
    await block.getByText('Open Data access', { exact: false }).waitFor();
    await page.evaluate(() => window.bind('available'));
    await block.getByRole('link', { name: fixture.tasks[0].title }).waitFor();
    await block.locator('.garden-stem-part').first().waitFor();
    await settle();
    assert.equal(await block.locator('input[type=checkbox], #task-list, #task-count').count(), 0);
    assert.equal(await block.getByRole('link').count(), 4);
    assert.equal(await block.locator('.garden-mineral-part').count(), 2);
    assert.equal(await block.locator('.kanban-scroll-container, .auth-pill').count(), 0);
    if (shots) await block.locator('#root').screenshot({ path: join(shots, 'notion-garden.png') });

    const opened = () => page.evaluate(() => window.messages.filter(m => m.type === 'openPage'));
    await block.getByRole('link', { name: fixture.tasks[0].title }).press('Enter');
    await page.waitForFunction(() => window.messages.some(m => m.type === 'openPage'));
    assert.equal((await opened())[0].target.pageId, fixture.tasks[0].id);
    const stem = block.locator('.garden-stem-part').first();
    const id = await stem.getAttribute('data-item-id');
    await stem.click();
    await page.waitForFunction(() => window.messages.filter(m => m.type === 'openPage').length === 2);
    assert.equal((await opened())[1].target.pageId, id);
    assert.equal((await opened())[1].mode, 'side_peek');

    await page.evaluate(id => window.completeInNotion(id), fixture.tasks[0].id);
    await block.locator('.garden-stem-part[data-item-id="' + fixture.tasks[0].id + '"]').waitFor();
    assert.equal(await page.evaluate(() => window.messages.some(m => m.type === 'updatePage')), false);
    await settle();
    if (shots) await block.locator('#root').screenshot({ path: join(shots, 'notion-checked.png') });
    await page.setViewportSize({ width: 320, height: 640 });
    await settle();
    assert.equal(await block.locator('#root').evaluate(root => root.scrollWidth <= root.clientWidth), true);
    const seed = await block.locator('.garden-seed-part').first().boundingBox();
    assert.ok(seed && Math.abs(seed.x + seed.width / 2 - 160) < 3, 'The plant stays centered after resize.');
    if (shots) await block.locator('#root').screenshot({ path: join(shots, 'notion-phone.png') });
    await page.evaluate(() => window.bind('unavailable'));
    await block.getByText('You need read access', { exact: false }).waitFor();
    assert.equal(await block.locator('.garden-world, .garden-part[role=link]').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Notion block passed. Confirmed binding, live rows, cell links, read-only refresh, mobile layout and denied access.');
} catch (error) {
    console.error(errors, await page.evaluate(() => window.messages));
    throw error;
} finally {
    await browser.close();
}
