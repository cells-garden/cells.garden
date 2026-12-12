import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { serve, taskSource } from './desktop.mjs';

const database = '88888888-0000-4000-8000-000000000001';
const source = '88888888-0000-4000-8000-000000000002';
const id = '99999999-0000-4000-8000-000000000001';
const title = 'Water the seedlings';

// This fixture receives only the calls that would go to the local CLI.
function fixture() {
    const row = {
        id,
        parent: { data_source_id: source, database_id: database },
        properties: {
            'Task name': { type: 'title', title: [{ plain_text: title }] },
            Done: { type: 'checkbox', checkbox: false },
            Notes: { type: 'rich_text', value: 'Private notes' },
        },
    };
    const writes = [];
    const tasks = taskSource(source, async (method, path, body, filters) => {
        if (method === 'POST') {
            assert.equal(path, 'data_sources/' + source + '/query');
            assert.deepEqual(filters, ['title', 'Done']);
            return { results: [row], has_more: false };
        }
        assert.equal(path, 'pages/' + id);
        if (method === 'PATCH') {
            writes.push(body);
            row.properties.Done.checkbox = body.properties.Done.checkbox;
        }
        return row;
    });
    return { tasks, writes, row };
}

test('the local garden checks source membership again before changing only Done', async () => {
    const { tasks, writes, row } = fixture();
    const update = { id, previous: false, done: true };
    await assert.rejects(tasks.change(update), RangeError);
    const snapshot = await tasks.list(100);
    assert.deepEqual(snapshot, { tasks: [{ id, title, isComplete: false }], hasMore: false, databaseId: database });
    await assert.rejects(tasks.change({ ...update, id: database }), RangeError);
    row.parent.data_source_id = database;
    await assert.rejects(tasks.change(update), /moved/);
    row.parent.data_source_id = source;
    row.in_trash = true;
    await assert.rejects(tasks.change(update), /unavailable/);
    row.in_trash = false;
    await tasks.change(update);
    await tasks.change(update);
    assert.deepEqual(writes, [{ properties: { Done: { checkbox: true } } }]);
});

test('the local window loads only its assets and uses the signed-in connection for task edits', async t => {
    const { tasks, row, writes } = fixture();
    const { server, url } = await serve(tasks);
    t.after(() => server.close());
    const origin = new URL(url).origin;
    assert.equal(server.address().address, '127.0.0.1');
    assert.equal((await fetch(origin + '/')).status, 404);
    assert.equal((await fetch(url + 'desktop.mjs')).status, 404);
    assert.equal((await fetch(url + 'tasks', {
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
    const checkbox = page.getByRole('checkbox', { name: title });
    await page.getByText('0 of 1 done').waitFor();
    await page.locator('.garden-part').first().waitFor();
    assert.equal(await page.getByRole('link', { name: 'Open in Notion' }).getAttribute('href'),
        'https://app.notion.com/p/' + database.replaceAll('-', ''));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.displayMode), 'dark');
    await checkbox.check();
    await page.getByText('1 of 1 done').waitFor();
    assert.equal(writes.length, 1);
    row.properties.Done.checkbox = false;
    await page.getByRole('button', { name: 'Refresh' }).click();
    await page.getByText('0 of 1 done').waitFor();
    assert.equal(await checkbox.isChecked(), false);
    assert.equal(writes.length, 1, 'a refresh never writes a checkbox');
    assert.deepEqual(errors, []);
});
