import assert from 'node:assert/strict';
import test from 'node:test';
import type { LayerItem } from './model';
import { ideaText, mergedNote, putAside, readAside, readIdea, restoreCell, seedFrom, yearsOf } from './project-tools-data';

const original: LayerItem = {
    id: 'item_a', content: 'Illustrate a book', isComplete: true, note: 'Birds in boots\nTry a blue cover',
    assignees: ['owner'], highlighted: true, bold: [[0, 10]], imagePath: 'plant_1/flowers/flower2.png',
    notion: { title: 'Private details', layer: 'flowers', isComplete: true },
};

test('one idea shares only the visible text and the note, with a new id on import', () => {
    const text = ideaText(original);
    assert.equal(text, 'Illustrate a book\n\nBirds in boots\nTry a blue cover');
    const task = readIdea(text.replaceAll('\n', '\r\n'));
    assert.ok(task);
    assert.notEqual(task.id, original.id);
    assert.deepEqual(task, { content: original.content, id: task.id, note: original.note, isComplete: false });
    assert.equal(readIdea(' \n  '), null);
    assert.equal(readIdea('A task')?.note, undefined);
    assert.equal(readIdea('{"assignees":["owner"]}')?.assignees, undefined);
});

test('a seed starts a fresh task without copying project access, completion or external identity', () => {
    const project = seedFrom(' Birds ', ' Read   together ', original);
    assert.equal(project.description, 'Read together');
    assert.equal(project.seed, 'Birds');
    assert.equal(project.sharedPlantId, undefined);
    const [task] = project.minerals;
    assert.notEqual(task.id, original.id);
    assert.deepEqual(task, { content: original.content, note: original.note, bold: original.bold, isComplete: false, id: task.id });
    assert.notEqual(task.bold, original.bold);
});

test('merging combines distinct text without duplicating matching content or notes', () => {
    assert.equal(mergedNote(original, original), original.note);
    assert.equal(mergedNote(original, { ...original, content: 'Draft', note: 'Try a red cover' }),
        original.note + '\n\nDraft\n\nTry a red cover');
});

test('Weed preserves a cell with metadata and its position, restoring it exactly once', () => {
    const project = seedFrom('Birds', '', original);
    project.flowers = [{ ...original, id: 'other' }, original, { ...original, id: 'last' }];
    const before = structuredClone(project);
    assert.equal(putAside(project, 'roots', original), false);
    assert.equal(putAside(project, 'flowers', original), true);
    assert.deepEqual(project.flowers.map(cell => cell.id), ['other', 'last']);
    assert.equal(putAside(project, 'flowers', original), false);
    assert.equal(restoreCell(project, original.id), true);
    assert.equal(restoreCell(project, original.id), false);
    assert.deepEqual(project, before);
});

test('a concurrent edit that brought a cell back cannot be overwritten by restore', () => {
    const project = seedFrom('Birds', '', original);
    const [task] = project.minerals;
    putAside(project, 'minerals', task);
    project.stem.push({ ...task, content: 'Changed' });
    assert.equal(restoreCell(project, task.id), false);
    assert.equal(project.setAside?.length, 1);
    assert.equal(project.stem[0].content, 'Changed');
});

test('import accepts valid layers, positions and text, rejecting unsafe or duplicate entries', () => {
    const task = { id: 'one', content: 'Try again', isComplete: false, layer: 'roots', position: 0 };
    assert.deepEqual(readAside([null, 'junk', { ...task, layer: '__proto__' }, { ...task, position: -1 },
        { ...task, content: [] }, { ...task, extra: true, assignees: [null], bold: [[-1, 2000]] }, task]), [task]);
    assert.deepEqual(readAside({}), []);
});

test('annual rings keep each calendar year once in order', () => {
    assert.deepEqual(yearsOf([2026, 2025, 2026, 2027, null, -1, 2025.5, '2026']), [2025, 2026, 2027]);
    assert.deepEqual(yearsOf(null), []);
});
