import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { wallpaperChoices } from './wallpaper';

test('the original void tile stays a native 32-square PNG without requiring transparency', () => {
    const png = readFileSync(new URL('../assets/void_tile.png', import.meta.url));
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(png.readUInt32BE(16), 32);
    assert.equal(png.readUInt32BE(20), 32);
    assert([0, 2, 3, 4, 6].includes(png[25]), 'opaque and transparent PNG artwork are both valid');
});

test('the void repeats the original colours instead of reducing the artwork to an alpha mask', () => {
    const css = readFileSync(new URL('./void-tile.css', import.meta.url), 'utf8');
    assert.match(css, /background-image:\s*var\(--cells-garden-wallpaper,\s*url\(['"]\.\.\/assets\/void_tile\.png['"]\)\)/);
    assert.match(css, /background-size:\s*32px 32px/);
    assert.match(css, /background-repeat:\s*repeat/);
    assert.doesNotMatch(css, /(?:-webkit-)?mask-image\s*:/);
});

test('wallpapers keep the original first and use natural labels and order for new PNGs', () => {
    const choices = wallpaperChoices({
        '../assets/wallpaper/tartan_10.png': 'ten',
        '../assets/wallpaper/tartan_1.png': 'one',
        '../assets/wallpaper/tartan_2.png': 'two',
        '../assets/wallpaper/white_and_blue.PNG': 'blue',
        '../assets/wallpaper/void_tile.png': 'duplicate',
    });
    assert.deepEqual(choices.map(option => option.label), ['Void tile', 'Tartan 1', 'Tartan 2', 'Tartan 10', 'White and blue', 'None']);
    assert.deepEqual(choices[1], { value: 'tartan_1.png', label: 'Tartan 1', image: 'url("one")' });
    assert.equal(choices[0].image, '', 'the original is the CSS fallback');
    assert.equal(choices.at(-1)?.image, 'none');
});
