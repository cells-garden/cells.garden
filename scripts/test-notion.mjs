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
            case 'updatePage': {
                const page = rows.find(row => row.id === m.target.pageId);
                if (window.deny) {
                    reply({ status: 'error', error: { code: 'permission_denied', message: 'Read only', isRetryable: false } });
                    break;
                }
                page.properties[1].checkbox = m.propertiesByKey.done.checkbox;
                if (window.concurrentEdit) {
                    // Report our change, then a later edit before confirming the request.
                    refresh();
                    const saved = structuredClone(page);
                    page.properties[1].checkbox = !page.properties[1].checkbox;
                    refresh();
                    reply({ page: saved });
                    break;
                }
                reply({ page });
                refresh();
                break;
            }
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
    await block.getByText('2 of 4 done').waitFor();
    await block.locator('.garden-stem-part').first().waitFor();
    await settle();
    assert.equal(await block.getByRole('checkbox').count(), 4);
    assert.equal(await block.locator('.garden-mineral-part').count(), 2);
    assert.equal(await block.locator('.kanban-scroll-container, .auth-pill').count(), 0);
    if (shots) await block.locator('#root').screenshot({ path: join(shots, 'notion-garden.png') });

    const opened = () => page.evaluate(() => window.messages.filter(m => m.type === 'openPage'));
    await block.getByRole('button', { name: fixture.tasks[0].title }).click();
    await page.waitForFunction(() => window.messages.some(m => m.type === 'openPage'));
    assert.equal((await opened())[0].target.pageId, fixture.tasks[0].id);
    const stem = block.locator('.garden-stem-part').first();
    const id = await stem.getAttribute('data-item-id');
    await stem.click();
    await page.waitForFunction(() => window.messages.filter(m => m.type === 'openPage').length === 2);
    assert.equal((await opened())[1].target.pageId, id);
    assert.equal((await opened())[1].mode, 'side_peek');

    const toggle = block.getByRole('checkbox', { name: fixture.tasks[0].title });
    await toggle.check();
    await block.getByText('3 of 4 done').waitFor();
    await block.locator('.garden-stem-part[data-item-id="' + fixture.tasks[0].id + '"]').waitFor();
    const changes = await page.evaluate(() => window.messages.filter(m => m.type === 'updatePage'));
    assert.equal(changes.length, 1);
    assert.deepEqual(changes[0].propertiesByKey, { done: { type: 'checkbox', checkbox: true } });
    assert.equal(changes[0].target.pageId, fixture.tasks[0].id);

    const previousWorld = await block.locator('.garden-world').elementHandle();
    await page.evaluate(() => { window.concurrentEdit = true; });
    await toggle.click();
    await page.waitForFunction(() => window.messages.filter(m => m.type === 'updatePage').length === 2);
    await block.getByRole('checkbox', { name: fixture.tasks[0].title, disabled: false }).waitFor();
    await block.getByText('3 of 4 done').waitFor();
    assert.equal(await toggle.isChecked(), true, 'the latest live update wins during a pending save');
    await page.evaluate(() => { window.concurrentEdit = false; });
    // The checkbox updates immediately. The garden batches both snapshots
    // into a redraw, so measure the replacement instead of the outgoing seed.
    await previousWorld.waitForElementState('hidden');
    await block.locator('.garden-seed-part').first().waitFor();

    await page.setViewportSize({ width: 320, height: 640 });
    await settle();
    await block.locator('#task-list').evaluate(list => list.scrollTop = 0);
    assert.equal(await block.locator('#root').evaluate(root => root.scrollWidth <= root.clientWidth), true);
    const seed = await block.locator('.garden-seed-part').first().boundingBox();
    assert.ok(seed && Math.abs(seed.x + seed.width / 2 - 160) < 3, 'The plant stays centered after resize.');
    if (shots) await block.locator('#root').screenshot({ path: join(shots, 'notion-phone.png') });
    await page.evaluate(() => { window.deny = true; });
    await toggle.click();
    await block.getByText('Could not update this task', { exact: false }).waitFor();
    assert.equal(await toggle.isChecked(), true, 'a denied edit rolls back to the last snapshot');
    await page.evaluate(() => window.bind('unavailable'));
    await block.getByText('You need read access', { exact: false }).waitFor();
    assert.equal(await block.locator('.garden-world, #task-list li').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Notion block passed. Confirmed binding, live rows, scene navigation, updates, mobile layout and denied access.');
} catch (error) {
    console.error(errors, await page.evaluate(() => window.messages));
    throw error;
} finally {
    await browser.close();
}
