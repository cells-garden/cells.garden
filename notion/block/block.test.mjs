import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import worker from './src/index.ts';
import { watchPages } from './blocks/garden/src/pages.ts';

test('the Worker can only read the bound source', () => {
    const [capability] = worker.capabilities;
    assert.equal(capability._tag, 'custom_block');
    assert.equal(capability.key, 'garden');
    assert.equal(capability.config.source.path, './blocks/garden');
    const { manifest } = capability.config;
    assert.deepEqual(manifest.grants, [
        { action: 'page.read', resource: 'data_source:garden' },
    ]);
    assert.deepEqual(manifest.dataSources.garden.properties, {
        title: { name: 'Name', type: 'title' },
    });
});

test('the local garden binds just the title of each page', () => {
    const sample = JSON.parse(readFileSync(new URL('../fixtures/worker_garden.json', import.meta.url), 'utf8'));
    assert.deepEqual(sample.schema, worker.capabilities[0].config.manifest.dataSources.garden.properties);
    assert.equal(new Set(sample.rows.map(row => row.id)).size, sample.rows.length);
    assert(sample.rows.every(row => row.id && row.title.trim() && Object.keys(row).length === 2));
});

const binding = {
    status: 'success', type: 'available', getTitle: () => 'Herbs',
    getPropertyByKey: key => key === 'title' ? { type: 'title' } : undefined,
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
    const watcher = watchPages(source, view => snapshots.push(view));
    return {
        watcher, queries,
        bind(state) { sourceListener(state); },
        get active() { return active; },
        get view() { return snapshots.at(-1); },
    };
}

function item(overrides = {}) {
    const properties = {
        title: { type: 'title', title: [{ plainText: 'Lemon ' }, { plainText: 'thyme' }] },
        ...overrides,
    };
    const writes = [];
    const page = {
        target: { pageId: 'entry-1' },
        async updateByKey(payload) {
            writes.push(payload);
            return { status: 'success' };
        },
    };
    return { page, writes, data: { getPropertyByKey: key => properties[key] } };
}

test('page references stay intact and changes in Notion update the garden without writes', async () => {
    const source = localSource();
    source.bind(binding);
    const entry = item();
    const [query] = source.queries;
    query.onSnapshot({ status: 'success', items: [entry], hasMore: false });
    assert.equal(source.view.source, 'Herbs');
    assert.deepEqual(source.view.pages, [{ id: 'entry-1', title: 'Lemon thyme', page: entry.page }]);
    source.bind({ ...binding, getTitle: () => 'Garden' });
    assert.equal(source.view.source, 'Garden');
    assert.equal(source.queries.length, 1);
    assert.deepEqual(entry.writes, []);
    query.onSnapshot({ status: 'success', items: [item({ title: { type: 'title', title: [] } })], hasMore: false });
    assert.equal(source.view.pages[0].title, 'Untitled page');
    assert.deepEqual(entry.writes, []);
    source.watcher.destroy();
    assert.equal(query.stopped, true);
    assert.equal(source.active, false);
});

test('missing bindings and restricted or stale results never expose a previous page', () => {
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
    assert.deepEqual(source.view.pages, []);
    query.onSnapshot({ ...snapshot, items: [
        item({ title: undefined }),
        item({ title: { type: 'title', title: null, restricted: true } }),
    ] });
    assert.deepEqual(source.view.pages, []);
    assert.match(source.view.message, /unavailable/);
    query.onSnapshot(snapshot);
    assert.equal(source.view.pages.length, 1);
    source.bind({ status: 'success', type: 'unavailable' });
    query.onSnapshot(snapshot);
    assert.equal(query.stopped, true);
    assert.match(source.view.message, /read access/);
    assert.deepEqual(source.view.pages, []);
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
