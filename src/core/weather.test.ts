import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seasonOf, snowCap, snowing, snowsOn, today } from './weather';

const day = (year: number, month: number, date: number) => new Date(year, month - 1, date, 12);

test('the year turns through the four seasons of the wheel', () => {
    assert.deepEqual([12, 1, 2, 3, 6, 9, 11].map(month => seasonOf(day(2026, month, 15))), ['winter', 'winter', 'winter', 'spring', 'summer', 'fall', 'fall']);
});

test('it snows only in winter, always on the first of December, less often after December', () => {
    assert.equal(snowsOn(day(2026, 12, 1)), true);
    for (const month of [3, 4, 5, 6, 7, 8, 9, 10, 11]) {
        for (let date = 1; date <= 28; date++) assert.equal(snowsOn(day(2026, month, date)), false);
    }
    let december = 0, later = 0;
    for (let year = 2026; year < 2036; year++) {
        for (let date = 2; date <= 31; date++) december += Number(snowsOn(day(year, 12, date)));
        for (let date = 1; date <= 28; date++) later += Number(snowsOn(day(year + 1, 1, date))) + Number(snowsOn(day(year + 1, 2, date)));
    }
    const decemberShare = december / 300, laterShare = later / 560;
    assert(decemberShare > 0.35 && decemberShare < 0.65, `December ${decemberShare}`);
    assert(laterShare > 0.12 && laterShare < 0.38, `January and February ${laterShare}`);
    assert(decemberShare > laterShare);
});

test('everyone sees the same weather on a day, and ?snow shows it any day', () => {
    assert.equal(snowsOn(day(2027, 1, 9)), snowsOn(new Date(2027, 0, 9, 23, 59)));
    assert.equal(snowing(day(2026, 7, 1), '?snow'), true);
    assert.equal(snowing(day(2026, 7, 1), '?snow=1'), true);
    assert.equal(snowing(day(2026, 12, 1), '?snow=0'), false);
    assert.equal(snowing(day(2026, 12, 1), ''), true);
    assert.equal(snowing(day(2026, 7, 1), ''), false);
});

test('?today shows the garden as on another day, at noon of the viewer\'s own calendar', () => {
    assert.deepEqual(today('?today=2026-10-31'), day(2026, 10, 31));
    assert.deepEqual(today('?snow&today=2028-02-29'), day(2028, 2, 29));
    const near = (date: Date) => Math.abs(date.getTime() - Date.now()) < 60_000;
    for (const search of ['', '?today', '?today=2026-02-30', '?today=2026-13-01', '?today=0099-10-01', '?today=31.10.2026']) {
        assert(near(today(search)), `${search} is the real today`);
    }
    assert.equal(snowing(today('?today=2026-12-01'), '?today=2026-12-01'), true);
    assert.equal(snowing(today('?today=2026-07-01'), '?today=2026-07-01'), false);
});

test('snow lies on the first drawn pixel of each column, two deep where it is flat', () => {
    // A 7x5 sprite: a flat shelf on row 3, with a post on column 1 rising to row 1.
    const sprite = [
        '.......',
        '.#.....',
        '.#.....',
        '#######',
        '#######',
    ];
    const alpha = sprite.flatMap(row => [...row].map(c => (c === '#' ? 255 : 0)));
    const cap = snowCap(7, 5, alpha);
    assert(cap);
    const at = (x: number, y: number) => {
        const i = (y * 7 + x) * 4;
        return cap[i + 3] ? (cap[i] === 255 ? 'S' : 's') : '.';
    };
    const drawn = Array.from({ length: 5 }, (_, y) => Array.from({ length: 7 }, (_, x) => at(x, y)).join(''));
    assert.deepEqual(drawn, [
        '.S.....',
        '....S..',
        'S.SSsSS',
        '.......',
        '.......',
    ]);
    // Never over the art itself.
    for (let i = 0; i < alpha.length; i++) if (alpha[i] && cap[i * 4 + 3]) assert.fail(`snow over the art at ${i}`);
});

test('no snow on an empty sprite, nor where the art runs on past the top of its sprite', () => {
    assert.equal(snowCap(3, 2, [0, 0, 0, 0, 0, 0]), null);
    // A stem through the top row: it carries on into the part above.
    assert.equal(snowCap(1, 2, [255, 255]), null);
});
