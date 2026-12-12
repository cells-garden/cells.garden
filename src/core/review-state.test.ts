import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionsFrom, shelterDay, visiblePlants } from './review-state';
import { seasonalWeather } from './weather';
import type { ProjectData } from './model';

const date = '2026-12-12T12:00:00Z';
const gardens = ['one', 'two', 'three'].map((id, order): ProjectData => ({
    id, order, seed: id, name: id, tags: [id], plantType: 'plant_1', standby: false, hue: 0,
    minerals: [], flowers: [], stem: [], roots: [],
}));

test('archive and focus affect visibility only, with the original tag selection on exit', () => {
    const saved = structuredClone(gardens);
    const decisions = decisionsFrom([{ id: 'one', status: 'compost', date }, { id: 'three', status: 'rest', date }]);
    const hidden = new Set(['two']);
    const visible = (focus: string | null, solo = '') => visiblePlants(gardens, decisions, focus, hidden, solo).map(p => p.id);
    assert.deepEqual(visible(null), ['three']);
    assert.deepEqual(visible('two'), ['two']);
    assert.deepEqual(visible('one'), ['three']);
    assert.deepEqual(visible(null, 'one'), []);
    assert.deepEqual(visible(null), ['three']);
    assert.deepEqual(gardens, saved);
    assert.equal(decisionsFrom([{ status: 'other', id: 'one', date }, null, 'two']).size, 0);
});

test('the shelter grows once per local day across New Year and stops at day 30', () => {
    const start = new Date(2026, 11, 31, 23, 55);
    assert.equal(shelterDay(start, start), 1);
    assert.equal(shelterDay(start, new Date(2027, 0, 1, 0, 1)), 2);
    assert.equal(shelterDay(start, new Date(2028, 2, 27)), 30);
    assert.equal(shelterDay(start, new Date(2025, 2, 27)), 1);
});

test('winter weather has a defined peak. Showers stay outside the frost season', () => {
    const peak = (month: number, day: number) => seasonalWeather(new Date(2026, month - 1, day), '?rain').peak;
    assert.deepEqual([peak(12, 11), peak(12, 12), peak(1, 12), peak(1, 13)], [false, true, true, false]);
    assert.deepEqual(seasonalWeather(new Date(2026, 11, 22), '?rain&snow=0'), { rain: false, snow: false, frost: true, peak: true });
    assert.equal(seasonalWeather(new Date(2026, 3, 5), '?rain').rain, true);
    assert.equal(seasonalWeather(new Date(2026, 3, 5), '?snow&rain').rain, false);
    const rainyDays = (month: number) => Array.from({ length: 28 }, (_, d) => seasonalWeather(new Date(2026, month, d + 1), '')).filter(day => day.rain).length;
    assert.ok(rainyDays(3) > rainyDays(6));
    assert.ok(rainyDays(9) > rainyDays(6));
});
