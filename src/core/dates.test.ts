import assert from 'node:assert/strict';
import test from 'node:test';
import { dateText, dueValue, localDay, overdue, readDates, stampActivity } from './dates';
import { markdownToProject, projectToMarkdown } from './markdown';
import type { ProjectData } from './model';
import { calendarReply, localRequest } from './pip-commands';

const first = new Date(2026, 11, 31, 18, 0);
const second = new Date(2027, 0, 1, 15, 30);
const plant = (): ProjectData => ({
    id: 'a', name: 'Book', seed: 'Book', order: 0, standby: false, hue: 0, plantType: 'plant_1',
    roots: [], stem: [], flowers: [], minerals: [{ id: 'b', content: 'Print', isComplete: false }],
});

test('calendar dates stay local and timed deadlines refer to an instant', () => {
    assert.equal(dueValue('2027-01-01'), '2027-01-01');
    assert.equal(dueValue('2027-01-01', '15:30'), second.toISOString());
    assert.equal(dateText(second.toISOString()), '1 Jan 2027 · 15:30');
    assert.equal(overdue('2026-12-31', first), false);
    assert.equal(overdue('2026-12-31', second), true);
    assert.equal(overdue(first.toISOString(), second), true);
    assert.equal(dueValue('2027-02-29'), undefined);
    assert.equal(dueValue('2027-01-01', '24:05'), undefined);
    assert.deepEqual(readDates({ dueAt: 'invalid', updatedAt: {}, createdAt: 9 }), {});
});

test('edits do not date old projects retroactively or change untouched cells', () => {
    const old = plant();
    const p = structuredClone(old);
    stampActivity([old], [p], first.toISOString());
    assert.deepEqual(p, old);
    p.minerals.push({ id: 'c', content: 'Bind', isComplete: false });
    stampActivity([old], [p], first.toISOString());
    assert.equal(p.createdAt, undefined);
    assert.equal(p.updatedAt, first.toISOString());
    assert.deepEqual(p.minerals[0], old.minerals[0]);
    assert.equal(p.minerals[1].createdAt, first.toISOString());
    const before = structuredClone(p);
    p.stem.push(p.minerals.pop()!);
    stampActivity([before], [p], second.toISOString(), 'jo');
    assert.equal(p.stem[0].createdAt, first.toISOString());
    assert.equal(p.stem[0].completedAt, second.toISOString());
    assert.equal(p.stem[0].completedBy, 'jo');
    const imported = structuredClone(p);
    delete imported.stem[0].completedBy;
    stampActivity([], [imported], second.toISOString(), 'sam');
    assert.equal(imported.stem[0].completedBy, undefined);
    const completed = structuredClone(p);
    p.minerals.push(p.stem.pop()!);
    stampActivity([completed], [p], second.toISOString());
    assert.equal(p.minerals[1].completedAt, undefined);
    assert.equal(p.minerals[1].completedBy, undefined);
});

test('project and task dates survive Markdown export and import', () => {
    const p = plant();
    p.dueAt = '2027-01-02';
    p.minerals[0].dueAt = second.toISOString();
    stampActivity([], [p], first.toISOString());
    const copy = markdownToProject(projectToMarkdown(p), p.name);
    assert.ok(copy);
    assert.deepEqual(readDates(copy), readDates(p));
    assert.deepEqual(readDates(copy.minerals[0]), readDates(p.minerals[0]));
});

test('Pip schedules in local time and respects day boundaries and completed tasks', () => {
    const p = plant();
    p.dueAt = '2026-12-31';
    p.minerals[0].dueAt = second.toISOString();
    const outline = { name: p.seed, tasks: ['Print'], roots: [], finished: [], flowers: [] };
    assert.deepEqual(localRequest('Schedule #1 tomorrow at 3:30 pm', outline, first)?.actions,
        [{ kind: 'set_due', index: 1, text: second.toISOString() }]);
    assert.deepEqual(localRequest('Set the due date for this project to today', outline, first)?.actions,
        [{ kind: 'set_due', index: 0, text: localDay(first) }]);
    assert.deepEqual(localRequest('Clear the deadline for task #1', outline, first)?.actions,
        [{ kind: 'set_due', index: 1, text: '' }]);
    assert.deepEqual(localRequest('Schedule #1 tomorrow at 99:00', outline, first)?.actions, []);
    assert.match(calendarReply('What time is it?', [p], first)!, /31 Dec 2026 · 18:00/);
    assert.doesNotMatch(calendarReply('What’s due today?', [p], first)!, /Print/);
    assert.match(calendarReply("What's due tomorrow?", [p], first)!, /15:30.*Print/);
    p.stem.push(p.minerals.pop()!);
    assert.equal(calendarReply('Due tomorrow', [p], first), 'Nothing due tomorrow.');
    assert.match(calendarReply('What is overdue?', [p], second)!, /Book/);
});
