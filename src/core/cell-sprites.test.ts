import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { fitGardenSprites, fitPlantSprites, ownSprite, spriteFits, spriteFolder, type SpriteFolders } from './cell-sprites';
import { mergeGardens } from './merge';
import { DEFAULT_SETTINGS, type Garden, type LayerItem, type LayerName, type ProjectData } from './model';

/** Folders the way assets.ts builds them from the pack: each path under its folder, in number order. */
function foldersOf(paths: string[]): SpriteFolders {
    const folders = new Map<string, string[]>();
    for (const path of paths) {
        const dir = path.slice(0, path.lastIndexOf('/'));
        folders.set(dir, [...(folders.get(dir) ?? []), path]);
    }
    for (const list of folders.values()) list.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return folders;
}

const range = (folder: string, name: string, count: number) => Array.from({ length: count }, (_, i) => `${folder}/${name}${i + 1}.png`);

const PACK = foldersOf([
    ...range('plant_1/stem', 'stem', 8), ...range('plant_1/flowers', 'flower', 9),
    ...range('plant_2/stem', 'stem', 11), ...range('plant_2/flowers', 'flower', 3),
    ...range('roots', 'root', 14), ...range('minerals', 'mineral', 100), ...range('seeds', 'seed', 27),
]);

function item(id: string, extra: Partial<LayerItem> = {}): LayerItem {
    return { id, content: id, isComplete: false, ...extra };
}

function plant(id: string, plantType: string, extra: Partial<ProjectData> = {}): ProjectData {
    return { id, name: id, seed: id, standby: false, hue: 0, order: 0, plantType, flowers: [], stem: [], roots: [], minerals: [], ...extra };
}

function garden(projects: ProjectData[]): Garden {
    return { version: 1, projects, settings: { ...DEFAULT_SETTINGS }, updatedAt: '2026-12-11T10:00:00.000Z' };
}

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const folderOf = (path: string | undefined) => path?.slice(0, path.lastIndexOf('/'));

test('stems and flowers come from the plant type\'s own folder, roots and minerals from the shared one', () => {
    assert.equal(spriteFolder(PACK, 'stem', 'plant_2'), 'plant_2/stem');
    assert.equal(spriteFolder(PACK, 'flowers', 'plant_1'), 'plant_1/flowers');
    assert.equal(spriteFolder(PACK, 'roots', 'plant_2'), 'roots');
    assert.equal(spriteFolder(PACK, 'minerals', 'plant_1'), 'minerals');
    assert.equal(spriteFolder(PACK, 'stem', 'plant_99'), null, 'a type this pack does not have has no folder here');
    assert.equal(spriteFolder(PACK, 'roots', 'plant_99'), 'roots');
});

test('a sprite of another plant type or another zone does not fit', () => {
    assert(spriteFits(PACK, 'plant_2/stem/stem3.png', 'stem', 'plant_2'));
    assert(!spriteFits(PACK, 'plant_1/stem/stem3.png', 'stem', 'plant_2'), 'plant_1\'s stem on a plant_2');
    assert(!spriteFits(PACK, 'plant_2/flowers/flower1.png', 'flowers', 'plant_1'), 'plant_2\'s flower on a plant_1');
    assert(!spriteFits(PACK, 'plant_2/flowers/flower1.png', 'stem', 'plant_2'), 'a flower among the stems');
    assert(!spriteFits(PACK, 'roots/root2.png', 'minerals', 'plant_1'), 'a root among the minerals');
    assert(!spriteFits(PACK, 'minerals/mineral7.png', 'stem', 'plant_1'), 'a mineral among the stems');
    // Roots and minerals are one set for every plant: a move between types keeps them.
    assert(spriteFits(PACK, 'roots/root2.png', 'roots', 'plant_2'));
    assert(spriteFits(PACK, 'minerals/mineral7.png', 'minerals', 'plant_1'));
});

test('what cannot be judged is kept: no sprite, art the pack does not know, a type it does not have', () => {
    assert(spriteFits(PACK, undefined, 'stem', 'plant_1'));
    assert(spriteFits(PACK, '', 'flowers', 'plant_2'));
    assert(spriteFits(PACK, 'custom/3f2a.png', 'stem', 'plant_2'), 'the user\'s own art');
    assert(spriteFits(PACK, 'plant_12/stem/stem1.png', 'stem', 'plant_2'), 'art of a newer pack');
    assert(spriteFits(PACK, 'plant_1/stem/stem1.png', 'stem', 'plant_12'), 'a plant of a newer type');
    // The first web build's names for plant_1's sprites are still plant_1's.
    assert(spriteFits(PACK, 'plant_1/stem/plant_1_part3.png', 'stem', 'plant_1'));
    assert(!spriteFits(PACK, 'plant_1/stem/plant_1_part3.png', 'stem', 'plant_2'));
});

test('a chimera heals into a sprite of its own plant, picked by the cell\'s id, and nothing else of it changes', () => {
    const chimera = item('item_moved', { content: 'Moved here', imagePath: 'plant_1/stem/stem4.png', highlighted: true, assignees: ['ana'] });
    const project = plant('b', 'plant_2', { stem: [item('own', { imagePath: 'plant_2/stem/stem1.png' }), chimera] });
    const fitted = fitPlantSprites(PACK, project);
    const healed = fitted.stem[1];
    assert.equal(folderOf(healed.imagePath), 'plant_2/stem');
    assert.equal(healed.imagePath, ownSprite(PACK, 'item_moved', 'stem', 'plant_2'));
    assert.deepEqual({ ...healed, imagePath: chimera.imagePath }, chimera, 'only the sprite changes');
    assert.equal(fitted.stem[0], project.stem[0], 'a cell that fits is left as it is');
    assert.equal(fitted.flowers, project.flowers, 'an untouched zone is the same list');
    assert.equal(project.stem[1].imagePath, 'plant_1/stem/stem4.png', 'the plant handed in is not changed');
    // Every device heals the same cell alike, so two heals never conflict in a merge.
    assert.deepEqual(fitPlantSprites(PACK, copy(project)), fitted);
    assert.equal(fitPlantSprites(PACK, fitted), fitted, 'a healed plant stays as it is');
});

test('a plant whose cells all fit is handed back as it is', () => {
    const project = plant('a', 'plant_1', {
        flowers: [item('f', { imagePath: 'plant_1/flowers/flower2.png' })],
        stem: [item('s', { imagePath: 'plant_1/stem/stem8.png' }), item('bare')],
        roots: [item('r', { imagePath: 'roots/root1.png' })],
        minerals: [item('m', { imagePath: 'minerals/mineral42.png' })],
    });
    assert.equal(fitPlantSprites(PACK, project), project);
    const g = garden([project]);
    assert.equal(fitGardenSprites(PACK, g), g);
});

test('a garden heals only the plants that hold a chimera', () => {
    const a = plant('a', 'plant_1', { stem: [item('s1', { imagePath: 'plant_1/stem/stem1.png' })] });
    const b = plant('b', 'plant_2', { flowers: [item('f1', { imagePath: 'plant_1/flowers/flower5.png' })] });
    const before = garden([a, b]);
    const after = fitGardenSprites(PACK, before);
    assert.notEqual(after, before);
    assert.equal(after.projects[0], a);
    assert.equal(folderOf(after.projects[1].flowers[0].imagePath), 'plant_2/flowers');
    assert.equal(before.projects[1].flowers[0].imagePath, 'plant_1/flowers/flower5.png', 'the garden handed in keeps what it held');
});

test('a stem added on one device while another changed the plant\'s type heals after the merge', () => {
    const base = garden([plant('a', 'plant_1', { stem: [item('s1', { imagePath: 'plant_1/stem/stem1.png' })] })]);
    const retyped = copy(base);
    retyped.projects[0].plantType = 'plant_2';
    retyped.projects[0].stem[0].imagePath = 'plant_2/stem/stem1.png';
    const added = copy(base);
    added.projects[0].stem.push(item('s2', { imagePath: 'plant_1/stem/stem6.png' }));
    const merged = mergeGardens(base, added, retyped, () => '2026-12-11T12:00:00.000Z');
    assert.equal(merged.projects[0].stem[1].imagePath, 'plant_1/stem/stem6.png', 'the merge alone keeps the old type\'s stem');
    const fitted = fitGardenSprites(PACK, merged);
    assert.deepEqual(fitted.projects[0].stem.map(s => folderOf(s.imagePath)), ['plant_2/stem', 'plant_2/stem']);
});

test('healed on both sides before a merge, a heal is not an edit: a cell deleted elsewhere stays deleted', () => {
    // An older client moved a cell to a plant of another type, then deleted it.
    const moved = garden([plant('b', 'plant_2', { stem: [item('s1', { imagePath: 'plant_1/stem/stem2.png' })] })]);
    const deleted = copy(moved);
    deleted.projects[0].stem = [];
    const here = fitGardenSprites(PACK, moved);
    const merged = mergeGardens(fitGardenSprites(PACK, moved), here, fitGardenSprites(PACK, deleted), () => '2026-12-11T12:00:00.000Z');
    assert.deepEqual(merged.projects[0].stem, []);
    // Against the unhealed base the heal would read as an edit here, and an edit beats a delete.
    assert.equal(mergeGardens(moved, here, deleted, () => '2026-12-11T12:00:00.000Z').projects[0].stem.length, 1);
});

test('in the pack, each plant type\'s stems and flowers are its own and roots and minerals are everyone\'s', () => {
    const root = fileURLToPath(new URL('../assets/pack/', import.meta.url));
    const pack = foldersOf(readdirSync(root, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile() && /\.(png|gif|webp|jpe?g|svg)$/i.test(entry.name))
        .map(entry => `${entry.parentPath.slice(root.length).replace(/\\/g, '/')}/${entry.name}`.replace(/^\//, '')));
    const types = [...new Set([...pack.keys()].filter(dir => /^[^/]+\/(stem|flowers)$/.test(dir)).map(dir => dir.split('/')[0]))];
    assert(types.length > 1, `the pack has several plant types: ${types.join(', ')}`);
    for (const zone of ['stem', 'flowers'] as LayerName[]) {
        for (const from of types) {
            for (const path of pack.get(`${from}/${zone}`) ?? []) {
                for (const to of types) {
                    assert.equal(spriteFits(pack, path, zone, to), from === to, `${path} on a ${to}`);
                    if (from !== to && pack.has(`${to}/${zone}`)) {
                        assert.equal(folderOf(fitPlantSprites(pack, plant('p', to, { [zone]: [item(path, { imagePath: path })] }))[zone][0].imagePath), `${to}/${zone}`);
                    }
                }
            }
        }
    }
    for (const zone of ['roots', 'minerals'] as LayerName[]) {
        for (const path of pack.get(zone) ?? []) {
            for (const to of types) assert(spriteFits(pack, path, zone, to), `${path} fits a ${to}`);
        }
    }
});
