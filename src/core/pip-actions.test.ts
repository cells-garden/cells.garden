import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import type { GardenApp } from './app';
import type { LayerItem, ProjectData } from './model';
import type { PipAction } from './pip-actions';

// Keep the real planner, replacing only the build flag and the three browser-facing imports.
const stubs = new Map([
    ['./extras', 'export const EXTRAS = true'],
    ['./private-garden', 'export const privateReady = app => app.ready'],
    ['./logbook', 'export const pressFlower = (app, project, item) => app.open("press", project, item)'],
]);
const hooks = registerHooks({
    resolve(specifier, context, next) {
        const code = context.parentURL?.endsWith('/pip-actions.ts') && stubs.get(specifier);
        if (code) return { url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true };
        return next(specifier, context);
    },
});
const { directAction, pipContext, pipPlan } = await import('./pip-actions');
hooks.deregister();

function cell(id: string): LayerItem {
    return {
        id: 'secret-' + id, content: id, note: 'secret notes', isComplete: false, imagePath: 'secret art',
        assignees: ['secret person'], bold: [[0, 1]], highlighted: true,
        notion: { title: 'secret history', layer: 'minerals', isComplete: false },
    };
}
const action = (kind: PipAction['kind'], index = 0, text = ''): PipAction => ({ kind, text, index });

function setup() {
    const project: ProjectData = {
        id: 'secret project', seed: 'Picture book', name: 'secret name', order: 0, hue: 0, plantType: 'plant_1',
        standby: false, description: 'secret description', tags: ['secret tag'], roots: [cell('Draw together')],
        stem: [cell('First draft')], minerals: [cell('Cover'), cell('Sketch'), cell('Ink')], flowers: [cell('First print')],
        setAside: [{ ...cell('secret aside'), layer: 'roots', position: 0 }],
    };
    const other = { ...structuredClone(project), id: 'another' };
    const state = {
        store: { key: 'garden' }, account: null as { userId: string } | null,
        gardenData: [project, other], ready: true, archived: false, resting: false, privateSave: true,
        focusId: null as string | null, focusTask: null as string | null, saves: 0, renders: 0, saved: true, note: '',
        screens: [] as string[],
        view: { scheduleRender() { state.renders++; } },
        assetManager: { assignRandomImage: (zone: string, type: string) => type + '/' + zone },
        isArchived: () => state.archived, isResting: () => state.resting,
        async saveGardenData() { state.saves++; return state.saved; },
        decide(p: ProjectData, status: string, note?: string) {
            assert.equal(p, state.gardenData[0]);
            if (!state.privateSave) return false;
            state.resting = status === 'rest';
            if (note !== undefined) state.note = note;
            return true;
        },
        open(screen: string, p: ProjectData, item?: LayerItem) {
            assert.equal(p, state.gardenData[0]);
            state.screens.push(screen + (item ? '/' + item.id : ''));
        },
        setFocus(p: ProjectData, item?: LayerItem) { state.open('focus', p, item); },
    };
    const plan = (actions: PipAction[], shared: boolean | 'local' = true) =>
        pipPlan(state as unknown as GardenApp, project, actions, shared);
    return { state, project, plan, other };
}

test('a task list uses one flight and one save, with all titles checked before any are added', async () => {
    const { state, project } = setup();
    const add = (text: string) => action('add_task', 0, text);
    const batch = (entries: PipAction[]) => pipPlan(state as unknown as GardenApp, project, entries, 'local', true);
    const entries = [add('Plan'), add('Print')];
    assert.deepEqual(batch([add('Plan'), add('PLAN')]), []);
    assert.deepEqual(batch([add('Plan'), add('Cover')]), []);
    assert.deepEqual(batch([add('Plan'), add('two\nlines')]), []);
    const [stale] = batch(entries);
    project.minerals.push(cell('Print'));
    await assert.rejects(stale.apply());
    assert.equal(state.saves, 0);
    assert.equal(project.minerals.some(item => item.content === 'Plan'), false);
    project.minerals.pop();
    const plan = batch(entries);
    assert.equal(plan.length, 1);
    assert.deepEqual(plan[0].items, ['Plan', 'Print']);
    await plan[0].apply();
    await assert.rejects(plan[0].apply());
    assert.deepEqual(project.minerals.slice(0, 2).map(item => item.content), ['Plan', 'Print']);
    assert.equal(state.saves, 1);
});

test('deadlines need a local request and confirmation with the original date still intact', async () => {
    const { state, project, plan } = setup();
    const request = action('set_due', 1, '2027-02-06');
    assert.deepEqual(plan([request], true), []);
    assert.deepEqual(plan([action('set_due', 0, '2027-02-30')], 'local'), []);
    const [choice] = plan([request], 'local');
    assert.equal(project.minerals[0].dueAt, undefined);
    await choice.apply();
    assert.equal(project.minerals[0].dueAt, '2027-02-06');
    const [clear] = plan([action('set_due', 1)], 'local');
    project.minerals[0].dueAt = '2027-02-07';
    await assert.rejects(clear.apply(), /changed/);
    assert.equal(state.saves, 1);
    await plan([action('set_due', 1)], 'local')[0].apply();
    assert.equal(project.minerals[0].dueAt, undefined);
});

test('direct requests use the same local confirmations and leave questions alone', () => {
    assert.deepEqual(directAction('Add task Sketch the cover'), action('add_task', 0, 'Sketch the cover'));
    assert.deepEqual(directAction('add a root: Connect with family'), action('add_root', 0, 'Connect with family'));
    assert.deepEqual(directAction('PRESS A FLOWER'), action('press_flower'));
    assert.deepEqual(directAction('Focus'), action('focus'));
    assert.equal(directAction('What would you add to my tasks?'), undefined);
    assert.equal(directAction('Add task'), undefined);
    assert.equal(directAction('delete'), undefined);
});

test('context contains only bounded titles, in the same order used for indexing', () => {
    const { project } = setup();
    assert.deepEqual(pipContext(project), {
        name: 'Picture book', tasks: ['Cover', 'Sketch', 'Ink'], finished: ['First draft'],
        roots: ['Draw together'], flowers: ['First print'],
    });
    const many = Array.from({ length: 30 }, (_, i) => cell(String(i)));
    project.seed = '';
    project.name = 'a'.repeat(160);
    project.minerals = [{ ...cell('Done'), isComplete: true }, cell('b'.repeat(200)), ...many];
    project.stem = project.flowers = project.roots = many;
    const context = pipContext(project);
    assert.equal(context.name.length, 150);
    assert.equal(context.tasks.length, 25);
    assert.equal(context.tasks[0].length, 180);
    assert.equal(context.roots.length, 5);
    assert.equal(context.flowers.length, 10);
    assert.deepEqual(context.finished, ['25', '26', '27', '28', '29']);
    assert.doesNotMatch(JSON.stringify(context), /secret/);
});

test('unshared, malformed and out-of-range references cannot become operations', () => {
    const { project, plan } = setup();
    assert.deepEqual(plan([action('focus', 1), action('complete_task', 1), action('press_flower', 1)], false), []);
    assert.deepEqual(plan([
        action('complete_task'), action('add_task', 0, '  '), action('add_root', 1, 'Hello'), action('add_flower', 0, 'a\nb'),
        action('add_root', 0, 'x'.repeat(181)), action('add_task', 0, 'a\u202Eb'),
        action('press_flower', 2), action('resume', 1), action('focus', 1.5), action('focus', -1), action('resume'),
        { kind: 'delete', index: 0, text: '' } as unknown as PipAction, null as unknown as PipAction,
    ]), []);
    project.minerals.push(...Array.from({ length: 30 }, (_, i) => cell(String(i))));
    assert.deepEqual(plan([action('complete_task', 26)]), []);
    project.roots.push(cell('Cover'));
    assert.deepEqual(plan([action('complete_task', 1)]), []);
});

test('new cells need individual confirmation and current art, with no inherited metadata', async () => {
    const { project, plan, state, other } = setup();
    state.account = { userId: 'owner', loadPeopleFor: async () => [] } as typeof state.account;
    const snapshot = structuredClone(state.gardenData);
    const input = [action('add_task', 0, 'Revise'), action('add_root', 0, 'Together'), action('add_flower', 0, 'Print')];
    const buttons = plan(input, false);
    assert.equal(buttons.length, 3);
    assert.deepEqual(state.gardenData, snapshot);
    assert.equal(state.saves, 0);
    input[0].text = 'Changed after confirmation';
    assert.match(buttons[0].label, /Revise.*Picture book.*everyone with access/);
    for (const button of buttons) {
        assert.equal(button.opensView, false);
        const first = button.apply();
        await assert.rejects(button.apply(), /already used/);
        await first;
    }
    const added = [project.minerals[0], project.roots[0], project.flowers[0]];
    assert.deepEqual(added.map(item => item.content), ['Revise', 'Together', 'Print']);
    assert.deepEqual(added.map(item => item.isComplete), [false, false, true]);
    assert.deepEqual(added.map(item => item.assignees), [['owner'], undefined, undefined]);
    assert.deepEqual(added.map(item => item.imagePath), ['plant_1/minerals', 'plant_1/roots', 'plant_1/flowers']);
    assert.equal(new Set(added.map(item => item.id)).size, 3);
    assert.doesNotMatch(JSON.stringify(added), /secret/);
    assert.deepEqual(other, snapshot[1]);
    assert.equal(state.saves, 3);
    assert.equal(state.renders, 3);
});

test('completion captures IDs and preserves all other fields across reordering and sync', async () => {
    const { project, plan, state, other } = setup();
    project.sharedPlantId = 'shared';
    const [first, second, focus] = plan([action('complete_task', 1, 'bogus'), action('complete_task', 2), action('focus', 3)]);
    assert.match(first.label, /Cover.*Picture book.*everyone with access/);
    assert.doesNotMatch(first.label, /bogus/);
    await first.apply();
    const live = state.gardenData[0] = structuredClone(project);
    live.minerals[0].note = 'Edited during sync';
    live.minerals.reverse();
    await second.apply();
    await focus.apply();
    assert.deepEqual(live.minerals, [cell('Ink')]);
    assert.deepEqual(live.stem.slice(-2), [
        { ...cell('Cover'), imagePath: 'plant_1/stem' },
        { ...cell('Sketch'), imagePath: 'plant_1/stem', note: 'Edited during sync' },
    ]);
    assert.deepEqual(state.screens, ['focus/secret-Ink']);
    assert.equal(other.minerals.length, 3);
    assert.equal(state.saves, 2);
});

test('changing scope, account, project or target invalidates pending buttons', async () => {
    for (const invalidate of [
        ({ state }) => { state.ready = false; },
        ({ state }) => { state.store = { ...state.store }; },
        ({ state }) => { state.store.key = 'different'; },
        ({ state }) => { state.account = { userId: 'another' }; },
        ({ state }) => { state.archived = true; },
        ({ state }) => { state.focusId = 'another'; },
        ({ state }) => { state.gardenData.shift(); },
        ({ project }) => { project.sharedPlantId = 'new'; },
        ({ project }) => { project.seed = 'Renamed'; },
        ({ project }) => { project.minerals[0].content = 'Renamed'; },
        ({ project }) => { project.minerals.shift(); },
    ] as ((scope: ReturnType<typeof setup>) => void)[]) {
        const scope = setup();
        const [button] = scope.plan([action('complete_task', 1)]);
        invalidate(scope);
        await assert.rejects(button.apply(), /changed/);
        assert.equal(scope.state.saves, 0);
    }
    const { state, plan, project } = setup();
    state.gardenData[0] = structuredClone(project);
    assert.deepEqual(plan([action('focus')]), []);
});

test('rest and resume stay private, and views only open after confirmation', async () => {
    const { plan, state } = setup();
    const [rest, focus, press] = plan([
        action('rest', 0, 'Begin with the cover'), action('focus'), action('press_flower'),
    ], false);
    assert.equal(rest.label, 'Rest Picture book');
    assert.equal(state.resting, false);
    assert.equal(rest.opensView, false);
    await rest.apply();
    assert.equal(state.resting, true);
    assert.equal(state.note, '');
    await plan([action('resume')])[0].apply();
    assert.equal(state.resting, false);
    assert.deepEqual(state.screens, []);
    const [flower] = plan([action('press_flower', 1)]);
    assert.match(flower.label, /First print/);
    for (const button of [focus, press, flower]) {
        assert.equal(button.opensView, true);
        await button.apply();
    }
    assert.deepEqual(state.screens, ['focus', 'press', 'press/secret-First print']);
    assert.equal(state.saves, 0);
    assert.doesNotMatch(JSON.stringify(state.gardenData), /Begin with the cover/);
});

test('failed private writes and pending garden saves are never reported as successes', async () => {
    const { state, plan } = setup();
    state.privateSave = state.saved = false;
    const [rest, add] = plan([action('rest'), action('add_task', 0, 'Paint')]);
    await assert.rejects(rest.apply(), /Could not save/);
    await assert.rejects(add.apply(), /could not save/);
    await assert.rejects(add.apply(), /already used/);
    assert.equal(state.saves, 1);
});

test('new task actions require an exact local match or shared index and no supplied text', () => {
    const { state, project, plan } = setup();
    project.minerals[1].highlighted = false;
    const changes = [action('prioritize_task', 2), action('highlight_task', 2), action('reopen_task', 1)];
    for (const permission of [false, 'true' as unknown as boolean, 1 as unknown as boolean]) {
        assert.deepEqual(plan(changes, permission), []);
    }
    for (const permission of [true, 'local'] as const) {
        assert.equal(plan(changes, permission).length, 3);
        for (const change of changes) {
            for (const index of [0, -1, 1.5, 6, NaN, Infinity]) {
                assert.deepEqual(plan([{ ...change, index }], permission), []);
            }
            for (const text of [' ', 'Cover', 'do something else']) {
                assert.deepEqual(plan([{ ...change, text }], permission), []);
            }
        }
    }
    project.minerals.push(...Array.from({ length: 30 }, (_, i) => ({ ...cell('Task ' + i), highlighted: false })));
    project.stem.push(...Array.from({ length: 6 }, (_, i) => cell('Old ' + i)));
    assert.deepEqual(plan([action('prioritize_task', 26), action('highlight_task', 26), action('reopen_task', 6)]), []);
    assert.equal(state.saves, 0);
});

test('one click per change uses the original row, preserving live metadata and restoring the current sprite', async () => {
    const { state, project, plan, other } = setup();
    project.sharedPlantId = 'shared';
    project.minerals.unshift({ ...cell('Already done'), isComplete: true });
    delete project.minerals[2].highlighted;
    const done = { ...cell('Ink study'), isComplete: true, extra: { custom: 1 } };
    project.stem = [cell('Old'), cell('Older'), done, cell('Line'), cell('Color'), cell('Light'), cell('Final')];
    assert.deepEqual(pipContext(project).finished, ['Ink study', 'Line', 'Color', 'Light', 'Final']);
    const before = structuredClone(state.gardenData);
    const changes = [action('prioritize_task', 2), action('highlight_task', 2), action('reopen_task', 1)];
    const buttons = plan([...changes, ...changes]);
    assert.equal(buttons.length, 3);
    assert.deepEqual(state.gardenData, before);
    assert.equal(state.saves, 0);
    for (const [i, name] of ['Prioritize', 'Highlight', 'Reopen'].entries()) {
        assert.equal(buttons[i].opensView, false);
        assert.ok(buttons[i].label.startsWith(name));
        assert.match(buttons[i].label, /“(Sketch|Ink study)” in Picture book.*everyone with access/);
        assert.doesNotMatch(buttons[i].label, /secret/);
    }
    const live = state.gardenData[0] = structuredClone(project);
    const sketch = live.minerals[2];
    sketch.note = 'Updated in a second window';
    const sketchBefore = structuredClone(sketch);
    live.plantType = 'plant_2';
    await buttons[0].apply();
    assert.deepEqual(live.minerals.map(row => row.content), ['Sketch', 'Already done', 'Cover', 'Ink']);
    assert.deepEqual(live.minerals[0], sketchBefore);
    assert.equal(live.stem.length, 7);
    await buttons[1].apply();
    assert.deepEqual(live.minerals[0], { ...sketchBefore, highlighted: true });
    await buttons[2].apply();
    assert.deepEqual(live.minerals[0], { ...done, imagePath: 'plant_2/minerals', isComplete: false });
    assert.deepEqual(live.stem, before[0].stem.filter(row => row.id !== done.id));
    for (const button of buttons) await assert.rejects(button.apply(), /already used/);
    assert.equal(state.saves, 3);
    assert.equal(state.renders, 3);
    assert.deepEqual(other, before[1]);
});

test('duplicate proposals and existing titles are ignored, including changes while awaiting confirmation', async () => {
    const { project, plan, state } = setup();
    const add = (text: string) => action('add_task', 0, text);
    assert.deepEqual(plan([
        add('  ＣOVER '), add('First   draft'), action('add_root', 0, 'DRAW Together'), action('add_flower', 0, 'First print'),
        action('prioritize_task', 1), action('highlight_task', 1),
    ]), []);
    const pending = plan([add('Choose paper'), add('Choose   Paper'), add('  choose PAPER  ')], false);
    assert.equal(pending.length, 1);
    const [other] = plan([add('CHOOSE paper')]);
    await pending[0].apply();
    await assert.rejects(other.apply(), /changed/);
    assert.deepEqual(plan([add('choose paper')]), []);
    assert.equal(state.saves, 1);
    assert.equal(project.minerals.length, 4);
    project.minerals.push({ ...cell('Other id'), content: 'first Draft' });
    assert.deepEqual(plan([action('reopen_task', 1)]), []);
    state.focusId = project.id;
    assert.deepEqual(plan([action('focus')]), []);
    state.focusTask = project.minerals[0].id;
    assert.deepEqual(plan([action('focus', 1)]), []);
});

test('incomplete or ambiguous titles, switched accounts and stale targets are rejected without writes', async () => {
    const cases: [PipAction, (p: ProjectData) => void][] = [
        [action('prioritize_task', 2), p => { p.minerals.shift(); }],
        [action('prioritize_task', 2), p => { p.minerals[1].content = 'x'.repeat(181); }],
        [action('prioritize_task', 2), p => { p.minerals[1].isComplete = true; }],
        [action('highlight_task', 2), p => { p.minerals[1].highlighted = true; }],
        [action('highlight_task', 2), p => { p.minerals.push({ ...cell('Another'), content: '  SKETCH  ' }); }],
        [action('highlight_task', 2), p => { p.roots.push({ ...p.minerals[1] }); }],
        [action('reopen_task', 1), p => { p.stem[0].content = 'x'.repeat(179) + '🌱'; }],
        [action('reopen_task', 1), p => { p.stem.push({ ...cell('Other'), content: 'First Draft' }); }],
        [action('reopen_task', 1), p => { p.minerals.push({ ...cell('Other'), content: 'FIRST DRAFT' }); }],
    ];
    for (const [change, mutate] of cases) {
        const { state, project, plan } = setup();
        project.minerals.pop();
        project.minerals[1].highlighted = false;
        const [button] = plan([change]);
        mutate(project);
        const snapshot = structuredClone(project);
        await assert.rejects(button.apply(), /changed/);
        assert.deepEqual(project, snapshot);
        assert.equal(state.saves, 0);
        assert.deepEqual(plan([change]), []);
    }
    const { state, project, plan } = setup();
    project.minerals[1].highlighted = false;
    const buttons = plan([action('prioritize_task', 2), action('reopen_task', 1), action('highlight_task', 2)], 'local');
    state.account = { userId: 'another' };
    for (const button of buttons) await assert.rejects(button.apply(), /changed/);
    assert.equal(state.saves, 0);
});

test('a stale finished index cannot reopen a newer item and a failed save cannot be repeated', async () => {
    const { state, project, plan } = setup();
    const change = action('reopen_task', 1);
    const [old] = plan([change]);
    project.stem.push(...Array.from({ length: 5 }, (_, i) => cell('Study ' + i)));
    await assert.rejects(old.apply(), /changed/);
    assert.equal(state.saves, 0);
    const [live] = plan([change]);
    state.saved = false;
    await assert.rejects(live.apply(), /could not save/);
    await assert.rejects(live.apply(), /already used/);
    assert.equal(state.saves, 1);
    assert.equal(project.stem.length, 5);
    assert.equal(project.minerals[0].content, 'Study 0');
    assert.deepEqual(plan([action('add_task', 0, 'Study 0')]), []);
});
