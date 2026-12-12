import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import worker from './src/index.ts';
import { watchTasks, setDone } from './blocks/garden/src/tasks.ts';

test('the Worker is scoped to reading and updating the bound task source', () => {
    const [capability] = worker.capabilities;
    assert.equal(capability._tag, 'custom_block');
    assert.equal(capability.key, 'garden');
    assert.equal(capability.config.source.path, './blocks/garden');
    const { manifest } = capability.config;
    assert.deepEqual(manifest.grants, [
        { action: 'page.read', resource: 'data_source:tasks' },
        { action: 'page.update', resource: 'data_source:tasks' },
    ]);
    assert.deepEqual(manifest.dataSources.tasks.properties, {
        title: { name: 'Task name', type: 'title' },
        done: { name: 'Done', type: 'checkbox' },
    });
});

test('the local dev shell sample matches the block and has both open and completed tasks', () => {
    const sample = JSON.parse(readFileSync(new URL('../fixtures/worker_tasks.json', import.meta.url), 'utf8'));
    assert.deepEqual(sample.schema, worker.capabilities[0].config.manifest.dataSources.tasks.properties);
    assert.equal(new Set(sample.rows.map(row => row.id)).size, sample.rows.length);
    assert(sample.rows.every(row => row.id && row.title.trim() && typeof row.done === 'boolean'));
    assert(sample.rows.some(row => row.done) && sample.rows.some(row => !row.done));
});

const binding = {
    status: 'success', type: 'available', getTitle: () => 'Herbs',
    getPropertyByKey: key => ({ type: key === 'title' ? 'title' : 'checkbox' }),
};

function localSource() {
    let sourceListener;
    let active = false;
    const queries = [];
    const snapshots = [];
    const source = {
        subscribe(listener) {
            active = true;
            sourceListener = listener;
            return () => { active = false; };
        },
        createQuery(args) {
            assert.deepEqual(args.sorts, [{ key: 'title', direction: 'ascending' }]);
            return {
                subscribe({ limit, onSnapshot }) {
                    const query = { limit, onSnapshot, stopped: false };
                    queries.push(query);
                    return () => { query.stopped = true; };
                },
            };
        },
    };
    const watcher = watchTasks(source, view => snapshots.push(view));
    return {
        watcher, queries,
        bind(state) { sourceListener(state); },
        get active() { return active; },
        get view() { return snapshots.at(-1); },
    };
}

function item(overrides = {}) {
    const properties = {
        title: { type: 'title', title: [{ plainText: 'Water ' }, { plainText: 'thyme' }] },
        done: { type: 'checkbox', checkbox: false },
        ...overrides,
    };
    const writes = [];
    const page = {
        target: { pageId: 'task-1' },
        async updateByKey(payload) {
            writes.push(payload);
            return { status: 'success' };
        },
    };
    return { page, writes, data: { getPropertyByKey: key => properties[key] } };
}

test('updates use the exact task reference and write only the Done checkbox on demand', async () => {
    const source = localSource();
    source.bind(binding);
    const task = item();
    const [query] = source.queries;
    query.onSnapshot({ status: 'success', items: [task], hasMore: false });
    assert.equal(source.view.source, 'Herbs');
    assert.deepEqual(source.view.tasks, [{ id: 'task-1', title: 'Water thyme', isComplete: false, page: task.page }]);
    source.bind({ ...binding, getTitle: () => 'Garden' });
    assert.equal(source.view.source, 'Garden');
    assert.equal(source.queries.length, 1);
    assert.deepEqual(task.writes, []);
    assert.equal((await setDone(source.view.tasks[0], true)).status, 'success');
    assert.deepEqual(task.writes, [{ properties: { done: { type: 'checkbox', checkbox: true } } }]);
    query.onSnapshot({ status: 'success', items: [item({ done: { type: 'checkbox', checkbox: true } })], hasMore: false });
    assert.equal(source.view.tasks[0].isComplete, true);
    source.watcher.destroy();
    assert.equal(query.stopped, true);
    assert.equal(source.active, false);
});

test('missing bindings and restricted or stale results never expose a previous task', () => {
    const source = localSource();
    source.bind({ status: 'success', type: 'not_bound' });
    assert.match(source.view.message, /Data access/);
    source.bind({ ...binding, getPropertyByKey: () => null });
    assert.equal(source.queries.length, 0);
    source.bind(binding);
    const [query] = source.queries;
    const snapshot = { status: 'success', items: [item()], hasMore: false };
    query.onSnapshot(snapshot);
    query.onSnapshot({ ...snapshot, status: 'error', error: { message: 'Read failed' } });
    assert.match(source.view.message, /Read failed/);
    assert.deepEqual(source.view.tasks, []);
    query.onSnapshot({ ...snapshot, items: [
        item({ done: { type: 'checkbox', checkbox: null, restricted: true } }),
        item({ title: { type: 'title', title: null, restricted: true } }),
    ] });
    assert.deepEqual(source.view.tasks, []);
    assert.match(source.view.message, /unavailable/);
    query.onSnapshot(snapshot);
    assert.equal(source.view.tasks.length, 1);
    source.bind({ status: 'success', type: 'unavailable' });
    query.onSnapshot(snapshot);
    assert.equal(query.stopped, true);
    assert.match(source.view.message, /read access/);
    assert.deepEqual(source.view.tasks, []);
    source.watcher.destroy();
});

test('larger queries release previous subscriptions and stop at the host limit', () => {
    const source = localSource();
    source.bind(binding);
    for (let i = 0; i < 10; i++) {
        const query = source.queries[i];
        assert.equal(query.limit, Math.min(100 * (i + 1), 999));
        query.onSnapshot({ status: 'success', items: [item()], hasMore: true });
        assert.equal(source.view.hasMore, i < 9);
        source.watcher.more();
        assert.equal(query.stopped, i < 9);
    }
    assert.equal(source.queries.length, 10);
    source.watcher.destroy();
});
