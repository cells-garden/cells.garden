import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeGardens } from './merge';
import { defaultSettings, settingsFrom, type Garden, type GardenItem, type GardenSettings } from './model';
import { inSeason, putOut, seasonFor, seasonOf, standsOn, withHidden } from './seasons';

const day = (year: number, month: number, date: number, hour = 12, minute = 0) => new Date(year, month - 1, date, hour, minute);
const pumpkin = (x: number, extra: Partial<GardenItem> = {}): GardenItem => ({ id: 'p1', kind: 'pumpkin', x, ...extra });
const withItems = (items: GardenItem[], extra: Partial<GardenSettings> = {}): GardenSettings => ({ ...defaultSettings(), items, ...extra });
const garden = (settings: GardenSettings): Garden => ({ version: 1, projects: [], settings, updatedAt: '2026-10-01T10:00:00.000Z' });

test('the pumpkin comes out on the first of October and goes in after the last of November', () => {
    assert.equal(seasonOf('pumpkin', day(2026, 9, 30)), null);
    assert.equal(seasonOf('pumpkin', day(2026, 10, 1)), '2026-10-01');
    assert.equal(seasonOf('pumpkin', day(2026, 10, 31)), '2026-10-01');
    assert.equal(seasonOf('pumpkin', day(2026, 11, 30)), '2026-10-01');
    assert.equal(seasonOf('pumpkin', day(2026, 12, 1)), null);
    assert.equal(seasonOf('pumpkin', day(2027, 10, 1)), '2027-10-01');
});

test('the snowman comes out on the fifth of December and stays to the end of February, across the new year', () => {
    assert.equal(seasonOf('snowman', day(2026, 12, 4)), null);
    assert.equal(seasonOf('snowman', day(2026, 12, 5)), '2026-12-05');
    assert.equal(seasonOf('snowman', day(2026, 12, 31)), '2026-12-05');
    // The new year is still the season that began in December.
    assert.equal(seasonOf('snowman', day(2027, 1, 1)), '2026-12-05');
    assert.equal(seasonOf('snowman', day(2027, 2, 28)), '2026-12-05');
    assert.equal(seasonOf('snowman', day(2027, 3, 1)), null);
    // 2028 is a leap year: the 29th of February is the last day.
    assert.equal(seasonOf('snowman', day(2028, 2, 28)), '2027-12-05');
    assert.equal(seasonOf('snowman', day(2028, 2, 29)), '2027-12-05');
    assert.equal(seasonOf('snowman', day(2028, 3, 1)), null);
    assert.equal(seasonOf('snowman', day(2027, 6, 15)), null);
});

test('a season turns at the viewer\'s own midnight, and lasts its days to the day', () => {
    assert.equal(inSeason('pumpkin', day(2026, 9, 30, 23, 59)), false);
    assert.equal(inSeason('pumpkin', day(2026, 10, 1, 0, 0)), true);
    assert.equal(inSeason('pumpkin', day(2026, 11, 30, 23, 59)), true);
    assert.equal(inSeason('pumpkin', day(2026, 12, 1, 0, 0)), false);
    assert.equal(inSeason('snowman', day(2026, 12, 4, 23, 59)), false);
    assert.equal(inSeason('snowman', day(2026, 12, 5, 0, 0)), true);
    assert.equal(inSeason('snowman', day(2027, 2, 28, 23, 59)), true);
    assert.equal(inSeason('snowman', day(2027, 3, 1, 0, 0)), false);
    const daysIn = (kind: string, from: Date, to: Date) => {
        let count = 0;
        for (const d = new Date(from); d < to; d.setDate(d.getDate() + 1)) count += Number(inSeason(kind, d));
        return count;
    };
    assert.equal(daysIn('pumpkin', day(2026, 1, 1), day(2027, 1, 1)), 31 + 30);
    assert.equal(daysIn('snowman', day(2026, 6, 1), day(2027, 6, 1)), 27 + 31 + 28);
    assert.equal(daysIn('snowman', day(2027, 6, 1), day(2028, 6, 1)), 27 + 31 + 29);
});

test('a kind without a season stands all year, a kind from a newer client too', () => {
    for (const date of [day(2026, 1, 1), day(2026, 7, 1), day(2026, 10, 15)]) {
        assert.equal(inSeason('gnome', date), true);
        assert.equal(standsOn({ id: 'g1', kind: 'gnome', x: 1 }, date), true);
        assert.equal(standsOn({ id: 'f1', kind: 'frog-statue', x: 1 }, date), true);
    }
    assert.equal(seasonFor('gnome'), undefined);
    assert.equal(seasonFor('toString'), undefined);
});

test('a seasonal item stands only in its season, and not in the one it is hidden for', () => {
    assert.equal(standsOn(pumpkin(1), day(2026, 9, 30)), false);
    assert.equal(standsOn(pumpkin(1), day(2026, 10, 1)), true);
    assert.equal(standsOn(pumpkin(1, { hiddenFor: '2026-10-01' }), day(2026, 11, 2)), false);
    // Next season it is back.
    assert.equal(standsOn(pumpkin(1, { hiddenFor: '2026-10-01' }), day(2027, 10, 1)), true);
    assert.equal(standsOn(pumpkin(1), day(2026, 12, 1)), false);
});

test('the season puts a pumpkin out once, where it is asked to', () => {
    let asked = 0;
    const spot = () => { asked++; return 2; };
    assert.equal(putOut(withItems([]), 'pumpkin', day(2026, 9, 30), spot), null, 'nothing before the season');
    assert.equal(asked, 0);
    const out = putOut(withItems([]), 'pumpkin', day(2026, 10, 1), spot);
    assert(out);
    assert.deepEqual(out.items, [{ id: 'pumpkin_2026-10-01', kind: 'pumpkin', x: 2 }]);
    assert.deepEqual(out.itemSeasons, { pumpkin: '2026-10-01' });
    assert.equal(asked, 1);
    assert.equal(putOut(out, 'pumpkin', day(2026, 11, 30), spot), null, 'once a season');
    assert.equal(asked, 1);
    assert.equal(putOut(out, 'snowman', day(2026, 10, 15), spot), null, 'nor a kind out of its season');
});

test('a pumpkin hidden or removed stays away for the season, and comes back the next one', () => {
    const out = putOut(withItems([]), 'pumpkin', day(2026, 10, 1), () => 2);
    assert(out);
    const moved = { ...out, items: out.items.map(item => ({ ...item, x: 4.5 })) };

    const hidden = withHidden(moved, 'pumpkin', true, day(2026, 10, 20));
    assert.deepEqual(hidden.items, [{ id: 'pumpkin_2026-10-01', kind: 'pumpkin', x: 4.5, hiddenFor: '2026-10-01' }]);
    assert.equal(putOut(hidden, 'pumpkin', day(2026, 11, 1), () => 0), null, 'a hide sticks for the season');
    assert.equal(standsOn(hidden.items[0], day(2026, 11, 30)), false);
    // Out of season it is put away where it stood; the next season it stands there again.
    assert.equal(standsOn(hidden.items[0], day(2027, 1, 15)), false);
    const next = putOut(hidden, 'pumpkin', day(2027, 10, 1), () => 0);
    assert(next);
    assert.equal(next.items.length, 1, 'no second pumpkin beside the one kept');
    assert.deepEqual(next.items[0], { id: 'pumpkin_2026-10-01', kind: 'pumpkin', x: 4.5 }, 'where it stood, no longer hidden');
    assert.equal(standsOn(next.items[0], day(2027, 10, 1)), true);
    assert.deepEqual(next.itemSeasons, { pumpkin: '2027-10-01' });

    // Taken away on a client that offers Remove: not put back this season.
    const removed = { ...moved, items: [] };
    assert.equal(putOut(removed, 'pumpkin', day(2026, 10, 2), () => 0), null);
    const again = putOut(removed, 'pumpkin', day(2027, 10, 3), () => 1);
    assert.deepEqual(again?.items, [{ id: 'pumpkin_2027-10-01', kind: 'pumpkin', x: 1 }]);
});

test('a pumpkin already in the garden is only noted, not doubled', () => {
    const placed = withItems([pumpkin(3)]);
    const noted = putOut(placed, 'pumpkin', day(2026, 10, 5), () => { throw new Error('no spot needed'); });
    assert(noted);
    assert.deepEqual(noted.items, [pumpkin(3)]);
    assert.deepEqual(noted.itemSeasons, { pumpkin: '2026-10-01' });
    // Hidden this season before the note: it stays hidden.
    const hiddenFirst = putOut(withItems([pumpkin(3, { hiddenFor: '2026-10-01' })]), 'pumpkin', day(2026, 10, 5), () => 0);
    assert.equal(hiddenFirst?.items[0].hiddenFor, '2026-10-01');
});

test('hide and show touch only the kind and only in season', () => {
    const gnome = { id: 'g1', kind: 'gnome', x: 1 };
    const settings = withItems([pumpkin(2), { ...pumpkin(5), id: 'p2' }, gnome]);
    const hidden = withHidden(settings, 'pumpkin', true, day(2026, 10, 9));
    assert.deepEqual(hidden.items.map(item => item.hiddenFor), ['2026-10-01', '2026-10-01', undefined]);
    assert.deepEqual(hidden.items.map(item => item.x), [2, 5, 1]);
    const shown = withHidden(hidden, 'pumpkin', false, day(2026, 10, 10));
    assert.deepEqual(shown.items, settings.items);
    assert(!('hiddenFor' in shown.items[0]), 'shown again leaves no trace');
    assert.equal(withHidden(settings, 'pumpkin', true, day(2026, 12, 9)), settings, 'out of season nothing changes');
});

test('two devices putting the pumpkin out at once end up with one', () => {
    const base = garden(withItems([]));
    const local = putOut(base.settings, 'pumpkin', day(2026, 10, 1), () => 1);
    const remote = putOut(base.settings, 'pumpkin', day(2026, 10, 1), () => 3);
    assert(local && remote);
    const merged = mergeGardens(base, garden(local), garden(remote), () => 'now').settings;
    assert.deepEqual(merged.items, [{ id: 'pumpkin_2026-10-01', kind: 'pumpkin', x: 3 }]);
    assert.deepEqual(merged.itemSeasons, { pumpkin: '2026-10-01' });
});

test('a hide on one device and a move on another are both kept', () => {
    const base = garden(withItems([pumpkin(1)], { itemSeasons: { pumpkin: '2026-10-01' } }));
    const local = garden(withHidden(base.settings, 'pumpkin', true, day(2026, 10, 12)));
    const remote = garden(withItems([pumpkin(6)], { itemSeasons: { pumpkin: '2026-10-01' } }));
    const merged = mergeGardens(base, local, remote, () => 'now').settings;
    assert.deepEqual(merged.items, [pumpkin(6, { hiddenFor: '2026-10-01' })]);
    // And shown again on one side while the other moves it.
    const shownBase = garden(merged);
    const shownLocal = garden(withHidden(merged, 'pumpkin', false, day(2026, 10, 13)));
    const movedRemote = garden({ ...merged, items: [pumpkin(7, { hiddenFor: '2026-10-01' })] });
    assert.deepEqual(mergeGardens(shownBase, shownLocal, movedRemote, () => 'now').settings.items, [pumpkin(7)]);
});

test('the seasons a garden has had survive loading, and a broken record is dropped', () => {
    assert.equal('itemSeasons' in settingsFrom(undefined), false);
    assert.deepEqual(settingsFrom({ itemSeasons: { pumpkin: '2026-10-01', snowman: '2026-12-05' } }).itemSeasons, { pumpkin: '2026-10-01', snowman: '2026-12-05' });
    assert.deepEqual(settingsFrom({ itemSeasons: { pumpkin: '2026-10-01', frog: 7 } } as never).itemSeasons, { pumpkin: '2026-10-01' });
    for (const broken of [null, 'pumpkin', ['2026-10-01'], { frog: 7 }]) {
        assert.equal('itemSeasons' in settingsFrom({ itemSeasons: broken } as never), false, JSON.stringify(broken));
    }
    // A hidden item keeps its season through a load.
    assert.deepEqual(settingsFrom({ items: [pumpkin(2, { hiddenFor: '2026-10-01' })] }).items, [pumpkin(2, { hiddenFor: '2026-10-01' })]);
});
