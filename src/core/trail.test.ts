import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PAD, TILE, tilesUnder } from './trail';

test('a stroke inside one tile draws on that tile alone', () => {
    assert.deepEqual(tilesUnder({ x: 10, y: 10, width: 4, height: 4 }, 2000, 1000), [[0, 0]]);
    assert.deepEqual(tilesUnder({ x: TILE + 10, y: 2 * TILE + 10, width: 4, height: 4 }, 2000, 1000), [[1, 2]]);
});

test('a stroke on or near an edge draws on both tiles, so neither shows a seam', () => {
    // Up to PAD pixels into a neighbour is still that neighbour's to draw.
    assert.deepEqual(tilesUnder({ x: TILE - 4, y: 10, width: 4, height: 4 }, 2000, 1000), [[0, 0], [1, 0]]);
    assert.deepEqual(tilesUnder({ x: TILE, y: 10, width: 4, height: 4 }, 2000, 1000), [[0, 0], [1, 0]]);
    assert.deepEqual(tilesUnder({ x: TILE + PAD, y: 10, width: 4, height: 4 }, 2000, 1000), [[1, 0]]);
    assert.deepEqual(tilesUnder({ x: TILE - 2, y: TILE - 2, width: 4, height: 4 }, 2000, 1000), [[0, 0], [1, 0], [0, 1], [1, 1]]);
});

test('nothing is drawn outside the ground', () => {
    assert.deepEqual(tilesUnder({ x: -40, y: -40, width: 20, height: 20 }, 2000, 1000), []);
    assert.deepEqual(tilesUnder({ x: -10, y: -10, width: 20, height: 20 }, 2000, 1000), [[0, 0]]);
    assert.deepEqual(tilesUnder({ x: 1990, y: 990, width: 50, height: 50 }, 2000, 1000), [[7, 3]]);
    assert.deepEqual(tilesUnder({ x: 2100, y: 10, width: 4, height: 4 }, 2000, 1000), []);
});

test('the whole ground of a large garden is many small tiles, each under what a phone allows a canvas', () => {
    const tiles = tilesUnder({ x: 0, y: 0, width: 15040, height: 1144 }, 15040, 1144);
    assert.equal(tiles.length, Math.ceil(15040 / TILE) * Math.ceil(1144 / TILE));
    assert((TILE + 2 * PAD) ** 2 <= 256 * 256);
});
