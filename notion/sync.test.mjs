import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { fromCSV, fromNotion } from './sync.mjs';

const directory = fileURLToPath(new URL('.', import.meta.url));
const csv = readFileSync(join(directory, 'fixtures/tasks.csv'), 'utf8');
const example = JSON.parse(readFileSync(join(directory, 'fixtures/tasks.notion.json'), 'utf8'));
const id = example.source.id;
const database = '77777777-0000-4000-8000-000000000001';
const options = { 'data-source': id, layer: 'Layer', name: 'Herbs' };
const source = {
    id, object: 'data_source', title: [{ plain_text: 'Herbs' }],
    properties: {
        Task: { type: 'title', id: 'title' },
        'Work state': { type: 'status', status: { groups: [{ name: 'Complete', option_ids: ['shipped'] }] } },
        Layer: { type: 'select' },
        Notes: { type: 'rich_text' },
    },
};

function page(task) {
    return {
        object: 'page', id: task.id, url: 'https://example.org/secret', properties: {
            Task: { type: 'title', title: [{ plain_text: task.title.slice(0, 4) }, { plain_text: task.title.slice(4) }] },
            'Work state': { type: 'status', status: task.isComplete ? { id: 'shipped', name: 'Released' } : { id: 'todo', name: 'Next' } },
            Layer: { type: 'select', select: ['roots', 'flowers'].includes(task.layer) ? { name: task.layer } : null },
            Notes: { type: 'rich_text', rich_text: [{ plain_text: 'This must stay private' }] },
        },
    };
}

const list = (...results) => ({ object: 'list', results, has_more: false, next_cursor: null });
const cursor = 'opaque:page / +2';
const next = { ...list(page(example.tasks[0])), has_more: true, next_cursor: cursor };

function mock(...replies) {
    const calls = [];
    const request = async (url, init) => {
        calls.push({ url: new URL(url), ...init });
        const reply = replies.shift();
        return reply instanceof Response ? reply : Response.json(reply);
    };
    return { calls, request };
}

test('reads only metadata and selected task fields, using opaque cursors and native status groups', async () => {
    const { request, calls } = mock(
        { data_sources: [{ id, name: 'Herbs' }] }, source, next,
        list(...example.tasks.slice(1).map(page), { object: 'page', in_trash: true }, { object: 'page', is_archived: true }),
    );
    const link = 'https://app.notion.com/p/Tasks-' + database.replaceAll('-', '') + '?v=' + id;
    const result = await fromNotion({ database: link, layer: 'Layer' }, 'offline-test', request);
    assert.deepEqual(result, example);
    assert.deepEqual(calls.map(c => [c.method, c.url.pathname]), [
        ['GET', '/v1/databases/' + database],
        ['GET', '/v1/data_sources/' + id],
        ['POST', '/v1/data_sources/' + id + '/query'],
        ['POST', '/v1/data_sources/' + id + '/query'],
    ]);
    for (const call of calls) {
        assert.equal(call.url.origin, 'https://api.notion.com');
        assert.equal(call.redirect, 'error');
        assert.equal(call.headers.Authorization, 'Bearer offline-test');
        assert.equal(call.headers['Notion-Version'], '2026-12-01');
    }
    assert.deepEqual(calls[2].url.searchParams.getAll('filter_properties'), ['title', 'Work state', 'Layer']);
    assert.deepEqual(JSON.parse(calls[2].body), { result_type: 'page', page_size: 100 });
    assert.equal(JSON.parse(calls[3].body).start_cursor, cursor);
});

test('direct source, checkbox and renamed task keep a stable identity', async () => {
    const properties = { Task: source.properties.Task, Done: { type: 'checkbox' } };
    const task = page(example.tasks[0]);
    task.properties.Done = { type: 'checkbox', checkbox: true };
    const { request } = mock({ ...source, properties }, list(task));
    const data = await fromNotion({ 'data-source': id }, 'offline-test', request);
    assert.deepEqual(data.tasks, [{ ...example.tasks[0], isComplete: true, layer: 'stem' }]);
});

test('rejects ambiguous choices, missing access, partial results and unexpected IDs', async () => {
    const read = (...responses) => fromNotion(options, 'offline-test', mock(...responses).request);
    const multi = mock({ data_sources: [{ id }, { id: database }] });
    await assert.rejects(fromNotion({ database }, 'offline-test', multi.request), /Choose one source/);
    assert.equal(multi.calls.length, 1);
    await assert.rejects(read(new Response('private response', { status: 404 })), /^Error: Notion returned HTTP 404\. Check the ID and share the original database with the connection\.$/);
    await assert.rejects(read({ ...source, id: database }), /active data source/);
    await assert.rejects(read(source, { ...next, request_status: { type: 'incomplete' } }), /truncated/);
    await assert.rejects(read(source, next, next), /complete list/);
    await assert.rejects(read(source, next, list(page(example.tasks[0]))), /Duplicate/);
    await assert.rejects(read(source, list()), /No active tasks/);
    const bad = mock();
    await assert.rejects(fromNotion({ database: 'https://notion.so.example.org/' + id }, 'offline-test', bad.request), /database ID/);
    await assert.rejects(fromNotion(options, '', bad.request), /NOTION_TOKEN/);
    assert.equal(bad.calls.length, 0);
});

test('retries temporary throttling with the supplied delay', async () => {
    const retry = status => new Response('', { status, headers: { 'Retry-After': '4' } });
    const delays = [];
    const { request } = mock(retry(429), source, retry(529), list(page(example.tasks[0])));
    const data = await fromNotion(options, 'offline-test', request, async ms => delays.push(ms));
    assert.deepEqual(data.tasks, [example.tasks[0]]);
    assert.deepEqual(delays, [4000, 4000]);
});

test('CSV supports quoted commas, newlines, a BOM, custom labels and stable IDs after renames', () => {
    assert.deepEqual(fromCSV('\uFEFF' + csv.replace(/\r?\n/g, '\r\n'), options), example);
    const renamed = fromCSV(csv.replace('Why we grow,Open', 'New title,Held'), { ...options, done: ['Held'] });
    assert.deepEqual(renamed.tasks[2], { ...example.tasks[2], title: 'New title', isComplete: true });
    assert.equal(renamed.tasks[1].isComplete, false);
});

test('CSV fails closed on ambiguous, invalid, oversized or incomplete records', () => {
    const read = text => fromCSV(text, options);
    assert.throws(() => read(csv.replace('Page ID', 'ID')), /Missing CSV column/);
    assert.throws(() => read(csv.replace('Page ID', 'Name')), /distinct/);
    assert.throws(() => read(csv.replace(example.tasks[0].id, '')), /UUID/);
    assert.throws(() => read(csv.replace('Roots', 'Unknown')), /Unknown layer/);
    assert.throws(() => read(csv.replace('Why we grow', 'x'.repeat(2001))), /2,000|2000/);
    assert.throws(() => read(csv + '\nwrong,length'), /column count/);
    assert.throws(() => read(csv + '\n"unclosed'), /Unclosed quote/);
    assert.throws(() => read(csv.replace('First harvest', 'First"harvest')), /Unexpected quote/);
});

test('offline command writes a single importable snapshot and refuses to overwrite', () => {
    const dir = mkdtempSync(join(directory, 'test-output-'));
    const output = join(dir, 'herbs.notion.json');
    const run = () => spawnSync(process.execPath, [
        'sync.mjs', '--csv', 'fixtures/tasks.csv', '--data-source', id, '--name', 'Herbs', '--layer', 'Layer', '--out', output,
    ], { cwd: directory, encoding: 'utf8', env: {} });
    try {
        const first = run();
        assert.equal(first.status, 0, first.stderr);
        assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), example);
        const again = run();
        assert.equal(again.status, 1);
        assert.match(again.stderr, /File exists/);
        assert.deepEqual(readdirSync(dir), ['herbs.notion.json']);
    } finally {
        if (readdirSync(dir).includes('herbs.notion.json')) unlinkSync(output);
        rmdirSync(dir);
    }
});
