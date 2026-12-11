import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flakeCounts, windAt } from './snowfall';

test('a bigger sky holds more flakes, far ones the most and near ones the fewest', () => {
    const [far, mid, near] = flakeCounts(100, 180);
    assert(far > mid && mid > near && near > 0, `${far} ${mid} ${near}`);
    const twice = flakeCounts(200, 180);
    assert(Math.abs(twice[0] - far * 2) <= 1);
});

test('the wind gusts both ways and stays a breeze', () => {
    const winds = Array.from({ length: 600 }, (_, s) => windAt(s));
    assert(Math.min(...winds) < -1 && Math.max(...winds) > 1);
    assert(winds.every(w => Math.abs(w) <= 2.4));
});
