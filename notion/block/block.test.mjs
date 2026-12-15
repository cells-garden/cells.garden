import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import worker from './src/index.ts';
import { watchPages } from './blocks/garden/src/pages.ts';
import { pageOrder, plantPages } from './blocks/garden/src/layout.ts';

test('the eleven plant species repeat predictably and stems grow away from the seed', () => {
    const pages = Array.from({ length: 112 }, (_, slot) => ({ id: 'p' + slot, title: 'Same title', slot }));
    const layout = rows => plantPages(pageOrder()(rows), 0, (species, level) => species + '/' + level, id => id);
    const plants = layout([...pages].reverse());
    assert.equal(plants.length, 12);
    assert.equal(new Set(plants.map(p => p.plantType)).size, 11);
    assert.equal(plants[0].plantType, plants[11].plantType);
    assert.deepEqual(plants[0].stem.map(item => item.id), ['p8', 'p6', 'p4', 'p2', 'p0']);
    assert.equal(plants[0].stem.at(-1).imagePath, layout([pages[0]])[0].stem[0].imagePath);
    const remaining = layout([pages[12], pages[17]]);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].id, plants[1].id);
    assert.equal(remaining[0].plantType, plants[1].plantType);
    assert.equal(remaining[0].stem.at(-1).content, '');
    assert.deepEqual(remaining[0].stem[0], plants[1].stem.at(-2));
    assert.equal(remaining[0].minerals[0], undefined);
    assert.deepEqual(remaining[0].minerals[3], plants[1].minerals[3]);
});

test('offline scenes use creation time and ID, independent of titles or incoming order', () => {
    const initial = [
        { id: 'p2', title: 'A', createdTime: '2026-12-10T00:00:00Z' },
        { id: 'p1', title: 'Z', createdTime: '2026-12-10T00:00:00Z' },
        { id: 'p3', title: 'B', createdTime: '2026-12-09T00:00:00Z' },
    ];
    const order = pageOrder();
    const read = rows => rows.map(p => [p.id, p.slot]);
    assert.deepEqual(read(order(initial)), [['p3', 0], ['p1', 1], ['p2', 2]]);
    initial[0].title = 'Zebra';
    const added = { id: 'p0', title: 'Aloe', createdTime: '2026-12-11T00:00:00Z' };
    assert.deepEqual(read(order([added, initial[0]])), [['p2', 2], ['p0', 3]]);
    const again = [added, ...initial.reverse()];
    assert.deepEqual(read(pageOrder()(again)), read(order(again)));
});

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
            assert.deepEqual(args, {}, 'The host must not reorder the garden by title');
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
