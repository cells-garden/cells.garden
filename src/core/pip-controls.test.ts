import assert from 'node:assert/strict';
import test from 'node:test';
import type { GardenApp } from './app';
import { defaultSettings, type ProjectData } from './model';
import { controlOption, controlRequest, findPlant } from './pip-controls';

test('garden commands keep literal names, distinguish plants and offer short choices', () => {
    assert.equal(controlRequest('Make a plant'), undefined);
    assert.equal(controlRequest('How do I create a garden?'), undefined);
    assert.equal(controlRequest('Do not press this plant'), undefined);
    assert.deepEqual(controlRequest('Pip, could you create a garden called "Pine Hill"?'),
        [{ kind: 'create_garden', text: 'Pine Hill', index: 0 }]);
    assert.deepEqual(controlRequest('press plant Pine Hill'), [{ kind: 'press_plant', text: 'Pine Hill', index: 0 }]);
    assert.deepEqual(controlRequest('change my theme')?.map(a => a.text), ['light', 'dark']);
    assert.deepEqual(controlRequest('change the sky')?.map(a => a.text), ['sunset', 'ocean']);
    const projects = ['North', 'North walk', 'Northern light'].map(seed => ({ seed } as ProjectData));
    assert.deepEqual(findPlant(projects, 'NORTH'), [projects[0]]);
    assert.equal(findPlant(projects, 'Nor').length, 3);
    assert.deepEqual(findPlant(projects, 'walk'), [projects[1]]);
});

test('settings wait for approval and reject a changed scope or stale values', async () => {
    let live = true, saved = 0;
    const state = { settings: defaultSettings(), saveGardenData: async () => { saved++; return true; } };
    const option = (text: string) => controlOption(state as unknown as GardenApp, controlRequest(text)![0], () => live);
    const sky = option('set the gradient to mint and navy')!;
    assert.deepEqual(sky.swatch, ['#99e5c6', '#18284c']);
    const stale = option('hide fireflies')!;
    assert.equal(saved, 0);
    await sky.apply();
    assert.deepEqual(state.settings.skyNodes.map(node => node.color), sky.swatch);
    await assert.rejects(async () => stale.apply());
    assert.equal(saved, 1);
    const lights = option('set fireflies to 3')!;
    await lights.apply();
    assert.deepEqual([state.settings.fireflies, state.settings.mobileFireflies], [3, 3]);
    assert.equal(option('set fireflies to 65'), undefined);
    assert.equal(option('set sky to url(example)'), undefined);
    live = false;
    await assert.rejects(async () => option('Reset sky')!.apply());
    assert.equal(saved, 2);
});

test('garden creation uses the current member and checks the live menu before writing', async () => {
    let live = true, allowed = false;
    const created: string[][] = [];
    const state = {
        account: { userId: 'member' },
        pipTools: {
            gardenName: () => 'Home',
            menu: async () => [{ label: 'Gardens', group: allowed ? [{ label: 'New garden space', onClick: () => {} }] : [] }],
            newGarden: async (uid: string, name: string) => { created.push([uid, name]); },
        },
    };
    const option = () => controlOption(state as unknown as GardenApp, controlRequest('Make a garden called Lagoon')![0], () => live)!;
    await assert.rejects(async () => option().apply());
    allowed = true;
    const pending = option().apply();
    live = false;
    await assert.rejects(async () => pending);
    assert.deepEqual(created, []);
    live = true;
    await option().apply();
    assert.deepEqual(created, [['member', 'Lagoon']]);
});
