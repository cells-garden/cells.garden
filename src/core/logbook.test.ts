import assert from 'node:assert/strict';
import test from 'node:test';
import { linkFlowers, localDate, pressedFlowers, pressing, recordsFrom, replaceRecord, volumes, type Harvest, type Spread } from './logbook-data';
import { tutorialPlant } from './tutorial';

const art = {
    getImageUrlSync: (path: string) => path.startsWith('plant_') ? path : null,
    ownSprite: (id: string, zone: string, type?: string) => [type, zone, id].join('/'),
    getPlantTypeImagePath: (zone: string, type: string, index: number) => [type, zone, index].join('/'),
};

test('a spread retains its original title, result and sprites after a project is changed or recycled', () => {
    const p = tutorialPlant('shared');
    p.flowers[0].content = 'Drawing together';
    p.flowers[0].assignees = ['another member'];
    p.flowers[0].note = 'Notes for collaborators';
    const cut = pressing(art, p, p.flowers[0]);
    assert.equal(cut.flowerId, p.flowers[0].id);
    assert.deepEqual(cut.sprites, [...p.stem.slice(0, 5).reverse(), p.flowers[0]].map(s => s.imagePath));
    p.seed = 'Second edition';
    p.stem[0].imagePath = 'new';
    p.flowers[0].content = 'Finished';
    p.flowers.length = 0;
    assert.equal(cut.title, 'Tutorial plant');
    assert.equal(cut.result, 'Drawing together');
    assert.equal(cut.sprites[4], 'plant_1/stem/stem1.png');
    assert.doesNotMatch(JSON.stringify(cut), /another member|Notes for collaborators/);
});

test('pressing on an unfinished project offers a separate flower without changing any cells', () => {
    const p = { ...tutorialPlant('starting'), stem: [], flowers: [] };
    const before = structuredClone(p);
    const cut = pressing(art, p, undefined, 'plant_2');
    assert.equal(cut.sprites.length, 6);
    assert.ok(cut.sprites.every(path => path.startsWith('plant_2/')));
    assert.equal(cut.result, '');
    assert.equal(cut.flowerId, undefined);
    assert.deepEqual(p, before);
});

function spread(id: string, date: string, projectId = 'a'): Spread {
    return { id, date, cutting: pressing(art, tutorialPlant(projectId)), note: 'Sunday afternoon' };
}

test('only the selected bloom is pressed, until its last page is removed', () => {
    const project = tutorialPlant('same-plant');
    const flower = project.flowers[0];
    const cutting = pressing(art, project, flower);
    const first = { ...spread('first', '2025-01-02'), cutting };
    const later = { ...spread('later', '2026-03-04'), cutting };
    const entries = [later, first, spread('generic', '2026-03-04', project.id)];
    const index = pressedFlowers(entries);
    assert.equal(index.size, 1);
    assert.equal(index.get(project.id)?.size, 1);
    assert.equal(index.get(project.id)?.get(flower.id)?.id, 'later');
    flower.content = 'Renamed result';
    const remaining = replaceRecord(entries, later, true);
    assert.equal(pressedFlowers(remaining).get(project.id)?.get(flower.id)?.id, 'first');
    assert.equal(pressedFlowers(replaceRecord(remaining, first, true)).size, 0);
});

test('old pages need an unambiguous result and sprite on the same plant', () => {
    const project = tutorialPlant('old');
    const bloom = project.flowers[0];
    const cutting = pressing(art, project, bloom);
    delete cutting.flowerId;
    const old = { ...spread('old-page', '2026-11-03'), cutting };
    const linked = () => linkFlowers(art, [project], [old])[0].cutting.flowerId;
    assert.equal(linked(), bloom.id);
    assert.equal(cutting.flowerId, undefined);
    project.flowers.push({ ...bloom, id: 'another' });
    assert.equal(linked(), undefined);
    project.flowers.pop();
    bloom.imagePath = 'plant_1/flowers/different.png';
    assert.equal(linked(), undefined);
    assert.equal(linkFlowers(art, [], [old])[0], old);
});

test('volumes use local dates and sort newest first without reordering or mixing project records', () => {
    assert.equal(localDate(new Date(2027, 0, 1, 0, 3)), '2027-01-01');
    assert.equal(localDate(new Date(2026, 11, 31, 23, 58)), '2026-12-31');
    const first = spread('1', '2025-03-16');
    const second = spread('2', '2026-01-04');
    const third = spread('3', '2026-02-01');
    const entries = [first, second, third, spread('4', '2024-01-07', 'b')];
    const byYear = volumes(entries, 'a');
    assert.deepEqual([...byYear.keys()], ['2026', '2025']);
    assert.deepEqual(byYear.get('2026'), [third, second]);
    assert.deepEqual([...volumes(entries).keys()], ['2026', '2025', '2024']);
    assert.equal(entries[0], first);
});

test('editing or removing a saved result is scoped to its project, even with repeated cell ids', () => {
    const basket: Harvest = { id: 'one', date: '2026-05-10', cutting: pressing(art, tutorialPlant('a')), people: 'Our class', feedback: '' };
    const other = { ...basket, cutting: pressing(art, tutorialPlant('b')) };
    const edit = { ...basket, feedback: 'They loved it' };
    const saved = replaceRecord([basket, other], edit);
    assert.deepEqual(saved, [edit, other]);
    assert.deepEqual(replaceRecord(saved, edit, true), [other]);
    assert.deepEqual(recordsFrom([null, edit, {}, spread('1', '2026-04-12')], 'harvest'), [edit]);
});

test('corrupt local entries are ignored while the remaining spreads stay readable', () => {
    const entry = spread('1', '2026-01-01');
    const broken = [42, {}, null, { ...entry, cutting: null }, { ...entry, date: 'not a date' }, { ...entry, note: {} }];
    assert.deepEqual(recordsFrom(null, 'logbook'), []);
    assert.deepEqual(recordsFrom([...broken, entry], 'logbook'), [entry]);
});
