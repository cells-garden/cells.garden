import assert from 'node:assert/strict';
import test from 'node:test';
import { exampleGarden, exampleShoots, GARDEN_EXAMPLES } from './example-gardens';
import { setLocalBackend } from './local';
import { LOCAL_KEY, LocalStore } from './store';

const layers = ['stem', 'flowers', 'roots', 'minerals'] as const;

test('each example cell has its own position above the seed, with room for neighbouring plants', () => {
    assert.deepEqual(exampleShoots(0, true), []);
    for (const { id } of GARDEN_EXAMPLES) {
        const { projects } = exampleGarden(id);
        for (const plant of projects) {
            const count = plant.stem.length + plant.flowers.length;
            const parts = exampleShoots(count, projects.length === 1);
            assert.equal(parts.length, count);
            assert.equal(new Set(parts.map(p => p.row + '/' + p.offset)).size, count);
            assert.equal(parts[0].row, 0);
            assert.equal(parts[0].offset, 0);
            assert.ok(parts.every(p => p.row >= 0 && Math.abs(p.offset) <= (projects.length === 1 ? 165 : 29)));
            if (count > 60) assert.ok(parts.some(p => p.offset < 0) && parts.some(p => p.offset > 0));
        }
    }
});

test('example histories are deterministic, dated, distinct and independent', () => {
    const ids = new Set<string>();
    for (const { id } of GARDEN_EXAMPLES) {
        const garden = exampleGarden(id);
        assert.deepEqual(garden, exampleGarden(id));
        for (const [order, plant] of garden.projects.entries()) {
            assert.equal(plant.order, order);
            assert(!ids.has(plant.id)); ids.add(plant.id);
            assert(!plant.sharedPlantId);
            assert.equal(plant.hue, 0);
            assert(plant.createdAt! <= plant.updatedAt!);
            assert(plant.updatedAt! <= garden.updatedAt);
            for (const layer of layers) {
                assert.equal(new Set(plant[layer].map(cell => cell.content)).size, plant[layer].length);
                for (const cell of plant[layer]) {
                    assert(!ids.has(cell.id)); ids.add(cell.id);
                    assert(cell.content.trim());
                    assert(cell.createdAt! >= plant.createdAt! && cell.createdAt! <= plant.updatedAt!);
                    assert(Number.isFinite(Date.parse(cell.createdAt!)));
                    assert.equal(cell.isComplete, layer === 'stem' || layer === 'flowers');
                    assert.equal(!!cell.completedAt, cell.isComplete);
                    assert(!cell.assignees);
                }
            }
        }
        garden.projects[0].stem[0].content = 'An edit';
        assert.notEqual(exampleGarden(id).projects[0].stem[0].content, 'An edit');
    }
});

test('the timeline retains earlier work as it grows, without treating age as growth', () => {
    const plants = exampleGarden('timeline').projects;
    assert.deepEqual(plants.map(plant => plant.stem.length), [2, 24, 72, 120]);
    assert.deepEqual(plants.map(plant => plant.flowers.length), [0, 4, 12, 20]);
    for (let i = 1; i < plants.length; i++) {
        for (const layer of ['stem', 'flowers', 'roots'] as const) {
            const later = new Map(plants[i][layer].map(cell => [cell.content, cell]));
            for (const cell of plants[i - 1][layer]) {
                assert.equal(later.get(cell.content)?.createdAt, cell.createdAt);
                assert.equal(later.get(cell.content)?.note, cell.note);
            }
        }
    }
});

test('mature examples include varied practices, a resting project and a dense decade', () => {
    const mixed = exampleGarden('five-years').projects;
    assert.equal(new Set(mixed.map(plant => plant.plantType)).size, 4);
    assert.equal(mixed.filter(plant => plant.standby).length, 1);
    assert(mixed[3].updatedAt!.startsWith('2023-12'));
    const journal = exampleGarden('ten-years').projects[0];
    assert.equal(journal.stem.length, 1200);
    assert.equal(journal.flowers.length, 40);
    assert(journal.createdAt!.startsWith('2016-01'));
    assert(journal.updatedAt!.startsWith('2025-12'));
});

test('editing examples preserves the personal garden and survives reloads', async () => {
    const values = new Map<string, string>([[LOCAL_KEY, 'personal garden must stay untouched']]);
    setLocalBackend({
        get: key => values.get(key) ?? null,
        set: (key, value) => { values.set(key, value); },
        remove: key => { values.delete(key); },
    });
    const key = `${LOCAL_KEY}/examples/timeline`;
    const store = new LocalStore(key, () => exampleGarden('timeline'));
    const garden = await store.load();
    assert(garden);
    garden.projects[0].stem[0].content = 'My practice edit';
    await store.save(garden);
    assert.deepEqual(await new LocalStore(key, () => exampleGarden('timeline')).load(), garden);
    assert.equal(values.get(LOCAL_KEY), 'personal garden must stay untouched');
    await new LocalStore(`${LOCAL_KEY}/examples/five-years`, () => exampleGarden('five-years')).load();
    assert.deepEqual(await store.load(), garden);
});
