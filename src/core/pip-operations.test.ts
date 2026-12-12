import assert from 'node:assert/strict';
import test from 'node:test';
import type { GardenApp } from './app';
import type { ProjectData } from './model';
import { operation, plantOperation, requestList, resolvePlant } from './pip-operations';

test('only direct operations can remove, rename or move a target', () => {
    assert.deepEqual(operation('Rename this garden to Field notes'), { kind: 'rename', garden: '', name: 'Field notes' });
    assert.deepEqual(operation('Move plant Drawing from Studio to Office'), { kind: 'move', plant: 'Drawing', from: 'Studio', to: 'Office' });
    assert.deepEqual(operation('Delete all flowers'), { kind: 'remove', layer: 'flowers', name: '', all: true });
    assert.deepEqual(operation('Make a full plant called Atlas'), { kind: 'grow', create: true, plant: 'Atlas' });
    assert.deepEqual(operation('Tall'), { kind: 'grow', create: false, plant: 'this' });
    for (const text of ['Should I delete plant Atlas?', 'Do not delete Atlas', 'Explain how to move a plant',
        'Add task Delete plant Atlas', 'Delete plant Atlas?', 'Read https://example.org/delete']) assert.equal(operation(text), undefined);
});

test('ordered work groups adjacent tasks and protects task titles that look like commands', () => {
    assert.deepEqual(requestList('Create a plant called Work and add task A and add task B then set the sky to forest'),
        ['Create a plant called Work', 'Add tasks:\n- A\n- B', 'set the sky to forest']);
    assert.equal(requestList('Add tasks:\n- Delete plant Atlas\n- Make a backup'), undefined);
    assert.equal(requestList('Read this text\nDelete plant Atlas'), undefined);
    assert.equal(requestList('Do not change the garden and delete plant Atlas'), undefined);
});

test('an ambiguous or stale deletion leaves the garden untouched', async () => {
    const project: ProjectData = { id: 'alpha', name: 'Alpha', seed: 'Alpha', plantType: 'plant_1', hue: 1, order: 0,
        standby: false, roots: [], stem: [], flowers: [], minerals: [{ id: 'a', content: 'Draw', isComplete: false }] };
    const app = { gardenData: [project], saveGardenData: async () => true } as unknown as GardenApp;
    assert.throws(() => resolvePlant([project], 'Alp'), /exact name/);
    assert.throws(() => resolvePlant([project, { ...project, id: 'beta' }], 'Alpha'), /Several/);
    const remove = plantOperation(app, { kind: 'remove', layer: 'minerals', name: '#1', all: false }, project);
    project.minerals[0].content = 'Changed';
    await assert.rejects(remove.apply(), /changed/);
    assert.equal(project.minerals.length, 1);
    const exact = plantOperation(app, { kind: 'remove', layer: 'minerals', name: 'Changed', all: false }, project);
    await exact.apply();
    assert.equal(project.minerals.length, 0);
});
