import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { serve, gardenSource } from './desktop.mjs';

const database = '88888888-0000-4000-8000-000000000001';
const source = '88888888-0000-4000-8000-000000000002';
const id = '99999999-0000-4000-8000-000000000001';
const title = 'Rosemary';

// This fixture receives only the calls that would go to the local CLI.
function fixture() {
    const row = {
        id,
        parent: { data_source_id: source, database_id: database },
        properties: {
            'Botanical name': { type: 'title', title: [{ plain_text: title }] },
            Notes: { type: 'rich_text', value: 'Private notes' },
        },
    };
    const writes = [];
    const pages = gardenSource(source, async (method, path, body, filters) => {
        if (method === 'POST') {
            assert.equal(path, 'data_sources/' + source + '/query');
            assert.deepEqual(body.sorts, [{ timestamp: 'created_time', direction: 'ascending' }]);
            assert.deepEqual(filters, ['title']);
            return { results: [row], has_more: false };
        }
        assert.equal(path, 'pages/' + id);
        if (method === 'PATCH') {
            writes.push(body);
        }
        return row;
    });
    return { pages, writes, row };
}

test('the companion reads the bound source without editing any page', async () => {
    const { pages, writes, row } = fixture();
    const snapshot = await pages.list(100);
    assert.deepEqual(snapshot, { pages: [{ id, title }], hasMore: false, databaseId: database });
    row.parent.data_source_id = database;
    await assert.rejects(pages.list(100), /moved/);
    row.parent.data_source_id = source;
    row.in_trash = true;
    await assert.rejects(pages.list(100), /unavailable/);
    assert.deepEqual(writes, []);
});

test('the local window loads only its assets and follows edits from the signed-in connection', async t => {
    const { pages, row, writes } = fixture();
    const { server, url } = await serve(pages);
    t.after(() => server.close());
    const origin = new URL(url).origin;
    assert.equal(server.address().address, '127.0.0.1');
    assert.equal((await fetch(origin + '/')).status, 404);
    assert.equal((await fetch(url + 'desktop.mjs')).status, 404);
    assert.equal((await fetch(url + 'pages', {
        method: 'POST', headers: { origin: 'https://other.invalid', 'content-type': 'application/json' },
        body: JSON.stringify({ limit: 100 }),
    })).status, 403);
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    const cell = page.getByRole('link', { name: title });
    await cell.waitFor();
    assert.equal(await page.locator('input[type=checkbox], #task-list, #task-count').count(), 0);
    assert.equal((await fetch(url + 'done', {
        method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}',
    })).status, 404);
    await page.locator('summary').click();
    assert.equal(await page.getByRole('link', { name: 'Open in Notion' }).getAttribute('href'),
        'https://app.notion.com/p/' + database.replaceAll('-', ''));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.displayMode), 'dark');
    row.properties['Botanical name'].title[0].plain_text = 'Wild rosemary';
    await page.getByRole('button', { name: 'Refresh' }).click();
    await page.getByRole('link', { name: 'Wild rosemary' }).waitFor();
    assert.equal(await page.getByRole('link', { name: title, exact: true }).count(), 0);
    assert.equal(writes.length, 0);
    assert.deepEqual(errors, []);
});
