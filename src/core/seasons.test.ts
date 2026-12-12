import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settingsFrom, type GardenItem } from './model';
import { itemSeason, saveItem, toggleSeasonalItem, visibleItems } from './seasons';

const day = (year: number, month: number, date: number) => new Date(year, month - 1, date);

test('local midnight opens and closes each season, including leap day', () => {
    assert.equal(itemSeason('pumpkin', day(2026, 9, 30)), null);
    assert.equal(itemSeason('pumpkin', day(2026, 10, 1)), '2026-10-01');
    assert.equal(itemSeason('pumpkin', day(2026, 11, 30)), '2026-10-01');
    assert.equal(itemSeason('pumpkin', day(2026, 12, 1)), null);
    assert.equal(itemSeason('snowman', day(2027, 12, 4)), null);
    assert.equal(itemSeason('snowman', day(2027, 12, 5)), '2027-12-05');
    assert.equal(itemSeason('snowman', day(2028, 2, 29)), '2027-12-05');
    assert.equal(itemSeason('snowman', day(2028, 3, 1)), null);
});

test('seasonal items appear once with their art and keep a saved position across hides and seasons', () => {
    const october = day(2026, 10, 1);
    const items: GardenItem[] = [{ id: 'future', kind: 'frog', x: 2 }];
    const visible = (list: GardenItem[], date = october) => visibleItems(list, ['pumpkin', 'snowman'], date);
    const [pumpkin] = visible(items);
    assert.equal(pumpkin.kind, 'pumpkin');
    assert.equal(items.length, 1, 'opening a garden does not edit it');
    const moved = saveItem(items, { ...pumpkin, x: 3 });
    assert.deepEqual(visibleItems(moved, [], october), [], 'no art available');
    const hidden = settingsFrom({ items: toggleSeasonalItem(moved, 'pumpkin', october) }).items;
    assert.deepEqual(visible(hidden, day(2026, 11, 30)), []);
    assert.deepEqual(visible(moved, day(2026, 12, 2)), []);
    assert.deepEqual(visible(toggleSeasonalItem(hidden, 'pumpkin', october)), [{ ...pumpkin, x: 3 }]);
    assert.deepEqual(visible(hidden, day(2027, 10, 1)).map(i => i.x), [3]);
    assert.deepEqual(visible([...moved, { ...pumpkin, id: 'other' }]), [{ ...pumpkin, x: 3 }]);
    assert.deepEqual(hidden[0], items[0]);
});
