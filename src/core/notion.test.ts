import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { emptyGarden } from './model';
import { markdownToProject, projectToMarkdown } from './markdown';
import { planNotionImport, readNotionTasks } from './notion';

function example() {
    return readNotionTasks(JSON.parse(readFileSync(new URL('../../notion/fixtures/tasks.notion.json', import.meta.url), 'utf8')));
}

test('Notion refresh keeps other plants, personal notes, assignments and tasks absent from the source', () => {
    const file = example();
    const before = emptyGarden();
    const first = planNotionImport(before, file);
    assert.equal(first.added, 4);
    assert.equal(before.projects.length, 0);
    const plant = first.garden.projects[0];
    assert.equal(plant.seed, 'Herbs');
    assert.match(plant.minerals[0].note ?? '', /^https:\/\/app\.notion\.com\/p\/[a-f0-9]{32}$/);
    const next = planNotionImport(first.garden, file);
    assert.equal(next.added + next.updated, 0);
    assert.deepEqual(next.garden, first.garden);
    const other = { ...plant, id: 'my-other-plant', minerals: [], flowers: [], roots: [], stem: [] };
    first.garden.projects.unshift(other);
    const cell = plant.minerals[0];
    cell.note = 'Use the red pots';
    cell.assignees = ['me'];
    const task = { ...file.tasks[0], title: 'Find pots', isComplete: true, layer: 'stem' as const };
    const refresh = planNotionImport(first.garden, { ...file, tasks: [task] });
    assert.equal(refresh.updated, 1);
    assert.equal(refresh.added, 0);
    assert.equal(plant.minerals[0], cell);
    assert.equal(refresh.garden.projects[0], other);
    const changed = refresh.garden.projects[1];
    assert.equal(changed.stem[1].content, 'Find pots');
    assert.equal(changed.stem[1].id, cell.id);
    assert.equal(changed.stem[1].note, cell.note);
    assert.deepEqual(changed.stem[1].assignees, ['me']);
    assert.equal(changed.minerals.length, 0);
    assert.equal(changed.roots.length, 1);
});

test('A Markdown backup retains Notion identity and refresh state', () => {
    const file = example();
    const { garden } = planNotionImport(emptyGarden(), file);
    const copy = markdownToProject(projectToMarkdown(garden.projects[0]), 'Herbs');
    assert.ok(copy);
    const refresh = planNotionImport({ ...garden, projects: [copy] }, file);
    assert.equal(refresh.added + refresh.updated + refresh.protectedCount, 0);
    assert.equal(copy.stem[0].isComplete, true);
});

test('Local edits and moves are protected even when a Notion update conflicts', () => {
    const file = example();
    const { garden } = planNotionImport(emptyGarden(), file);
    const plant = garden.projects[0];
    plant.minerals[0].content = 'Mine';
    plant.roots.push(plant.stem.pop()!);
    file.tasks[0].title = 'Theirs';
    const result = planNotionImport(garden, file);
    assert.equal(result.protectedCount, 2);
    assert.deepEqual(result.garden, garden);
    plant.sharedPlantId = 'shared';
    assert.throws(() => planNotionImport(garden, file), /shared/);
});

test('A Notion file must have unique page IDs and valid source, titles, version and layers', () => {
    const data = example();
    const header = { format: 'cells.garden/notion', version: 1, ...data };
    const row = data.tasks[0];
    assert.throws(() => readNotionTasks({ ...header, tasks: [row, row] }), /duplicate/);
    for (const bad of [{ id: 'bad' }, { title: '' }, { title: 'x'.repeat(2001) }, { layer: 'toString' }, { isComplete: 1 }]) {
        assert.throws(() => readNotionTasks({ ...header, tasks: [row, { ...data.tasks[1], ...bad }] }));
    }
    for (const bad of [{ version: 2 }, { source: null }, { tasks: [] }, { tasks: Array(10001).fill(row) }]) {
        assert.throws(() => readNotionTasks({ ...header, ...bad }));
    }
});
